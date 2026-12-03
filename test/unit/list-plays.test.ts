import { describe, expect, it } from 'vitest';

import { CloudClient } from '../../src/api/cloud';
import type { Api } from '../../src/api/http';
import { LIST_PLAYS_PER_PASS, ListPlays, listPlayKey, type ListPlaysClient, type ListPlaysEntry } from '../../src/library/list-plays';

function memory() {
  const kept = new Map<string, string>();
  return {
    kept,
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
  };
}

function client(fail = false) {
  const sent: { deviceId: string; lists: ListPlaysEntry[] }[] = [];
  const answer: ListPlaysClient = {
    async sendListPlays(deviceId, lists) {
      if (fail) throw new Error('offline');
      sent.push({ deviceId, lists: lists.map((row) => ({ ...row })) });
    },
  };
  return { sent, answer };
}

describe('the key a list is counted under', () => {
  it('names a list the desktop cut by its kind, genre and decade, as every app does', () => {
    expect(listPlayKey({ generated: { kind: 'Calm' } })).toBe('generated:Calm||0');
    expect(listPlayKey({ generated: { kind: 'Calm', genre: 'Rock', decade: 0 } })).toBe('generated:Calm|Rock|0');
    expect(listPlayKey({ generated: { kind: 'Decade', genre: null, decade: 1980 } })).toBe('generated:Decade||1980');
  });

  it('names a list somebody made by its id in the store', () => {
    expect(listPlayKey({ playlistId: 'pl-1' })).toBe('playlist:pl-1');
  });

  it('counts nothing for the marked songs, an empty name, or a key longer than the store takes', () => {
    expect(listPlayKey({ generated: { kind: 'favorites' } })).toBeNull();
    expect(listPlayKey({ generated: { kind: '' } })).toBeNull();
    expect(listPlayKey({ playlistId: ' ' })).toBeNull();
    expect(listPlayKey({ playlistId: 'x'.repeat(291) })).toBe(`playlist:${'x'.repeat(291)}`);
    expect(listPlayKey({ playlistId: 'x'.repeat(292) })).toBeNull();
  });
});

describe('the starts of lists', () => {
  it('sends each list total with this browser device id, and nothing again once the store has it', async () => {
    const plays = new ListPlays(memory());
    plays.open('ann');
    plays.note('generated:Calm||0', 1000);
    plays.note('generated:Calm||0', 500);
    plays.note('playlist:pl-1', 2000);
    const { sent, answer } = client();

    await plays.sync(answer, 'web-1');
    expect(sent).toEqual([
      {
        deviceId: 'web-1',
        lists: [
          { key: 'generated:Calm||0', plays: 2, lastPlayedAt: 1000 },
          { key: 'playlist:pl-1', plays: 1, lastPlayedAt: 2000 },
        ],
      },
    ]);

    await plays.sync(answer, 'web-1');
    expect(sent).toHaveLength(1);

    plays.note('playlist:pl-1', 3000);
    await plays.sync(answer, 'web-1');
    expect(sent[1]!.lists).toEqual([{ key: 'playlist:pl-1', plays: 2, lastPlayedAt: 3000 }]);
  });

  it('sends the same totals again after a send that failed', async () => {
    const plays = new ListPlays(memory());
    plays.open('ann');
    plays.note('generated:Calm||0', 1000);
    await plays.sync(client(true).answer, 'web-1');
    const { sent, answer } = client();
    await plays.sync(answer, 'web-1');
    expect(sent[0]!.lists).toEqual([{ key: 'generated:Calm||0', plays: 1, lastPlayedAt: 1000 }]);
  });

  it('keeps a start counted while the totals were on their way for the next pass', async () => {
    const plays = new ListPlays(memory());
    plays.open('ann');
    plays.note('generated:Calm||0', 1000);
    const sent: ListPlaysEntry[][] = [];
    await plays.sync(
      {
        async sendListPlays(_, lists) {
          sent.push(lists.map((row) => ({ ...row })));
          plays.note('generated:Calm||0', 2000);
        },
      },
      'web-1',
    );
    await plays.sync({ sendListPlays: async (_, lists) => void sent.push(lists) }, 'web-1');
    expect(sent[1]).toEqual([{ key: 'generated:Calm||0', plays: 2, lastPlayedAt: 2000 }]);
  });

  it('sends at most a pass worth, in the order of their keys', async () => {
    const plays = new ListPlays(memory());
    plays.open('ann');
    for (let index = LIST_PLAYS_PER_PASS + 4; index > 0; index--) plays.note(`playlist:${String(index).padStart(3, '0')}`, index);
    const { sent, answer } = client();
    await plays.sync(answer, 'web-1');
    expect(sent[0]!.lists).toHaveLength(LIST_PLAYS_PER_PASS);
    expect(sent[0]!.lists[0]!.key).toBe('playlist:001');
    await plays.sync(answer, 'web-1');
    expect(sent[1]!.lists.map((row) => row.key)).toEqual(['playlist:201', 'playlist:202', 'playlist:203', 'playlist:204']);
  });

  it('keeps each account totals apart, in this browser', async () => {
    const store = memory();
    const plays = new ListPlays(store);
    plays.open('ann');
    plays.note('playlist:pl-1', 1000);
    plays.open('bob');
    const { sent, answer } = client();
    await plays.sync(answer, 'web-1');
    expect(sent).toEqual([]);

    const again = new ListPlays(store);
    again.open('ann');
    await again.sync(answer, 'web-1');
    expect(sent[0]!.lists).toEqual([{ key: 'playlist:pl-1', plays: 1, lastPlayedAt: 1000 }]);
  });

  it('marks nothing in the next account when a pass ends after a sign-out', async () => {
    const store = memory();
    const plays = new ListPlays(store);
    plays.open('ann');
    plays.note('playlist:pl-1', 1000);
    let release = () => {};
    const pass = plays.sync({ sendListPlays: () => new Promise<void>((done) => (release = done)) }, 'web-1');
    plays.close();
    plays.open('ann');
    release();
    await pass;
    const { sent, answer } = client();
    await plays.sync(answer, 'web-1');
    expect(sent[0]!.lists).toEqual([{ key: 'playlist:pl-1', plays: 1, lastPlayedAt: 1000 }]);
  });

  it('counts nothing while no account is open', async () => {
    const store = memory();
    const plays = new ListPlays(store);
    plays.note('playlist:pl-1', 1000);
    expect(store.kept.size).toBe(0);
    const { sent, answer } = client();
    await plays.sync(answer, 'web-1');
    expect(sent).toEqual([]);
  });
});

describe('the store', () => {
  it('takes a pass as this browser device id and its lists, written whole', async () => {
    const calls: { path: string; options: unknown }[] = [];
    const api = { call: async (path: string, options: unknown) => void calls.push({ path, options }) } as unknown as Api;
    await new CloudClient(api).sendListPlays('web-1', [{ key: 'generated:Calm||0', plays: 2, lastPlayedAt: 1000 }]);
    expect(calls).toEqual([{ path: 'cloud/list-plays', options: { method: 'PUT', body: { deviceId: 'web-1', lists: [{ key: 'generated:Calm||0', plays: 2, lastPlayedAt: 1000 }] } } }]);
  });
});
