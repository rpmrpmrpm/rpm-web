import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { readPerson, type FavoriteChange } from '../../src/api/community';
import { FavoritesPublisher } from '../../src/social/favorites-publisher';
import { PresenceBeat } from '../../src/social/presence';

const song = (title: string, on = true, changedAt = 1): FavoriteChange => ({ kind: 'song', on, changedAt, addedAt: 1, artist: 'A', title, album: 'L', year: 0 });
const own = (over: Record<string, unknown> = {}) => readPerson({ userId: 'me', ...over });
const flush = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};

function store() {
  const held = new Map<string, number>();
  return { get: (userId: string) => held.get(userId) ?? 0, set: (userId: string, since: number) => void held.set(userId, since), held };
}

describe('publishing the hearts', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('publishes every heart once under a new switch, 200 at a time, and keeps the value it published under', async () => {
    const sent: FavoriteChange[][] = [];
    const community = { ownPerson: vi.fn(async () => own({ sharesFavorites: true, favoritesSince: 7 })), sendFavorites: vi.fn(async (batch: readonly FavoriteChange[]) => (sent.push([...batch]), batch.length)) };
    const hearts = Array.from({ length: 250 }, (_, at) => song(`S${at}`));
    const kept = store();
    const publisher = new FavoritesPublisher(community, async () => [...hearts, song('S0')], kept, () => 'me');
    await publisher.check();
    expect(sent.map((batch) => batch.length)).toEqual([200, 50]);
    expect(kept.get('me')).toBe(7);
    await publisher.check();
    expect(sent).toHaveLength(2);
  });

  it('publishes nothing while the switch is off, and keeps no value after a failed send', async () => {
    const off = { ownPerson: vi.fn(async () => own({ sharesFavorites: false })), sendFavorites: vi.fn() };
    await new FavoritesPublisher(off, async () => [song('S')], store(), () => 'me').check();
    expect(off.sendFavorites).not.toHaveBeenCalled();

    const kept = store();
    const failing = { ownPerson: vi.fn(async () => own({ sharesFavorites: true, favoritesSince: 3 })), sendFavorites: vi.fn(async () => Promise.reject(new Error('offline'))) };
    await new FavoritesPublisher(failing, async () => [song('S')], kept, () => 'me').check();
    expect(kept.held.size).toBe(0);
  });

  it('sends a heart changed here, keeping only the newest change to it', async () => {
    let release!: () => void;
    const first = new Promise<number>((done) => (release = () => done(1)));
    const community = { ownPerson: vi.fn(async () => own({ sharesFavorites: true })), sendFavorites: vi.fn().mockReturnValueOnce(first).mockResolvedValue(1) };
    const publisher = new FavoritesPublisher(community, async () => [], store(), () => 'me');
    publisher.changed(song('A', true, 1));
    await flush();
    publisher.changed(song('B', true, 2));
    publisher.changed(song('B', false, 3));
    release();
    await flush();
    expect(community.sendFavorites.mock.calls.map(([batch]) => (batch as FavoriteChange[]).map((change) => `${change.title}:${change.on}`))).toEqual([['A:true'], ['B:false']]);
  });

  it('tries a failed send again two minutes later', async () => {
    const community = { ownPerson: vi.fn(async () => own({ sharesFavorites: true })), sendFavorites: vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(1) };
    const publisher = new FavoritesPublisher(community, async () => [], store(), () => 'me');
    publisher.changed(song('A', true, 1));
    await flush();
    expect(community.sendFavorites).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(community.sendFavorites).toHaveBeenCalledTimes(2);
    expect((community.sendFavorites.mock.calls[1]![0] as FavoriteChange[]).map((change) => change.on)).toEqual([true]);
  });

  it('does not put a failed change back over a newer one that came in while it was sent', async () => {
    let fail!: () => void;
    const first = new Promise<number>((_, refuse) => (fail = () => refuse(new Error('offline'))));
    const community = { ownPerson: vi.fn(async () => own({ sharesFavorites: true })), sendFavorites: vi.fn().mockReturnValueOnce(first).mockResolvedValue(1) };
    const publisher = new FavoritesPublisher(community, async () => [], store(), () => 'me');
    publisher.changed(song('A', true, 1));
    await flush();
    publisher.changed(song('A', false, 2));
    fail();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(community.sendFavorites).toHaveBeenCalledTimes(2);
    expect((community.sendFavorites.mock.calls[1]![0] as FavoriteChange[]).map((change) => change.on)).toEqual([false]);
  });

  it('sends nothing for a reader who does not share, or nobody signed in', async () => {
    const community = { ownPerson: vi.fn(async () => own({ sharesFavorites: false })), sendFavorites: vi.fn() };
    const publisher = new FavoritesPublisher(community, async () => [], store(), () => 'me');
    publisher.changed(song('A'));
    await flush();
    new FavoritesPublisher(community, async () => [], store(), () => null).changed(song('A'));
    await flush();
    expect(community.sendFavorites).not.toHaveBeenCalled();
  });
});

