import { describe, expect, it } from 'vitest';

import { manageNote, readChange, readStop, stopAt, STOPS, stopDetail, stopName } from '../../src/api/stops';

const json = (status: number, body: unknown = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

describe('the storage stops', () => {
  it('are in order of size, from free to unlimited', () => {
    expect(STOPS).toEqual(['free', 'gb100', 'gb250', 'unlimited']);
  });

  it('reads each wire name', () => {
    for (const stop of STOPS) expect(readStop(stop)).toBe(stop);
  });

  it('does not read a stop it does not know as free', () => {
    expect(() => readStop('gb500')).toThrow();
    expect(() => readStop(undefined)).toThrow();
    expect(() => readStop(100)).toThrow();
  });

  it('finds the stop at a place on the slider, and the nearest end outside it', () => {
    expect([0, 1, 2, 3].map(stopAt)).toEqual(['free', 'gb100', 'gb250', 'unlimited']);
    expect(stopAt(-1)).toBe('free');
    expect(stopAt(7)).toBe('unlimited');
    expect(stopAt(1.4)).toBe('gb100');
  });

  it('names each stop with its own string', () => {
    expect(STOPS.map(stopName)).toEqual(['Supporter_StopFree', 'Supporter_StopGb100', 'Supporter_StopGb250', 'Supporter_StopUnlimited']);
    expect(STOPS.map(stopDetail)).toEqual([
      'Supporter_StopFreeDetail',
      'Supporter_StopGb100Detail',
      'Supporter_StopGb250Detail',
      'Supporter_StopUnlimitedDetail',
    ]);
  });
});

describe('the answer to a change of stop', () => {
  it('is a move up, applied now', async () => {
    expect(await readChange(json(200, { stop: 'gb250', up: true, keepsUntil: 1_800_000_000 }))).toEqual({ kind: 'up', stop: 'gb250' });
  });

  it('is a move down, with the date the stop paid for now lasts until', async () => {
    expect(await readChange(json(200, { stop: 'gb100', up: false, keepsUntil: 1_800_000_000 }))).toEqual({
      kind: 'down',
      stop: 'gb100',
      keepsUntil: 1_800_000_000,
    });
  });

  it('is nothing to change when the stop is the one paid for', async () => {
    expect(await readChange(json(200, { same: true }))).toEqual({ kind: 'same' });
  });

  it('is declined when the card was refused', async () => {
    expect(await readChange(json(402, { error: 'The payment was declined.' }))).toEqual({ kind: 'declined' });
  });

  it('says the account has no subscription to change', async () => {
    expect(await readChange(json(404, { error: 'This account has no Stripe subscription.' }))).toEqual({ kind: 'none' });
  });

  it('is a failure for any other answer', async () => {
    expect(await readChange(json(503))).toEqual({ kind: 'failed' });
    expect(await readChange(json(409, { store: 'apple' }))).toEqual({ kind: 'failed' });
    expect(await readChange(json(400))).toEqual({ kind: 'failed' });
  });

  it('is a failure when a success names no paid stop', async () => {
    expect(await readChange(json(200, { stop: 'free', up: false, keepsUntil: 1 }))).toEqual({ kind: 'failed' });
    expect(await readChange(json(200, { stop: 'gb500', up: true, keepsUntil: 1 }))).toEqual({ kind: 'failed' });
    expect(await readChange(json(200, { stop: 'gb100', up: false }))).toEqual({ kind: 'failed' });
    expect(await readChange(new Response('not json', { status: 200 }))).toEqual({ kind: 'failed' });
  });
});

describe('the note after asking for the subscription page', () => {
  it('says nothing when the page opened', () => {
    expect(manageNote('opened')).toBe('');
  });

  it('says where the subscription is, or that there is none', () => {
    expect(manageNote('none')).toBe('Supporter_NoSubscription');
    expect(manageNote('apple')).toBe('Supporter_ManageInAppStore');
    expect(manageNote('google')).toBe('Supporter_ManageInGooglePlay');
    expect(manageNote('failed')).toBe('Supporter_CheckoutFailed');
  });
});
