import { describe, expect, it, vi } from 'vitest';

import { CloudClient } from '../../src/api/cloud';
import { Answers } from '../../src/api/answers';
import { Api, ApiError, lastOf, marksOf, type Reply, type TokenSource, waitMs } from '../../src/api/http';
import { partial, whole } from './replies';

const tokens = (token: string | null = 'first'): TokenSource => ({
  accessToken: vi.fn(async (options) => (options?.renew ? 'second' : token)),
});

const answer = (status: number, body: unknown = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const noWait = async () => {};

describe('calls to the services', () => {
  it('sends the token', async () => {
    const fetcher = vi.fn(async () => answer(200));
    await new Api('/api/', tokens(), fetcher as typeof fetch, noWait).call('cloud/quota');
    const [url, init] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/cloud/quota');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer first');
  });

  it('gets a new token once on a 401, and tries once more', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(answer(401)).mockResolvedValueOnce(answer(200));
    const source = tokens();
    await new Api('/api/', source, fetcher, noWait).call('cloud/quota');
    expect(source.accessToken).toHaveBeenCalledWith({ renew: true });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('repeats a read that met a passing failure', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(answer(503)).mockRejectedValueOnce(new TypeError('offline')).mockResolvedValueOnce(answer(200));
    await new Api('/api/', tokens(), fetcher, noWait).call('cloud/list');
    expect(fetcher).toHaveBeenCalledTimes(3);
  });

  it('does not repeat a write, which might have reached the service', async () => {
    const fetcher = vi.fn(async () => answer(503));
    const api = new Api('/api/', tokens(), fetcher as typeof fetch, noWait);
    await expect(api.call('cloud/upload/complete', { method: 'POST', body: {} })).rejects.toBeInstanceOf(ApiError);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('stops after three tries and says it failed', async () => {
    const fetcher = vi.fn(async () => answer(500));
    await expect(new Api('/api/', tokens(), fetcher as typeof fetch, noWait).call('x')).rejects.toMatchObject({ status: 500 });
    expect(fetcher).toHaveBeenCalledTimes(3);
  });

  it('keeps what a refusal says, for the caller to read', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(answer(409, { reason: 'tooSoon', nextChangeAt: 42 }));
    const error = await new Api('/api/', tokens(), fetcher, noWait).call('profile', { method: 'PUT', body: {} }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).said).toEqual({ reason: 'tooSoon', nextChangeAt: 42 });
  });

  it('a 404 body is readable as said', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(answer(404, { reason: 'missing' }));
    const error = await new Api('/api/', tokens(), fetcher, noWait).call('cloud/stream/x').catch((caught: unknown) => caught);
    expect(error).toMatchObject({ status: 404, said: { reason: 'missing' } });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('says nothing for a refusal whose body is not JSON', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(new Response('no', { status: 400 }));
    const error = (await new Api('/api/', tokens(), fetcher, noWait).call('profile', { method: 'PUT', body: {} }).catch((caught: unknown) => caught)) as ApiError;
    expect(error.status).toBe(400);
    expect(error.said).toBeNull();
  });

  it('can send a write that outlives the page', async () => {
    const fetcher = vi.fn(async () => answer(200));
    await new Api('/api/', tokens(), fetcher as typeof fetch, noWait).call('profile/presence', { method: 'DELETE', keepalive: true });
    const [, init] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
    expect(init.keepalive).toBe(true);
  });

  it('does not repeat a refusal', async () => {
    const fetcher = vi.fn(async () => answer(404));
    await expect(new Api('/api/', tokens(), fetcher as typeof fetch, noWait).call('x')).rejects.toMatchObject({ status: 404 });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});

describe('reading the library', () => {
  it('follows the cursor through every page', async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(answer(200, { files: [{ rpmId: 'a' }], cursor: 'next page' }))
      .mockResolvedValueOnce(answer(200, { files: [{ rpmId: 'b' }], cursor: null }));
    const cloud = new CloudClient(new Api('/api/', tokens(), fetcher, noWait));
    const tracks = await cloud.list();
    expect(tracks.map((t) => t.rpmId)).toEqual(['a', 'b']);
    expect(fetcher.mock.calls[1]?.[0]).toContain('cursor=next%20page');
  });

  it('the list asks for linked rows', async () => {
    const fetcher = vi.fn(async (_url: string) => answer(200, { files: [], cursor: null }));
    await new CloudClient(new Api('/api/', tokens(), fetcher as typeof fetch, noWait)).list();
    expect(fetcher.mock.calls[0]?.[0]).toContain('linked=1');
  });

  it('fails as a whole when a later page fails, so a part is not taken for the library', async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(answer(200, { files: [{ rpmId: 'a' }], cursor: 'next' }))
      .mockResolvedValue(answer(404));
    const cloud = new CloudClient(new Api('/api/', tokens(), fetcher, noWait));
    await expect(cloud.list()).rejects.toBeInstanceOf(ApiError);
  });
});

