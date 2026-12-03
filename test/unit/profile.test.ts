import { describe, expect, it, vi } from 'vitest';

import { Api, type TokenSource } from '../../src/api/http';
import { Profiles } from '../../src/api/profile';

const tokens: TokenSource = { accessToken: async () => 'token' };
const answer = (status: number, body: unknown = {}) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const noWait = async () => {};

function client(...answers: (Response | Error)[]) {
  const fetcher = vi.fn();
  for (const one of answers) {
    if (one instanceof Error) fetcher.mockRejectedValueOnce(one);
    else fetcher.mockResolvedValueOnce(one);
  }
  const profiles = new Profiles(new Api('/api/', tokens, fetcher as typeof fetch, noWait));
  const sent = (index = 0) => {
    const [url, init] = fetcher.mock.calls[index] as [string, RequestInit];
    return { url, method: init.method, body: init.body ? JSON.parse(String(init.body)) : undefined };
  };
  return { profiles, fetcher, sent };
}

describe('the own profile', () => {
  it('reads the username, the description, the developer mark and when the name last changed', async () => {
    const { profiles } = client(answer(200, { userId: 'me', displayName: 'Ann', username: 'ann', bio: 'Hi', developer: true, displayNameChangedAt: 5 }));
    expect(await profiles.mine()).toMatchObject({ userId: 'me', displayName: 'Ann', username: 'ann', bio: 'Hi', developer: true, displayNameChangedAt: 5 });
  });

  it('reads what an older server leaves out as empty', async () => {
    const { profiles } = client(answer(200, { userId: 'me' }));
    expect(await profiles.mine()).toMatchObject({ username: '', bio: '', developer: false, displayNameChangedAt: 0 });
  });
});

describe('a new display name', () => {
  it('is saved, trimmed', async () => {
    const { profiles, sent } = client(answer(200, { userId: 'me', displayName: 'Ann' }));
    expect(await profiles.rename('  Ann ')).toEqual({ kind: 'saved' });
    expect(sent()).toMatchObject({ url: '/api/profile', method: 'PUT', body: { displayName: 'Ann' } });
  });

  it('is refused within two weeks of the last change, with when it may change again', async () => {
    const { profiles } = client(answer(409, { error: 'once every 14 days', nextChangeAt: 1234 }));
    expect(await profiles.rename('Ann')).toEqual({ kind: 'tooSoon', nextChangeAt: 1234 });
  });

  it('is refused when it is not allowed, or not 2 to 40 characters', async () => {
    const { profiles } = client(answer(400, { reason: 'offensive' }), answer(400, { error: 'name must be 2-40 characters' }));
    expect(await profiles.rename('Bad')).toEqual({ kind: 'notAllowed' });
    expect(await profiles.rename('A')).toEqual({ kind: 'invalid' });
  });

  it('failed when the server could not be reached', async () => {
    const { profiles } = client(new TypeError('offline'));
    expect(await profiles.rename('Ann')).toEqual({ kind: 'failed' });
  });
});

describe('a username', () => {
  it('is saved as typed, once', async () => {
    const { profiles, sent } = client(answer(200, { userId: 'me', username: 'ann' }));
    expect(await profiles.setUsername('ann')).toBe('saved');
    expect(sent()).toMatchObject({ url: '/api/profile/username', method: 'PUT', body: { username: 'ann' } });
  });

  it('says why it was refused', async () => {
    const { profiles } = client(answer(409, { reason: 'taken' }), answer(409, { reason: 'locked' }), answer(400, { reason: 'offensive' }), answer(400, {}), answer(500));
    expect(await profiles.setUsername('ann')).toBe('taken');
    expect(await profiles.setUsername('ann')).toBe('locked');
    expect(await profiles.setUsername('ann')).toBe('offensive');
    expect(await profiles.setUsername('ann')).toBe('invalid');
    expect(await profiles.setUsername('ann')).toBe('failed');
  });

  it('is checked while it is typed, and an answer that could not be had is null', async () => {
    const { profiles, sent } = client(answer(200, { available: false, reason: 'taken' }), answer(404), new TypeError('offline'), new TypeError('offline'), new TypeError('offline'));
    expect(await profiles.usernameAvailable('an.n')).toEqual({ available: false, reason: 'taken' });
    expect(sent().url).toBe('/api/profile/username-available?username=an.n');
    expect(await profiles.usernameAvailable('ann')).toBeNull();
    expect(await profiles.usernameAvailable('ann')).toBeNull();
  });

  it('finds whose it is for a pressed mention, and nobody for one that is not a username', async () => {
    const { profiles, fetcher, sent } = client(answer(200, { userId: 'u', username: 'ann', displayName: 'Ann', hasAvatar: true }), answer(404));
    expect(await profiles.byUsername('@Ann')).toEqual({ userId: 'u', username: 'ann', displayName: 'Ann', hasAvatar: true });
    expect(sent().url).toBe('/api/people/by-username/ann');
    expect(await profiles.byUsername('nobody')).toBeNull();
    expect(await profiles.byUsername('a')).toBeNull();
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
});

describe('the description', () => {
  it('is saved and answers the text as the server keeps it', async () => {
    const { profiles, sent } = client(answer(200, { bio: 'Hi' }));
    expect(await profiles.setBio('Hi  ')).toEqual({ kind: 'saved', bio: 'Hi' });
    expect(sent()).toMatchObject({ url: '/api/profile/bio', method: 'PUT', body: { bio: 'Hi  ' } });
  });

  it('says why it was refused', async () => {
    const { profiles } = client(answer(400, { reason: 'offensive' }), answer(400, { error: 'too long' }), answer(500));
    expect(await profiles.setBio('x')).toEqual({ kind: 'notAllowed' });
    expect(await profiles.setBio('x')).toEqual({ kind: 'invalid' });
    expect(await profiles.setBio('x')).toEqual({ kind: 'failed' });
  });
});
