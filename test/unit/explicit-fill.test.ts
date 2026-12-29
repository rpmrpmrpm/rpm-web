import { describe, expect, it, vi } from 'vitest';

import { Api } from '../../src/api/http';
import { askFor, byRecord, decide, findRelease, flagsFor, NEAR_SECONDS, STRONG_SECONDS, titleKey, type Catalogue, type Imported, type Song } from '../../src/import/explicit-fill';
import { EXPLICIT_MARK } from '../../src/import/explicit-mark';
import { Importer } from '../../src/import/importer';
import type { ImportMedia } from '../../src/import/media';
import { UploadLine } from '../../src/import/upload-line';
import { DISC_NAME, ImportQueue } from '../../src/import/queue';
import { readRpmRelease, type ReleaseDetail, type ReleaseTrack } from '../../src/import/release';

const T = (position: number, title: string, lengthSeconds: number, advisory: number): ReleaseTrack => ({
  position,
  title,
  artist: 'Kendrick Lamar',
  lengthSeconds,
  disc: 0,
  discPosition: position,
  advisory,
});

const release = (...tracks: ReleaseTrack[]): ReleaseDetail => ({
  provider: 'rpm',
  id: 'r1',
  title: 'DAMN.',
  artist: 'Kendrick Lamar',
  year: 2017,
  originalYear: 2017,
  country: 'US',
  format: 'CD',
  tracks,
  discCount: 1,
  artistSort: null,
  artistId: null,
  releaseGroupId: null,
  barcode: null,
  label: null,
  catalogNumber: null,
  genre: null,
  subgenre: null,
  coverUrl: null,
});

const damn = release(T(1, 'BLOOD.', 118, 0), T(2, 'DNA.', 185, 1), T(3, 'YAH.', 160, 1), T(4, 'ELEMENT.', 208, 1));

const song = (title: string, seconds = 0, track = 0, advisory = 0): Song => ({ title, seconds, disc: 0, track, advisory });

describe('the explicit flag from a release', () => {
  it('fills a song with no flag from the track of its name', () => {
    expect(decide(song('DNA.', 186), damn, 4)).toBe(1);
    expect(decide(song('dna'), damn, 4)).toBe(1);
    expect(decide(song(`DNA. (feat. Rihanna) [Remastered] ${EXPLICIT_MARK}`), damn, 4)).toBe(1);
    expect(titleKey('Élément (Live)')).toBe('element');
  });

  it('leaves a song alone when the length is too far, the track is not explicit, or there is no track', () => {
    expect(decide(song('DNA.', 185 + NEAR_SECONDS + 1), damn, 4)).toBeNull();
    expect(decide(song('BLOOD.'), damn, 4)).toBeNull();
    expect(decide(song('LOYALTY.'), damn, 4)).toBeNull();
  });

  it('never changes explicit and never makes anything clean', () => {
    expect(decide(song('BLOOD.', 0, 0, 1), damn, 4)).toBeNull();
    expect(decide(song('DNA.'), release(T(1, 'DNA.', 185, 2)), 1)).toBeNull();
  });

  it('changes clean to explicit only on a strong match', () => {
    expect(decide(song('DNA.', 186, 2, 2), damn, 4)).toBe(1);
    expect(decide(song('DNA.', 186, 3, 2), damn, 4)).toBeNull();
    expect(decide(song('DNA.', 0, 2, 2), damn, 4)).toBeNull();
    expect(decide(song('DNA.', 185 + STRONG_SECONDS + 1, 2, 2), damn, 4)).toBeNull();
    expect(decide(song('DNA.', 186, 2, 2), damn, 5)).toBeNull();
  });

  it('answers several tracks of one name by place, or only when they agree', () => {
    const record = release(T(1, 'Intro', 60, 1), T(2, 'Song', 200, 0), T(3, 'Intro', 60, 0));
    expect(decide(song('Intro', 0, 1), record, 3)).toBe(1);
    expect(decide(song('Intro', 0, 3), record, 3)).toBeNull();
    expect(decide(song('Intro'), record, 3)).toBeNull();
  });

  it('reads the flag of each track from the rpm listing', () => {
    const detail = readRpmRelease({ id: 'a', title: 'One', tracks: [{ title: 'A', advisory: 1 }, { title: 'B', advisory: 7 }, { title: 'C' }] });
    expect(detail.tracks.map((track) => track.advisory)).toEqual([1, 0, 0]);
  });
});

const imported = (rpmId: string, title: string, track: number, seconds: number, advisory = 0, album = 'DAMN.'): Imported => ({
  rpmId,
  song: { title, seconds, disc: 0, track, advisory },
  album,
  artist: 'Kendrick Lamar',
  albumArtist: null,
  releaseId: null,
});