describe('answers that are only part of one', () => {
  const marked = (body: unknown, headers: Record<string, string> = {}, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });
  const partial = (body: unknown, retryAfter = '5') => marked(body, { 'X-RPM-Partial': '1', 'Retry-After': retryAfter });
  const read = (raw: unknown) => raw as { n: number };

  it('reads Retry-After as seconds or a date, five seconds when missing, between one second and a minute', () => {
    const now = 1_800_000_000_000;
    expect(waitMs('7', now)).toBe(7000);
    expect(waitMs(new Date(now + 12_000).toUTCString(), now)).toBe(12_000);
    expect(waitMs(null, now)).toBe(5000);
    expect(waitMs('soon', now)).toBe(5000);
    expect(waitMs('0', now)).toBe(1000);
    expect(waitMs('600', now)).toBe(60_000);
  });

  it('reads partial as the header being there, whatever it says', () => {
    expect(marksOf(marked({}, { 'X-RPM-Partial': '0', 'Retry-After': '3' }))).toEqual({ partial: true, retryAfterMs: 3000 });
    expect(marksOf(marked({}))).toEqual({ partial: false, retryAfterMs: 5000 });
  });

  it('gives a whole answer with no re-ask', async () => {
    const fetcher = vi.fn(async () => marked({ n: 1 }));
    const said = await new Api('/api/', tokens(), fetcher as typeof fetch, noWait).reply('metadata/plays', read);
    expect(said).toEqual({ value: { n: 1 }, whole: true, later: null });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('asks a partial answer once more after Retry-After, past the cache', async () => {
    const waited: number[] = [];
    const fetcher = vi.fn().mockResolvedValueOnce(partial({ n: 1 }, '7')).mockResolvedValueOnce(marked({ n: 2 }));
    const api = new Api('/api/', tokens(), fetcher, async (ms) => void waited.push(ms));

    const first = await api.reply('metadata/plays', read);
    expect(first.value).toEqual({ n: 1 });
    expect(first.whole).toBe(false);

    const second = await first.later;
    expect(second).toEqual({ value: { n: 2 }, whole: true, later: null });
    expect(waited).toEqual([7000]);
    expect((fetcher.mock.calls[1]![1] as RequestInit).cache).toBe('no-store');
  });

  it('asks only once more: a re-ask that is still partial carries no re-ask', async () => {
    const fetcher = vi.fn(async () => partial({ n: 1 }));
    const first = await new Api('/api/', tokens(), fetcher as typeof fetch, noWait).reply('metadata/plays', read);
    const second = await first.later;
    expect(second?.whole).toBe(false);
    expect(second?.later).toBeNull();
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('gives nothing for a re-ask that fails, and the part stays a part', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(partial({ n: 1 })).mockRejectedValue(new TypeError('offline'));
    const first = await new Api('/api/', tokens(), fetcher, noWait).reply('metadata/plays', read);
    expect(await first.later).toBeNull();
  });

  it('waits out a 503 that names Retry-After once, instead of the usual tries', async () => {
    const waited: number[] = [];
    const fetcher = vi.fn().mockResolvedValueOnce(marked({}, { 'Retry-After': '9' }, 503)).mockResolvedValueOnce(marked({ n: 3 }));
    const said = await new Api('/api/', tokens(), fetcher, async (ms) => void waited.push(ms)).reply('metadata/dossier', read);
    expect(said).toEqual({ value: { n: 3 }, whole: true, later: null });
    expect(waited).toEqual([9000]);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('tells the API that the app understands rpm ids', async () => {
    const fetcher = vi.fn(async () => marked({ n: 1 }));
    await new Api('/api/', tokens(), fetcher as typeof fetch, noWait).reply('metadata/plays', read);
    const [, init] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
    expect((init.headers as Record<string, string>)['X-RPM-Entries']).toBe('rpm');
  });
});

describe('a store of answers that may be partial', () => {
  const whole = <T,>(value: T): Reply<T> => ({ value, whole: true, later: null });

  it('keeps a whole answer', async () => {
    const answers = new Answers<number>();
    const ask = vi.fn(async () => whole(1));
    expect(await answers.get('k', ask)).toBe(1);
    expect(await answers.get('k', ask)).toBe(1);
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it('holds a part while its re-ask runs, then keeps the whole one and tells the listeners', async () => {
    const answers = new Answers<number>();
    let settle: (second: Reply<number> | null) => void = () => {};
    const later = new Promise<Reply<number> | null>((done) => (settle = done));
    const ask = vi.fn(async () => ({ value: 1, whole: false, later }));
    const told: string[] = [];
    answers.listen((key) => told.push(key));

    expect(await answers.get('k', ask)).toBe(1);
    expect(await answers.get('k', ask)).toBe(1);
    expect(ask).toHaveBeenCalledTimes(1);

    settle(whole(2));
    await later;
    await Promise.resolve();
    expect(told).toEqual(['k']);
    expect(await answers.get('k', ask)).toBe(2);
    expect(await answers.said('k', ask)).toEqual({ value: 2, whole: true });
  });

  it('forgets a part whose re-ask is still partial, so the next look asks again', async () => {
    const answers = new Answers<number>();
    const later = Promise.resolve({ value: 1, whole: false, later: null });
    const ask = vi.fn(async () => ({ value: 1, whole: false, later }));

    await answers.get('k', ask);
    await later;
    await Promise.resolve();
    await answers.get('k', ask);
    expect(ask).toHaveBeenCalledTimes(2);
  });

  it('forgets a failure', async () => {
    const answers = new Answers<number>();
    const ask = vi.fn().mockRejectedValueOnce(new ApiError(0, 'offline')).mockResolvedValueOnce(whole(1));
    await expect(answers.get('k', ask)).rejects.toBeInstanceOf(ApiError);
    expect(await answers.get('k', ask)).toBe(1);
  });
});

describe('the last answer there will be', () => {
  it('is the re-ask\'s when it was answered, and the first answer otherwise', async () => {
    const one = whole(1);
    expect(await lastOf(one)).toBe(one);
    expect(await lastOf(partial(1, whole(2)))).toEqual(whole(2));
    const unanswered = partial(1, null);
    expect(await lastOf(unanswered)).toBe(unanswered);
  });
});