describe('the online dot', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const calls = (shares: boolean) => ({
    ownPerson: vi.fn(async () => own({ sharesPresence: shares })),
    beatPresence: vi.fn(async () => {}),
    clearPresence: vi.fn(async () => {}),
  });

  it('beats at once and every two minutes while the switch is on, and not at all while it is off', async () => {
    const on = calls(true);
    const beat = new PresenceBeat(on, () => 'me');
    beat.accountChanged();
    await flush();
    expect(beat.shares).toBe(true);
    expect(on.beatPresence).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(on.beatPresence).toHaveBeenCalledTimes(2);

    const off = calls(false);
    const quiet = new PresenceBeat(off, () => 'me');
    quiet.accountChanged();
    await vi.advanceTimersByTimeAsync(240_000);
    expect(quiet.shares).toBe(false);
    expect(off.beatPresence).not.toHaveBeenCalled();
  });

  it('starts and stops with the switch in the settings', async () => {
    const off = calls(false);
    const beat = new PresenceBeat(off, () => 'me');
    beat.accountChanged();
    await flush();
    beat.learn(true);
    expect(off.beatPresence).toHaveBeenCalledTimes(1);
    beat.learn(false);
    await vi.advanceTimersByTimeAsync(240_000);
    expect(off.beatPresence).toHaveBeenCalledTimes(1);
  });

  it('clears the dot on the way out only when it was keeping it green, and beats no more', async () => {
    const on = calls(true);
    const beat = new PresenceBeat(on, () => 'me');
    beat.accountChanged();
    await flush();
    await beat.leave();
    expect(on.clearPresence).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(240_000);
    expect(on.beatPresence).toHaveBeenCalledTimes(1);

    const off = calls(false);
    const quiet = new PresenceBeat(off, () => 'me');
    quiet.accountChanged();
    await flush();
    await quiet.leave();
    expect(off.clearPresence).not.toHaveBeenCalled();
  });

  it('reads the switch again two minutes later when the first read fails, and drops an answer for an account that left', async () => {
    let me: string | null = 'me';
    const community = { ownPerson: vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(own({ sharesPresence: true })), beatPresence: vi.fn(async () => {}), clearPresence: vi.fn(async () => {}) };
    const beat = new PresenceBeat(community, () => me);
    beat.accountChanged();
    await flush();
    expect(beat.shares).toBeNull();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(beat.shares).toBe(true);

    let answer!: (person: ReturnType<typeof own>) => void;
    const slow = { ownPerson: vi.fn(() => new Promise<ReturnType<typeof own>>((done) => (answer = done))), beatPresence: vi.fn(async () => {}), clearPresence: vi.fn(async () => {}) };
    const gone = new PresenceBeat(slow, () => me);
    gone.accountChanged();
    me = null;
    gone.accountChanged();
    answer(own({ sharesPresence: true }));
    await flush();
    expect(gone.shares).toBeNull();
    expect(slow.beatPresence).not.toHaveBeenCalled();
  });
});