describe('the records of an import', () => {
  it('are grouped by album and artist, and only asked about when a flag could change', () => {
    const groups = byRecord([imported('a', 'DNA.', 2, 185), imported('b', 'Other', 1, 100, 0, 'good kid'), imported('c', 'YAH.', 3, 160)]);
    expect(groups.map((group) => group.map((one) => one.rpmId))).toEqual([['a', 'c'], ['b']]);
    expect(askFor([imported('a', 'DNA.', 2, 185, 1)])).toBeNull();
    expect(askFor(groups[0]!)).toMatchObject({ artist: 'Kendrick Lamar', title: 'DAMN.', trackCount: 2, releaseId: null });
  });

  it('give flags only for the songs that change', () => {
    const record = [imported('a', 'BLOOD.', 1, 118), imported('b', 'DNA.', 2, 185), imported('c', 'YAH.', 3, 160, 1)];
    expect([...flagsFor(record, damn)]).toEqual([['b', 1]]);
  });

  it('find the release the catalogue is sure of, and not a near miss', async () => {
    const catalogue: Catalogue = {
      searchRpm: vi.fn(async () => [
        { provider: 'rpm' as const, id: 'single', title: 'DAMN.', artist: 'Kendrick Lamar', year: 0, country: null, format: null, trackCount: 1, label: null, catalogNumber: null, relevance: 100, coverUrl: null },
        { provider: 'rpm' as const, id: 'r1', title: 'DAMN. (Collectors Edition)', artist: 'Kendrick Lamar', year: 0, country: null, format: null, trackCount: 4, label: null, catalogNumber: null, relevance: 90, coverUrl: null },
      ]),
      detail: vi.fn(async ({ id }) => ({ ...damn, id })),
      advisory: async () => ({ explicit: [], whole: true }),
    };
    const found = await findRelease(catalogue, { artist: 'Kendrick Lamar', title: 'DAMN.', trackCount: 4, releaseId: null });
    expect(found?.id).toBe('r1');

    await expect(findRelease({ ...catalogue, searchRpm: async () => [] }, { artist: 'X', title: 'Y', trackCount: 4, releaseId: null })).resolves.toBeNull();
    await expect(findRelease({ ...catalogue, searchRpm: async () => Promise.reject(new Error('offline')) }, { artist: 'X', title: 'Y', trackCount: 4, releaseId: null })).rejects.toThrow();
  });
});

describe('pictures of the disc that arrive with the files', () => {
  it('are named the way rippers name them', () => {
    for (const name of ['cd', 'cd1', 'disc 1', 'disk-2', 'cdart', 'cd art', 'disc_label', 'media']) expect(DISC_NAME.test(name)).toBe(true);
    for (const name of ['cover', 'back', 'cd front', 'discography']) expect(DISC_NAME.test(name)).toBe(false);
  });

  it('are kept by folder, a name with no number first and then the lowest', () => {
    const queue = new ImportQueue();
    const picked = (path: string) => ({ file: new File([new Uint8Array(1)], path.split('/').pop()!), path });
    queue.add([picked('A/cd2.jpg'), picked('A/cd1.jpg'), picked('B/cd.png'), picked('B/cd1.png'), picked('A/1.flac')]);
    expect(queue.discs.get('A')?.name).toBe('cd1.jpg');
    expect(queue.discs.get('B')?.name).toBe('cd.png');
  });
});

describe('the explicit look-up after an import', () => {
  it('writes the flags it finds onto the catalogue rows of the tracks just uploaded', async () => {
    const calls: { path: string; body: unknown }[] = [];
    const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
    const fetcher = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      const path = String(url).replace('/api/', '').split('?')[0]!;
      calls.push({ path, body: init?.body ? JSON.parse(String(init.body)) : null });
      if (path === 'cloud/quota') return json({ usedBytes: 0, quotaBytes: 1000, fileCount: 0 });
      if (path === 'cloud/upload/init') return json({ status: 'upload', sidecarUrl: 'sidecar', blobUrl: 'blob', checksumSha256: 'sum' });
      if (path === 'cloud/upload/complete/batch') {
        const { items } = calls.at(-1)!.body as { items: { rpmId: string }[] };
        return json({ items: items.map(({ rpmId }) => ({ rpmId, status: 200 })), quota: { usedBytes: 3, quotaBytes: 1000, fileCount: 1 } });
      }
      return json({});
    });
    const api = new Api('/api/', { accessToken: async () => 't' }, fetcher as unknown as typeof fetch, async () => {});
    const media: ImportMedia = {
      tags: async () => ({ tags: {}, hasArt: false }),
      art: async () => null,
      canonical: async () => ({ bytes: new Uint8Array([1, 2, 3]), sha256: 'a'.repeat(64) }),
      fingerprint: async () => ({ text: 'print', raw: [1], seconds: 1 }),
      clip: async () => new Uint8Array(1),
    };
    const line = new UploadLine(api, { put: async () => {} }, { start: 1, most: 1, bytes: 1e9 }, async () => {});
    const catalogue: Catalogue = {
      searchRpm: async () => [{ provider: 'rpm', id: 'r1', title: 'DAMN.', artist: 'Kendrick Lamar', year: 0, country: null, format: null, trackCount: 4, label: null, catalogNumber: null, relevance: 1, coverUrl: null }],
      detail: async () => damn,
      // BLOOD. has no flag on the listing, so it is asked about song by song: not known.
      advisory: async (_artist, _album, songs) => ({ explicit: songs.map(() => null), whole: true }),
    };

    const queue = new ImportQueue();
    const rows = queue.add([
      { file: new File([new Uint8Array(4)], '01.flac'), path: 'DAMN/01.flac' },
      { file: new File([new Uint8Array(5)], '02.flac'), path: 'DAMN/02.flac' },
    ]);
    rows[0]!.tags = { Title: 'BLOOD.', Artist: 'Kendrick Lamar', Album: 'DAMN.', TrackNumber: 1, DurationSeconds: 118 };
    rows[1]!.tags = { Title: 'DNA.', Artist: 'Kendrick Lamar', Album: 'DAMN.', TrackNumber: 2, DurationSeconds: 185 };
    for (const row of rows) row.state = 'ready';

    let id = 0;
    const importer = new Importer(api, media, line, { copiesOf: () => [] }, queue, Infinity, () => `id-${++id}`, catalogue);
    await importer.run(rows, () => {});
    expect(await importer.flagging).toBe(1);

    // BLOOD. is not explicit on the listing, so only DNA. is written.
    const push = calls.find((call) => call.path === 'cloud/catalog/tags' && JSON.stringify(call.body).includes('advisory'));
    expect(push?.body).toEqual({ items: [{ rpmId: 'id-2', tags: { advisory: 1 } }] });
  });
});
