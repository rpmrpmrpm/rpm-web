import { describe, expect, it, vi } from 'vitest';

import { Api, type Reply } from '../../src/api/http';
import { partial, whole } from './replies';
import { askStore, decideBySong, flagsBySong, MOST_SONG_SEARCHES, SONG_BREATH_MS, type AdvisoryAsk, type Catalogue, type Imported, type Song } from '../../src/import/explicit-fill';
import { Importer } from '../../src/import/importer';
import type { ImportMedia } from '../../src/import/media';
import { UploadLine } from '../../src/import/upload-line';
import { ImportQueue } from '../../src/import/queue';
import { ReleaseLookup } from '../../src/import/release';

const song = (title: string, seconds = 0, advisory = 0, artist: string | null = null): Song & { artist: string | null } => ({
  title,
  seconds,
  disc: 0,
  track: 0,
  advisory,
  artist,
});

const imported = (rpmId: string, title: string, seconds: number, advisory = 0): Imported => ({
  rpmId,
  song: song(title, seconds, advisory),
  album: 'Before I Self Destruct',
  artist: '50 Cent',
  albumArtist: '50 Cent',
  releaseId: null,
});

describe('the explicit flag song by song', () => {
  it('fills a song with no flag that the store says is explicit', () => {
    expect(decideBySong(song('Crime Wave', 224), true)).toBe(1);
    expect(decideBySong(song('Crime Wave'), true)).toBe(1);
  });

  it('changes nothing for not explicit or not known', () => {
    expect(decideBySong(song('Shake It Off', 219), false)).toBeNull();
    expect(decideBySong(song('Flight 187', 251), null)).toBeNull();
  });

  it('changes clean to explicit only when the length is known', () => {
    expect(decideBySong(song('Crime Wave', 224, 2), true)).toBe(1);
    expect(decideBySong(song('Crime Wave', 0, 2), true)).toBeNull();
  });

  it('never makes anything clean and never takes explicit away', () => {
    expect(decideBySong(song('Crime Wave', 224, 1), false)).toBeNull();
    expect(decideBySong(song('Crime Wave', 224, 0), false)).toBeNull();
  });

  it('gives flags only for the songs that change', () => {
    const record = [imported('a', 'Crime Wave', 224), imported('b', 'Stretch', 248, 2), imported('c', 'Strong Enough', 0, 2), imported('d', 'Flight 187', 251)];
    expect([...flagsBySong(record, [true, true, true, null])]).toEqual([
      ['a', 1],
      ['b', 1],
    ]);
  });
});

// An advisory answer that is whole.
const said = (explicit: (boolean | null)[]) => ({ explicit, whole: true });

