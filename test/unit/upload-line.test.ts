import { describe, expect, it } from 'vitest';

import { Api, ApiError } from '../../src/api/http';
import type { CloudQuota } from '../../src/api/wire';
import { QuotaFull, Room, UploadLine, type Upload } from '../../src/import/upload-line';

const settle = () => new Promise((done) => setTimeout(done, 0));
const quota = (usedBytes: number, extra: Partial<CloudQuota> = {}): CloudQuota => ({ usedBytes, quotaBytes: 100, fileCount: 0, unlimited: false, tester: false, ...extra });

const upload = (rpmId: string): Upload =>
  ({ rpmId, sha256: 'a'.repeat(64), relativePath: `${rpmId}.flac`, title: rpmId, artist: null, album: null, tags: {}, addedAt: 1, wantsRendition: true });

// A service whose answers to a batch the test gives one by one.
function service() {
  const requests: { ids: string[]; answer: (status?: (id: string) => number) => void; fail: (status: number) => void }[] = [];
  const waits: number[] = [];
  const fetcher = (_url: unknown, init?: RequestInit) =>
    new Promise<Response>((done) => {
      const ids = (JSON.parse(String(init!.body)) as { items: Upload[] }).items.map((item) => item.rpmId);
      requests.push({
        ids,
        answer: (status = () => 200) => done(new Response(JSON.stringify({ items: ids.map((rpmId) => ({ rpmId, status: status(rpmId), message: 'said' })), quota: quota(50) }))),
        fail: (status) => done(new Response('{}', { status })),
      });
    });
  const puts: { url: string; done: () => void; sent: (bytes: number) => void }[] = [];
  const api = new Api('/api/', { accessToken: async () => 't' }, fetcher as typeof fetch, async () => {});
  const line = new UploadLine(
    api,
    { put: (url, _body, options) => new Promise<void>((done) => puts.push({ url, done, sent: options.onSent! })) },
    { start: 3, most: 3, bytes: 1e9 },
    async (ms) => void waits.push(ms),
  );
  return { line, requests, puts, waits };
}

describe('the confirmations', () => {
  it('sends one request at a time and puts the tracks that finish meanwhile together', async () => {
    const { line, requests } = service();
    const done: string[] = [];
    const confirm = (id: string) => line.confirmations.confirm(upload(id), 0).then(() => done.push(id));
    void confirm('a');
    void confirm('b');
    void confirm('c');
    await settle();
    expect(requests.map((r) => r.ids)).toEqual([['a']]);
    requests[0]!.answer();
    await settle();
    expect(requests.map((r) => r.ids)).toEqual([['a'], ['b', 'c']]);
    expect(done).toEqual(['a']);
    requests[1]!.answer();
    await settle();
    expect(done).toEqual(['a', 'b', 'c']);
    void confirm('d');
    await settle();
    expect(requests[2]!.ids).toEqual(['d']);
  });

  it('sends at most 25 in one request', async () => {
    const { line, requests } = service();
    for (let i = 0; i < 28; i++) void line.confirmations.confirm(upload(`t${i}`), 0);
    await settle();
    requests[0]!.answer();
    await settle();
    expect(requests.map((r) => r.ids.length)).toEqual([1, 25]);
  });

  it('gives each track its own answer', async () => {
    const { line, requests } = service();
    void line.confirmations.confirm(upload('first'), 0);
    const answers = ['ok', 'full', 'refused'].map((id) => line.confirmations.confirm(upload(id), 0).then(() => 'stored', (error: unknown) => error));
    await settle();
    requests[0]!.answer();
    await settle();
    requests[1]!.answer((id) => (id === 'full' ? 413 : id === 'refused' ? 400 : 200));
    const [ok, full, refused] = await Promise.all(answers);
    expect(ok).toBe('stored');
    expect(full).toBeInstanceOf(QuotaFull);
    expect(refused).toMatchObject({ status: 400, message: 'said' });
  });

  it('asks again when no answer comes, and fails every track of the request when none ever does', async () => {
    const { line, requests, waits } = service();
    const stored = line.confirmations.confirm(upload('a'), 0);
    await settle();
    requests[0]!.fail(503);
    await settle();
    requests[1]!.answer();
    await stored;
    expect(waits).toEqual([1000]);

    const lost = line.confirmations.confirm(upload('b'), 0).catch((error: unknown) => error);
    for (let i = 2; i < 6; i++) {
      await settle();
      requests[i]!.fail(500);
    }
    expect(await lost).toBeInstanceOf(ApiError);
    // The next track is confirmed as if nothing happened.
    const next = line.confirmations.confirm(upload('c'), 0);
    await settle();
    requests[6]!.answer();
    await next;
  });

  it('gives the reserved room back in every case', async () => {
    const { line, requests } = service();
    line.room.learn(quota(0));
    await line.room.reserve(60);
    const refused = line.confirmations.confirm(upload('a'), 60).catch(() => {});
    await settle();
    requests[0]!.answer(() => 400);
    await refused;
    // The answer says 50 of 100 are used. Nothing else is reserved.
    await line.room.reserve(50);
  });
});

describe('the room in the account', () => {
  it('refuses a track that does not fit', async () => {
    const room = new Room();
    room.learn(quota(90));
    await expect(room.reserve(11)).rejects.toBeInstanceOf(QuotaFull);
    await room.reserve(10);
  });

  it('does not let two tracks count on the same room', async () => {
    const room = new Room();
    room.learn(quota(80));
    await room.reserve(15);
    const second = room.reserve(15).then(() => 'in', () => 'full');
    await settle();
    room.stored(15, quota(95));
    expect(await second).toBe('full');
  });

  it('lets a waiting track in when the one before it is not stored', async () => {
    const room = new Room();
    room.learn(quota(80));
    await room.reserve(15);
    const second = room.reserve(15).then(() => 'in', () => 'full');
    room.release(15);
    expect(await second).toBe('in');
  });

  it('refuses nothing without a limit, or when the usage could not be read', async () => {
    const room = new Room();
    await room.reserve(1e12);
    room.learn(quota(1e9, { unlimited: true }));
    await room.reserve(1e12);
  });
});

describe('the connections to the store', () => {
  it('uses at most four at a time', async () => {
    const { line, puts } = service();
    const all = Array.from({ length: 6 }, (_, i) => line.put(`u${i}`, new Uint8Array(1), { contentType: 'x' }));
    await settle();
    expect(puts.map((p) => p.url)).toEqual(['u0', 'u1', 'u2', 'u3']);
    puts[2]!.done();
    await settle();
    expect(puts.map((p) => p.url)).toEqual(['u0', 'u1', 'u2', 'u3', 'u4']);
    for (let i = 0; i < 6; i++) {
      puts[i]!.done();
      await settle();
    }
    await Promise.all(all);
  });
});