describe('asking the API song by song', () => {
  const record = [song('The Invitation', 174.4), song('Crime Wave', 224, 2), song('Stretch', 248, 1), song('Flight 187', 251), song('Man’s World', 171, 0, '50 Cent feat. Hayes')];

  it('asks about the record first, then each song it left unknown, a pause before each', async () => {
    const asked: [string, string | null, readonly AdvisoryAsk[]][] = [];
    const catalogue = {
      advisory: async (artist: string, album: string | null, songs: readonly AdvisoryAsk[]) => {
        asked.push([artist, album, songs]);
        if (album) return said(songs.map((s) => (s.title === 'Flight 187' || s.title === 'Man’s World' ? null : true)));
        return said([songs[0]!.title === 'Flight 187' ? false : null]);
      },
    };
    const pauses: number[] = [];

    const store = await askStore(catalogue, '50 Cent', 'Before I Self Destruct', record, async (ms) => void pauses.push(ms));

    expect(store).toEqual({ explicit: [true, true, null, false, null], whole: true });
    // The song already explicit is not asked about. Lengths go as whole seconds.
    expect(asked[0]).toEqual([
      '50 Cent',
      'Before I Self Destruct',
      [
        { title: 'The Invitation', seconds: 174 },
        { title: 'Crime Wave', seconds: 224 },
        { title: 'Flight 187', seconds: 251 },
        { title: 'Man’s World', seconds: 171 },
      ],
    ]);
    expect(asked[1]).toEqual(['50 Cent', null, [{ title: 'Flight 187', seconds: 251 }]]);
    expect(asked[2]![0]).toBe('50 Cent feat. Hayes');
    expect(asked).toHaveLength(3);
    expect(pauses).toEqual([SONG_BREATH_MS, SONG_BREATH_MS]);
  });

  it('asks about no more than the limit of songs one by one', async () => {
    const advisory = vi.fn(async (_artist: string, _album: string | null, songs: readonly AdvisoryAsk[]) => said(songs.map(() => null)));
    const many = Array.from({ length: MOST_SONG_SEARCHES + 5 }, (_, i) => song(`Song ${i}`, 200));

    const store = await askStore({ advisory }, 'Somebody', 'Something', many, async () => {});

    expect(store.whole).toBe(true);
    expect(advisory).toHaveBeenCalledTimes(1 + MOST_SONG_SEARCHES);
  });

  it('throws when the record is not answered', async () => {
    const catalogue = { advisory: async () => Promise.reject(new Error('HTTP 503')) };
    await expect(askStore(catalogue, '50 Cent', 'Before I Self Destruct', record, async () => {})).rejects.toThrow();
  });

  it('stops at a song that is not answered and keeps what came before', async () => {
    const catalogue = {
      advisory: async (_artist: string, album: string | null, songs: readonly AdvisoryAsk[]) => {
        if (!album) throw new Error('HTTP 503');
        return said(songs.map((s) => (s.title === 'Crime Wave' ? true : null)));
      },
    };

    const store = await askStore(catalogue, '50 Cent', 'Before I Self Destruct', record, async () => {});

    expect(store).toEqual({ explicit: [null, true, null, null, null], whole: false });
  });

  it('does not read an answer with another number of songs', async () => {
    const store = await askStore({ advisory: async (_a, album) => said(album ? [true] : [null]) }, '50 Cent', 'X', [song('A', 1), song('B', 2)], async () => {});
    expect(store.explicit).toEqual([null, null]);
  });

  it('uses what an answer that is still partial says, and reports the record as not asked to the end', async () => {
    const catalogue = {
      advisory: async (_artist: string, album: string | null, songs: readonly AdvisoryAsk[]) =>
        album ? { explicit: songs.map((s) => (s.title === 'Crime Wave' ? true : null)), whole: false } : said([null]),
    };

    const store = await askStore(catalogue, '50 Cent', 'Before I Self Destruct', record, async () => {});

    expect(store).toEqual({ explicit: [null, true, null, null, null], whole: false });
  });

  it('sends the record as one address, each title with its length', async () => {
    const reply = vi.fn(async (_path: string, read: (raw: unknown) => unknown) =>
      whole(read({ songs: [{ title: 'Crime Wave', seconds: 224, explicit: true }, { title: 'Flight 187', seconds: 0, explicit: null }] })),
    );
    const lookup = new ReleaseLookup({ reply } as never);

    const answers = await lookup.advisory('50 Cent', 'Before I Self Destruct', [
      { title: 'Crime Wave', seconds: 224.4 },
      { title: 'Flight 187', seconds: 0 },
    ]);

    expect(answers).toEqual({ explicit: [true, null], whole: true });
    expect(reply.mock.calls[0]![0]).toBe('metadata/advisory?artist=50+Cent&album=Before+I+Self+Destruct&title=Crime+Wave&seconds=224&title=Flight+187&seconds=0');
  });

  it('waits out the re-ask of a partial answer, and says whether the last answer is whole', async () => {
    const songs = (explicit: boolean | null) => ({ songs: [{ explicit }] });
    const ask = async (second: Reply<unknown>) =>
      new ReleaseLookup({ reply: async () => partial(songs(null), second) } as never).advisory('50 Cent', null, [{ title: 'Crime Wave', seconds: 224 }]);

    expect(await ask(whole(songs(true)))).toEqual({ explicit: [true], whole: true });
    expect(await ask({ value: songs(true), whole: false, later: null })).toEqual({ explicit: [true], whole: false });
  });
});

describe('the explicit look-up after an import, for a record with no sure release', () => {
  it('writes the flags the API gives song by song', async () => {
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
    // The catalogue knows no release of this record; the store has its songs.
    const catalogue: Catalogue = {
      searchRpm: async () => [],
      detail: async () => Promise.reject(new Error('not asked')),
      advisory: async (_artist, _album, songs) => said(songs.map((s) => (s.title === 'Crime Wave' ? true : null))),
    };

    const queue = new ImportQueue();
    const rows = queue.add([
      { file: new File([new Uint8Array(4)], '07.flac'), path: 'BISD/07.flac' },
      { file: new File([new Uint8Array(5)], '17.flac'), path: 'BISD/17.flac' },
    ]);
    rows[0]!.tags = { Title: 'Crime Wave', Artist: '50 Cent', Album: 'Before I Self Destruct', TrackNumber: 7, DurationSeconds: 224 };
    rows[1]!.tags = { Title: 'Flight 187', Artist: '50 Cent', Album: 'Before I Self Destruct', TrackNumber: 17, DurationSeconds: 251 };
    for (const row of rows) row.state = 'ready';

    let id = 0;
    const importer = new Importer(api, media, line, { copiesOf: () => [] }, queue, Infinity, () => `id-${++id}`, catalogue);
    await importer.run(rows, () => {});
    expect(await importer.flagging).toBe(1);

    const push = calls.find((call) => call.path === 'cloud/catalog/tags' && JSON.stringify(call.body).includes('advisory'));
    expect(push?.body).toEqual({ items: [{ rpmId: 'id-1', tags: { advisory: 1 } }] });
  });
});
