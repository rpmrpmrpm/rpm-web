import { describe, expect, it } from 'vitest';

import { UploadLanes } from '../../src/import/upload-lanes';
import { QuotaFull } from '../../src/import/upload-line';
import { albumBatches, estimate, mergeDetails } from '../../src/migration/merge';
import { deviceId, tagRule, type RemoteFile, type SourceKind, type SourceLibrary, type SourceTrack } from '../../src/migration/model';
import type { TrackTags } from '../../src/import/queue';
import { MemoryRecordStore, MigrationRecord } from '../../src/migration/record';
import { migrationReport } from '../../src/migration/report';
import { runMigration, type CatalogueTrack, type MigrationCloud, type RunProgress, type TrackImporter } from '../../src/migration/run';
import { ServerBlocked, SignInExpired, type MediaServer } from '../../src/migration/server';

const Y2015 = new Date('2015-03-04T05:06:07Z');
const Y2021 = new Date('2021-01-02T03:04:05Z');
const seconds = (at: Date) => Math.floor(at.getTime() / 1000);

function local(id: string, album: string, title: string, extra: Partial<SourceTrack> = {}): SourceTrack {
  return {
    sourceId: id, file: { kind: 'local', path: `/Users/test/Music/Band/${album}/${title}.flac` }, title, artist: 'Band', album, albumArtist: 'Band',
    trackNumber: 1, discNumber: 1, year: 0, genre: '', durationSeconds: 200, sizeBytes: 100, rating: 0, favorite: false, plays: 0, lastPlayed: null, added: null, ...extra,
  };
}

function remote(id: string, album: string, title: string): SourceTrack {
  return { ...local(id, album, title), file: { kind: 'remote', key: id, extension: '.flac', size: 100 } };
}

const library = (tracks: SourceTrack[], extra: Partial<SourceLibrary> = {}): SourceLibrary =>
  ({ kind: 'musicbee', libraryId: 'lib-1', name: 'MusicBee', tracks, playlists: [], skipped: [], ...extra });

class FakeImporter implements TrackImporter {
  calls: { path: string; addedAt: number; replace: Partial<TrackTags> }[] = [];
  known = new Set<string>();
  failing = new Set<string>();
  full = new Set<string>();
  // Answers to give before the real one, per path: no answer at all, or a failure to try again later.
  first = new Map<string, ('noanswer' | 'again')[]>();
  async importOne(file: File, path: string, addedAt: number, replace: Partial<TrackTags>) {
    this.calls.push({ path, addedAt, replace });
    if (this.full.has(path)) throw new QuotaFull();
    const next = this.first.get(path)?.shift();
    if (next === 'noanswer') return { noAnswer: true as const };
    if (next === 'again') return { failed: 'Cloud_FailUnknown', final: false };
    if (this.failing.has(path)) return { failed: 'Cloud_FailUnreadable', final: true };
    return { rpmId: (this.known.has(path) ? 'held-' : 'id-') + file.name, known: this.known.has(path) };
  }
}

class FakeCloud implements MigrationCloud {
  space = { used: 0, quota: 0, unlimited: true };
  quotaFailures = 0;
  tracks: CatalogueTrack[] = [];
  marks: { rpmId: string; at: number }[] = [];
  ratings: { rpmId: string; rating: number }[] = [];
  plays: { device: string; rows: { rpmId: string; plays: number; lastPlayedAt: number }[] }[] = [];
  added: { rpmId: string; addedAt: number }[] = [];
  lists: { playlistId: string; name: string; folder: string[]; trackIds: string[] }[] = [];
  async quota() { return this.quotaFailures-- > 0 ? null : this.space; }
  catalogue() { return this.tracks; }
  async mark(rpmId: string, at: number) { this.marks.push({ rpmId, at }); }
  async putRatings(rows: { rpmId: string; rating: number }[]) { this.ratings.push(...rows); }
  async putPlays(device: string, rows: { rpmId: string; plays: number; lastPlayedAt: number }[]) { this.plays.push({ device, rows }); }
  async putAdded(rows: { rpmId: string; addedAt: number }[]) { this.added.push(...rows); }
  async playlists() { return this.lists.map((l) => ({ ...l })); }
  async createPlaylist(name: string, trackIds: string[], folder: string[]) {
    const playlistId = `pl-${this.lists.length + 1}`;
    this.lists.push({ playlistId, name, folder, trackIds: [...trackIds] });
    return playlistId;
  }
  async appendToPlaylist(id: string, trackIds: string[]) { this.lists.find((l) => l.playlistId === id)!.trackIds.push(...trackIds); }
  async fillIn(id: string, made: string[], whole: string[], fresh: string[]) {
    const list = this.lists.find((l) => l.playlistId === id)!;
    const untouched = list.trackIds.length === made.length && list.trackIds.every((t, i) => t === made[i]);
    list.trackIds = untouched ? [...whole] : [...list.trackIds, ...fresh];
    return untouched;
  }
}

class FakeServer implements MediaServer {
  readonly kind = 'jellyfin' as const;
  expired = false;
  unreachable = 0;
  opens = 0;
  async read(): Promise<SourceLibrary> { throw new Error('not used'); }
  async open(file: RemoteFile) {
    this.opens++;
    if (this.expired) throw new SignInExpired();
    if (this.unreachable-- > 0) throw new ServerBlocked();
    return new Blob([new Uint8Array([1, 2, 3])], { type: 'audio/flac' });
  }
}

const picked = (lib: SourceLibrary, skip: string[] = []) =>
  new Map(lib.tracks.filter((t) => t.file.kind === 'local' && !skip.includes(t.sourceId)).map((t) => {
    const path = (t.file as { path: string }).path;
    return [t.sourceId, { file: new File([new Uint8Array(4)], path.split('/').pop()!), path: path.slice(1) }];
  }));

async function run(lib: SourceLibrary, options: { store?: MemoryRecordStore; importer?: FakeImporter; cloud?: FakeCloud; server?: MediaServer | null; skip?: string[]; signal?: AbortSignal; lanes?: number; onProgress?: (p: RunProgress) => void } = {}) {
  const store = options.store ?? new MemoryRecordStore();
  const record = await MigrationRecord.open(store, 'user-1', lib);
  const importer = options.importer ?? new FakeImporter();
  const cloud = options.cloud ?? new FakeCloud();
  // A clock the waits move on, so a backoff of minutes takes no time.
  let clock = Date.parse('2026-01-01T00:00:00Z');
  const stages: string[] = [];
  const end = await runMigration({
    library: lib, record, importer, cloud, server: options.server ?? null, lanes: new UploadLanes({ start: options.lanes ?? 1, most: options.lanes ?? 1, bytes: 1e9 }), picked: picked(lib, options.skip),
    label: lib.name, progress: (p) => { stages.push(p.stage); options.onProgress?.(p); }, signal: options.signal ?? new AbortController().signal,
    now: () => clock,
    delay: async (ms) => { clock += ms; },
  });
  return { end, record, importer, cloud, store, stages };
}

describe('whose tags win', () => {
  const tagged = (kind: SourceKind, extra: Partial<SourceTrack>) =>
    library([{ ...remote('s1', 'Record', 'One'), ...extra }], { kind });

  it('uploads with the source tags when the source tags win', async () => {
    const lib = tagged('ibroadcast', { title: 'New title', artist: 'Guest', album: 'New album', albumArtist: 'Band', trackNumber: 4, discNumber: 2, year: 2004, genre: 'Jazz' });

    const { importer } = await run(lib, { server: new FakeServer() });

    expect(importer.calls[0]!.replace).toEqual({ Title: 'New title', Artist: 'Guest', Album: 'New album', AlbumArtist: 'Band', TrackNumber: 4, DiscNumber: 2, Year: 2004, Genre: 'Jazz' });
  });

  it('leaves out what the source does not give', async () => {
    const lib = tagged('ibroadcast', { title: 'New title', artist: '', album: '', albumArtist: '', trackNumber: 0, discNumber: 0, year: 0, genre: '' });

    const { importer } = await run(lib, { server: new FakeServer() });

    expect(importer.calls[0]!.replace).toEqual({ Title: 'New title' });
  });

  it('uploads with the file tags for an app that reads its tags from the file', async () => {
    const lib = tagged('jellyfin', { title: 'New title', year: 2004, genre: 'Jazz' });

    const { importer } = await run(lib, { server: new FakeServer() });

    expect(importer.calls[0]!.replace).toEqual({});
  });

  it('makes only iBroadcast tags win', () => {
    const kinds: SourceKind[] = ['musicbee', 'itunes', 'jellyfin', 'plex', 'navidrome', 'playlistfiles', 'ibroadcast'];
    expect(kinds.map(tagRule)).toEqual(['file', 'file', 'file', 'file', 'file', 'file', 'source']);
  });
});

describe('the web import run', () => {
  it('imports local files and sends their details', async () => {
    const lib = library([local('s1', 'Record', 'One', { rating: 8, favorite: true, plays: 5, lastPlayed: Y2021, added: Y2015 }), local('s2', 'Record', 'Two')]);

    const { end, record, importer, cloud } = await run(lib);

    expect(end).toBe('finished');
    expect(record.counts()).toEqual({ found: 2, imported: 2, alreadyInRpm: 0, notImported: 0, waiting: 0 });
    expect(importer.calls.map((c) => c.addedAt)[0]).toBe(seconds(Y2015));
    expect(cloud.ratings).toEqual([{ rpmId: 'id-One.flac', rating: 8 }]);
    expect(cloud.marks.map((m) => m.rpmId)).toEqual(['id-One.flac']);
    expect(cloud.plays).toEqual([{ device: deviceId(lib), rows: [{ rpmId: 'id-One.flac', plays: 5, lastPlayedAt: seconds(Y2021) }] }]);
    expect(record.unfinished).toBe(false);
  });

  it('reports a file that was not in the picked folder', async () => {
    const lib = library([local('s1', 'Record', 'One')]);

    const { record } = await run(lib, { skip: ['s1'] });

    expect(record.rows('notimported')).toEqual([expect.objectContaining({ sourceId: 's1', reason: 'Migration_ReasonFileNotFound', detail: '/Users/test/Music/Band/Record/One.flac' })]);
  });

  it('merges a song the account already holds, by its tags, without uploading', async () => {
    const cloud = new FakeCloud();
    cloud.tracks = [{ rpmId: 'cloud-1', artist: 'band', album: 'RECORD', title: 'one', durationSeconds: 201, extension: '.mp3', favorite: false, rating: 0, addedAt: seconds(Y2021) }];
    const lib = library([local('s1', 'Record', 'One', { rating: 6, favorite: true, added: Y2015 })]);

    const { record, importer } = await run(lib, { cloud });

    expect(importer.calls).toHaveLength(0);
    expect(record.rows('already')).toEqual([expect.objectContaining({ sourceId: 's1', rpmId: 'cloud-1', reason: 'Migration_ReasonLowerQualityInRpm' })]);
    expect(cloud.ratings).toEqual([{ rpmId: 'cloud-1', rating: 6 }]);
    expect(cloud.added).toEqual([{ rpmId: 'cloud-1', addedAt: seconds(Y2015) }]);
    expect(cloud.marks.map((m) => m.rpmId)).toEqual(['cloud-1']);
  });

  it('matches a song whose artist or album rpm corrected, but not the same title on another record', async () => {
    const cloud = new FakeCloud();
    cloud.tracks = [
      { rpmId: 'cloud-1', artist: 'Beyoncé', album: 'Record', title: 'One', durationSeconds: 200, extension: '.flac', favorite: false, rating: 0, addedAt: 1 },
      { rpmId: 'cloud-2', artist: 'Band', album: 'Record (Deluxe Edition)', title: 'Two!', durationSeconds: 200, extension: '.flac', favorite: false, rating: 0, addedAt: 1 },
      { rpmId: 'cloud-3', artist: 'Other Act', album: 'Elsewhere', title: 'Intro', durationSeconds: 200, extension: '.flac', favorite: false, rating: 0, addedAt: 1 },
    ];
    const lib = library([local('s1', 'Record', 'One', { artist: 'Beyonce' }), local('s2', 'Record', 'Two'), local('s3', 'Record', 'Intro')]);

    const { record, importer } = await run(lib, { cloud });

    expect(record.rows('already').map((r) => [r.sourceId, r.rpmId])).toEqual([['s1', 'cloud-1'], ['s2', 'cloud-2']]);
    expect(importer.calls).toHaveLength(1);
  });

  it('keeps a rating the account already has', async () => {
    const cloud = new FakeCloud();
    cloud.tracks = [{ rpmId: 'cloud-1', artist: 'Band', album: 'Record', title: 'One', durationSeconds: 200, extension: '.flac', favorite: true, rating: 3, addedAt: 1 }];

    await run(library([local('s1', 'Record', 'One', { rating: 9, favorite: true })]), { cloud });

    expect(cloud.ratings).toEqual([]);
    expect(cloud.marks).toEqual([]);
  });

  it('counts a track the importer found already held as already in rpm', async () => {
    const importer = new FakeImporter();
    importer.known.add('Users/test/Music/Band/Record/One.flac');

    const { record } = await run(library([local('s1', 'Record', 'One')]), { importer });

    expect(record.rows('already')).toEqual([expect.objectContaining({ rpmId: 'held-One.flac' })]);
  });

  it('pauses on an expired server sign-in and keeps the track waiting', async () => {
    const server = new FakeServer();
    server.expired = true;

    const { end, record } = await run(library([remote('j1', 'Record', 'One')], { kind: 'jellyfin' }), { server });

    expect(end).toBe('signin');
    expect(record.due(Date.now()).map((r) => r.sourceId)).toEqual(['j1']);
  });

  it('downloads a server track and imports it', async () => {
    const { end, record, importer } = await run(library([remote('j1', 'Record', 'One')], { kind: 'jellyfin' }), { server: new FakeServer() });

    expect(end).toBe('finished');
    expect(importer.calls).toHaveLength(1);
    expect(record.counts().imported).toBe(1);
  });

  it('continues where it stopped, from what the store kept', async () => {
    const lib = library([local('s1', 'Record', 'One'), local('s2', 'Record', 'Two'), local('s3', 'Record', 'Three')]);
    const store = new MemoryRecordStore();
    const stop = new AbortController();
    const importer = new FakeImporter();

    const first = await run(lib, { store, importer, signal: stop.signal, onProgress: () => { if (importer.calls.length >= 1) stop.abort(); } });
    const second = await run(lib, { store, importer });

    expect(first.end).toBe('paused');
    expect(second.end).toBe('finished');
    expect(importer.calls.map((c) => c.path)).toEqual(['Users/test/Music/Band/Record/One.flac', 'Users/test/Music/Band/Record/Two.flac', 'Users/test/Music/Band/Record/Three.flac']);
    expect(second.record.counts().imported).toBe(3);
  });

  it('imports only new tracks on a second run and replaces the plays', async () => {
    const store = new MemoryRecordStore();
    const cloud = new FakeCloud();
    const importer = new FakeImporter();
    await run(library([local('s1', 'Record', 'One', { plays: 10 })]), { store, cloud, importer });

    await run(library([local('s1', 'Record', 'One', { plays: 12 }), local('s2', 'Record', 'Two')]), { store, cloud, importer });

    expect(importer.calls).toHaveLength(2);
    expect(cloud.plays.map((p) => p.rows.map((r) => r.plays))).toEqual([[10], [12]]);
  });

  it('takes albums whole when the cloud fills up', async () => {
    const cloud = new FakeCloud();
    cloud.space = { used: 0, quota: 250, unlimited: false };
    const lib = library([local('a1', 'First', 'One'), local('a2', 'First', 'Two'), local('b1', 'Second', 'One'), local('b2', 'Second', 'Two')]);

    const { end, record } = await run(lib, { cloud });

    expect(end).toBe('cloudfull');
    expect(record.counts().imported).toBe(2);
    expect(record.due(Date.now()).map((r) => r.sourceId)).toEqual(['b1', 'b2']);
  });

  it('stops when the store says it is full', async () => {
    const importer = new FakeImporter();
    importer.full.add('Users/test/Music/Band/Record/Two.flac');

    const { end, record } = await run(library([local('s1', 'Record', 'One'), local('s2', 'Record', 'Two')]), { importer });

    expect(end).toBe('cloudfull');
    expect(record.counts().imported).toBe(1);
  });

  it('adds playlists in order, with repeats and folders, renaming a clash', async () => {
    const cloud = new FakeCloud();
    cloud.lists = [{ playlistId: 'mine', name: 'Mix', folder: [], trackIds: [] }];
    const lib = library([local('a', 'Record', 'A'), local('b', 'Record', 'B')], {
      playlists: [
        { sourceId: 'p1', name: 'Mix', folder: [], smart: false, trackIds: ['b', 'a', 'b'], unresolved: [] },
        { sourceId: 'p2', name: 'Late', folder: ['Moods', 'Evening'], smart: true, trackIds: ['a', 'x'], unresolved: ['999'] },
      ],
    });

    const { record } = await run(lib, { cloud });

    expect(cloud.lists.slice(1)).toEqual([
      { playlistId: 'pl-2', name: 'Mix (MusicBee)', folder: [], trackIds: ['id-B.flac', 'id-A.flac', 'id-B.flac'] },
      { playlistId: 'pl-3', name: 'Late', folder: ['Moods', 'Evening'], trackIds: ['id-A.flac'] },
    ]);
    expect(record.playlistOutcomes).toEqual([
      { name: 'Mix (MusicBee)', entries: 3, unmatched: 0, wasSmart: false, renamed: true },
      { name: 'Late', entries: 1, unmatched: 2, wasSmart: true, renamed: false },
    ]);
  });

  it('waits for the connection and tries the same track again, without counting a failure', async () => {
    const importer = new FakeImporter();
    importer.first.set('Users/test/Music/Band/Record/One.flac', ['noanswer', 'noanswer', 'noanswer', 'noanswer', 'noanswer', 'noanswer']);

    const { end, record, stages } = await run(library([local('s1', 'Record', 'One')]), { importer });

    expect(end).toBe('finished');
    expect(record.counts().imported).toBe(1);
    expect(importer.calls).toHaveLength(7);
    expect(stages).toContain('waiting');
  });

  it('tries an upload that failed again later, and notes one the cloud cannot take', async () => {
    const importer = new FakeImporter();
    importer.first.set('Users/test/Music/Band/Record/One.flac', ['again', 'again']);
    importer.failing.add('Users/test/Music/Band/Record/Two.flac');

    const { end, record } = await run(library([local('s1', 'Record', 'One'), local('s2', 'Record', 'Two')]), { importer });

    expect(end).toBe('finished');
    expect(record.rows('imported').map((r) => r.sourceId)).toEqual(['s1']);
    expect(record.rows('notimported')).toEqual([expect.objectContaining({ sourceId: 's2', reason: 'Cloud_FailUnreadable' })]);
  });

  it('waits for a quota that could not be read instead of stopping', async () => {
    const cloud = new FakeCloud();
    cloud.space = { used: 0, quota: 1_000_000, unlimited: false };
    cloud.quotaFailures = 3;

    const { end, record, stages } = await run(library([local('s1', 'Record', 'One')]), { cloud });

    expect(end).toBe('finished');
    expect(record.counts().imported).toBe(1);
    expect(stages).toContain('waiting');
  });

  it('waits for a media server that gives no answer, without counting a failure', async () => {
    const server = new FakeServer();
    server.unreachable = 8;

    const { end, record } = await run(library([remote('j1', 'Record', 'One')], { kind: 'jellyfin' }), { server });

    expect(end).toBe('finished');
    expect(record.counts().imported).toBe(1);
    expect(server.opens).toBe(9);
  });

  it('tries the tracks that failed before on a new run', async () => {
    const store = new MemoryRecordStore();
    const lib = library([local('s1', 'Record', 'One')]);
    await run(lib, { store, skip: ['s1'] });

    const { end, record } = await run(lib, { store });

    expect(end).toBe('finished');
    expect(record.counts()).toEqual({ found: 1, imported: 1, alreadyInRpm: 0, notImported: 0, waiting: 0 });
  });

  it('uploads one file listed under two ids once', async () => {
    const lib = library([local('i1', 'Record', 'One'), { ...local('i2', 'Record', 'One (live)'), file: { kind: 'local', path: '/Users/test/Music/Band/Record/One.flac' } }]);
    const importer = new FakeImporter();

    const { record } = await run(lib, { importer });

    expect(importer.calls).toHaveLength(1);
    expect(record.rows('already')).toEqual([expect.objectContaining({ sourceId: 'i2', rpmId: 'id-One.flac' })]);
  });

  it('uploads one song listed twice with the same tags once', async () => {
    const lib = library([local('i1', 'Record', 'One'), { ...local('i2', 'Record', 'One'), file: { kind: 'local', path: '/Users/test/Music/Copy/One.flac' } }]);
    const importer = new FakeImporter();

    await run(lib, { importer });

    expect(importer.calls).toHaveLength(1);
  });

  it('puts the tracks that arrive after a stop in their playlist places', async () => {
    const store = new MemoryRecordStore();
    const cloud = new FakeCloud();
    cloud.space = { used: 0, quota: 150, unlimited: false };
    const tracks = [local('a1', 'First', 'Alpha'), local('b1', 'Second', 'Beta'), local('b2', 'Second', 'Gamma')];
    const lib = library(tracks, { playlists: [{ sourceId: 'p1', name: 'Mix', folder: [], smart: false, trackIds: ['b1', 'a1', 'b2'], unresolved: [] }] });

    const first = await run(lib, { store, cloud });
    cloud.space = { used: 100, quota: 1000, unlimited: false };
    await run(lib, { store, cloud });

    expect(first.end).toBe('cloudfull');
    expect(cloud.lists[0]!.trackIds).toEqual(['id-Beta.flac', 'id-Alpha.flac', 'id-Gamma.flac']);
  });

  it('sends no date before 1970 or after now', async () => {
    const future = new Date('2099-01-01T00:00:00Z');
    const old = new Date('1950-01-01T00:00:00Z');
    const cloud = new FakeCloud();
    cloud.tracks = [{ rpmId: 'cloud-1', artist: 'Band', album: 'Record', title: 'Two', durationSeconds: 200, extension: '.flac', favorite: false, rating: 0, addedAt: seconds(Y2021) }];
    const lib = library([local('s1', 'Record', 'One', { added: future, lastPlayed: future, plays: 1 }), local('s2', 'Record', 'Two', { added: old })]);

    const { importer } = await run(lib, { cloud });

    const now = Date.parse('2026-01-01T00:00:00Z') / 1000;
    expect(importer.calls[0]!.addedAt).toBe(now);
    expect(cloud.added).toEqual([]);
    expect(cloud.plays.flatMap((p) => p.rows.map((r) => r.lastPlayedAt))).toEqual([0]);
  });

  it('links a playlist another device already imported instead of making a second one', async () => {
    const cloud = new FakeCloud();
    cloud.lists = [
      { playlistId: 'mine', name: 'Mix', folder: [], trackIds: [] },
      { playlistId: 'from-desktop', name: 'Mix (MusicBee)', folder: [], trackIds: ['id-B.flac', 'id-A.flac'] },
    ];
    const lib = library([local('a', 'Record', 'A'), local('b', 'Record', 'B')], {
      playlists: [{ sourceId: 'p1', name: 'Mix', folder: [], smart: false, trackIds: ['b', 'a'], unresolved: [] }],
    });

    const { record } = await run(lib, { cloud });

    expect(cloud.lists).toHaveLength(2);
    expect(record.playlist('p1')).toEqual({ playlistId: 'from-desktop', entries: ['b', 'a'] });
  });

  it('appends only new playlist entries on a second run', async () => {
    const store = new MemoryRecordStore();
    const cloud = new FakeCloud();
    const tracks = [local('a', 'Record', 'A'), local('b', 'Record', 'B'), local('c', 'Record', 'C')];
    await run(library(tracks, { playlists: [{ sourceId: 'p1', name: 'Mix', folder: [], smart: false, trackIds: ['a', 'b'], unresolved: [] }] }), { store, cloud });
    cloud.lists[0]!.trackIds = ['id-A.flac']; // the person took B out on the web

    await run(library(tracks, { playlists: [{ sourceId: 'p1', name: 'Mix', folder: [], smart: false, trackIds: ['a', 'b', 'c'], unresolved: [] }] }), { store, cloud });

    expect(cloud.lists).toHaveLength(1);
    expect(cloud.lists[0]!.trackIds).toEqual(['id-A.flac', 'id-C.flac']);
  });
});

// An importer that ends a track when the test says so.
class HeldImporter extends FakeImporter {
  readonly under = new Map<string, () => void>();
  most = 0;
  override async importOne(file: File, path: string, addedAt: number, replace: Partial<TrackTags>) {
    await new Promise<void>((go) => {
      this.under.set(file.name, go);
      this.most = Math.max(this.most, this.under.size);
    });
    this.under.delete(file.name);
    return super.importOne(file, path, addedAt, replace);
  }
  async end(...names: string[]) {
    for (const name of names) this.under.get(name)!();
    await settled();
  }
}
const settled = () => new Promise((done) => setTimeout(done, 0));

describe('several tracks at a time', () => {
  it('fills the lanes across albums, and sends an album\'s details when its last track is through', async () => {
    const importer = new HeldImporter();
    const cloud = new FakeCloud();
    const lib = library([local('a1', 'First', 'A1', { rating: 8 }), local('a2', 'First', 'A2', { rating: 6, trackNumber: 2 }), local('b1', 'Second', 'B1', { rating: 4 }), local('b2', 'Second', 'B2', { trackNumber: 2 })]);
    const reports: RunProgress[] = [];
    const running = run(lib, { importer, cloud, lanes: 3, onProgress: (p) => reports.push(p) });
    await settled();
    expect([...importer.under.keys()]).toEqual(['A1.flac', 'A2.flac', 'B1.flac']);
    // The card has the first album that is not through, with every track that is under way.
    expect(reports.at(-1)!.album).toMatchObject({ title: 'First', tracks: [{ state: 'working' }, { state: 'working' }] });

    await importer.end('B1.flac', 'A1.flac');
    expect([...importer.under.keys()]).toEqual(['A2.flac', 'B2.flac']);
    expect(cloud.ratings).toEqual([]);
    expect(reports.at(-1)!.album).toMatchObject({ title: 'First', tracks: [{ state: 'done' }, { state: 'working' }] });
    await importer.end('A2.flac');
    expect(cloud.ratings.map((r) => r.rating)).toEqual([8, 6]);
    expect(reports.at(-1)!.album!.title).toBe('Second');

    await importer.end('B2.flac');
    const { end, record } = await running;
    expect(end).toBe('finished');
    expect(record.counts().imported).toBe(4);
    expect(cloud.ratings.map((r) => r.rating)).toEqual([8, 6, 4]);
  });

  it('never runs two entries of one file or one song at the same time', async () => {
    const importer = new HeldImporter();
    const twice = local('s2', 'Record', 'One', { file: { kind: 'local', path: '/Users/test/Music/Band/Other/One again.flac' } });
    const lib = library([local('s1', 'Record', 'One'), twice, local('s3', 'Record', 'Three', { file: local('s1', 'Record', 'One').file, title: 'Another name' })]);
    const running = run(lib, { importer, lanes: 3 });
    await settled();
    expect(importer.under.size).toBe(1);
    await importer.end('One.flac');
    const { record } = await running;
    expect(importer.calls).toHaveLength(1);
    expect(record.counts()).toMatchObject({ imported: 1, alreadyInRpm: 2 });
  });

  it('starts nothing after the store is full, and keeps what the tracks under way brought in', async () => {
    const importer = new HeldImporter();
    importer.full.add('Users/test/Music/Band/First/A1.flac');
    const cloud = new FakeCloud();
    const lib = library([local('a1', 'First', 'A1'), local('b1', 'Second', 'B1', { rating: 4 }), local('c1', 'Third', 'C1')],
      { playlists: [{ sourceId: 'p', name: 'List', folder: [], trackIds: ['a1', 'b1', 'c1'], unresolved: [], smart: false }] });
    const running = run(lib, { importer, cloud, lanes: 2 });
    await settled();
    await importer.end('A1.flac');
    expect([...importer.under.keys()]).toEqual(['B1.flac']);
    await importer.end('B1.flac');
    const { end, record } = await running;
    expect(end).toBe('cloudfull');
    expect(record.counts()).toMatchObject({ imported: 1, waiting: 2 });
    expect(cloud.ratings.map((r) => r.rating)).toEqual([4]);
    expect(cloud.lists[0]!.trackIds).toEqual(['id-B1.flac']);
  });

  it('counts the albums under way when it checks the room, and waits for them before it stops', async () => {
    const importer = new HeldImporter();
    importer.known.add('Users/test/Music/Band/First/A1.flac');
    const cloud = new FakeCloud();
    cloud.space = { used: 0, quota: 150, unlimited: false };
    const lib = library([local('a1', 'First', 'A1'), local('b1', 'Second', 'B1'), local('c1', 'Third', 'C1')]);
    const running = run(lib, { importer, cloud, lanes: 3 });
    await settled();
    // Each album has 100 bytes, so the second one waits for the first.
    expect([...importer.under.keys()]).toEqual(['A1.flac']);
    await importer.end('A1.flac');
    // The account held the first one already, so the second one fits, and the third does not.
    expect([...importer.under.keys()]).toEqual(['B1.flac']);
    await importer.end('B1.flac');
    const { end, record } = await running;
    expect(end).toBe('cloudfull');
    expect(record.counts()).toMatchObject({ imported: 1, alreadyInRpm: 1, waiting: 1 });
  });

  it('pauses when the tracks under way have ended', async () => {
    const importer = new HeldImporter();
    const stop = new AbortController();
    const lib = library([local('a1', 'First', 'A1'), local('b1', 'Second', 'B1'), local('c1', 'Third', 'C1')]);
    const running = run(lib, { importer, lanes: 2, signal: stop.signal });
    await settled();
    stop.abort();
    await importer.end('A1.flac', 'B1.flac');
    const { end, record } = await running;
    expect(end).toBe('paused');
    expect(record.counts()).toMatchObject({ imported: 2, waiting: 1 });
  });

  it('says it waits only when every track under way does', async () => {
    const importer = new HeldImporter();
    importer.first.set('Users/test/Music/Band/First/A1.flac', ['noanswer']);
    const reports: RunProgress[] = [];
    const lib = library([local('a1', 'First', 'A1'), local('b1', 'Second', 'B1')]);
    const running = run(lib, { importer, lanes: 2, onProgress: (p) => reports.push(p) });
    await settled();
    await importer.end('A1.flac');
    expect(reports.some((p) => p.stage === 'waiting')).toBe(false);
    await importer.end('A1.flac', 'B1.flac');
    expect((await running).record.counts().imported).toBe(2);
  });

  it('imports a large library with every lane in use', async () => {
    const importer = new FakeImporter();
    const lib = library(Array.from({ length: 400 }, (_, i) => local(`s${i}`, `Album ${i % 60}`, `Song ${i}`, { trackNumber: i, rating: 2 })));
    const { end, record, cloud } = await run(lib, { importer, lanes: 10 });
    expect(end).toBe('finished');
    expect(record.counts()).toMatchObject({ imported: 400, waiting: 0 });
    expect(new Set(importer.calls.map((c) => c.path)).size).toBe(400);
    expect(cloud.ratings).toHaveLength(400);
  });
});

// The desktop has the same cases (RPM.Core.Tests/Migration/MigrationRunTests.cs, "what the progress shows").
describe('what the progress shows', () => {
  const held = (title: string): CatalogueTrack =>
    ({ rpmId: `cloud-${title}`, artist: 'Band', album: 'Record', title, durationSeconds: 200, extension: '.flac', favorite: false, rating: 0, addedAt: 0 });

  it('shows the album in track order, with each track where it is', async () => {
    const cloud = new FakeCloud();
    cloud.tracks = [held('Three')];
    const lib = library([
      local('s3', 'Record', 'Three', { trackNumber: 3, year: 1998 }),
      local('s1', 'Record', 'One', { trackNumber: 1, year: 1998 }),
      local('s2', 'Record', 'Two', { trackNumber: 2, year: 1998 }),
    ]);
    const reports: RunProgress[] = [];

    await run(lib, { cloud, skip: ['s2'], onProgress: (p) => reports.push(p) });

    const first = reports.find((p) => p.album)!.album!;
    expect([first.title, first.artist, first.year]).toEqual(['Record', 'Band', 1998]);
    expect(first.tracks.map((t) => [t.number, t.title, t.state])).toEqual([[1, 'One', 'working'], [2, 'Two', 'waiting'], [3, 'Three', 'waiting']]);
    expect(first.tracks.map((t) => t.bytes)).toEqual([100, 100, 100]);
    // The track in the middle fails; the album goes on, and the card says which one is not in rpm.
    const last = reports.filter((p) => p.stage === 'tracks').at(-1)!.album!;
    expect(last.tracks.map((t) => t.state)).toEqual(['done', 'notimported', 'already']);
  });

  it('gives a track without an album a card of its own', async () => {
    const reports: RunProgress[] = [];

    await run(library([local('s1', '', 'One'), local('s2', '', 'Two')]), { onProgress: (p) => reports.push(p) });

    const cards = reports.flatMap((p) => (p.album ? [p.album] : []));
    expect(cards.every((c) => c.tracks.length === 1)).toBe(true);
    expect([...new Set(cards.map((c) => c.title))]).toEqual(['One', 'Two']);
  });

  it('lists the albums that land, newest first', async () => {
    const lib = library([local('a1', 'First', 'One'), local('b1', 'Second', 'Two'), local('c1', 'Gone', 'Three'), local('d1', '', 'Loose')]);
    const reports: RunProgress[] = [];

    await run(lib, { skip: ['c1'], onProgress: (p) => reports.push(p) });

    const landed = reports.at(-1)!.landed;
    // An album with nothing in rpm has not landed, and a track without an album is on no album.
    expect(landed.map((a) => a.title)).toEqual(['Second', 'First']);
    expect(landed[0]).toEqual(expect.objectContaining({ artist: 'Band', trackArtist: 'Band' }));
  });

  it('starts a continued run with the albums already in rpm', async () => {
    const lib = library([local('a1', 'First', 'One'), local('b1', 'Second', 'Two'), local('c1', 'Third', 'Three')]);
    const store = new MemoryRecordStore();
    const stop = new AbortController();
    const importer = new FakeImporter();
    await run(lib, { store, importer, signal: stop.signal, onProgress: () => { if (importer.calls.length >= 1) stop.abort(); } });
    const reports: RunProgress[] = [];

    await run(lib, { store, importer, onProgress: (p) => reports.push(p) });

    expect(reports[0]!.landed.map((a) => a.title)).toEqual(['First']);
    expect(reports.at(-1)!.landed.map((a) => a.title)).toEqual(['Third', 'Second', 'First']);
  });

  it('builds the report: what came along over the tracks in rpm, and the albums that arrived', async () => {
    const lib = library([local('a1', 'First', 'One', { rating: 8 }), local('b1', 'Second', 'Two', { rating: 6 })], { skipped: [{ what: 'Radio', reasonKey: 'Migration_SkipNotAFile' }] });
    const reports: RunProgress[] = [];
    const { record } = await run(lib, { skip: ['b1'], onProgress: (p) => reports.push(p) });

    const report = migrationReport(lib, record, 'MusicBee', reports.at(-1)!.landed);

    expect(report.counts).toEqual({ found: 2, imported: 1, alreadyInRpm: 0, notImported: 1, waiting: 0 });
    expect(report.notImported).toEqual([{ sourceId: 'b1', what: 'Band - Two', reasonKey: 'Migration_ReasonFileNotFound', detail: '/Users/test/Music/Band/Second/Two.flac' }]);
    expect([report.cameAlong.tracks, report.cameAlong.rated]).toEqual([1, 1]);
    expect(report.arrived.map((a) => a.title)).toEqual(['First']);
    expect(report.skipped).toEqual([{ what: 'Radio', reasonKey: 'Migration_SkipNotAFile' }]);
  });

  it('lists at most 48 albums', async () => {
    const reports: RunProgress[] = [];

    await run(library(Array.from({ length: 50 }, (_, i) => local(`s${i}`, `Album ${i}`, 'One'))), { onProgress: (p) => reports.push(p) });

    expect(reports.at(-1)!.landed).toHaveLength(48);
    expect(reports.at(-1)!.landed[0]!.title).toBe('Album 49');
  });
});

describe('the record of an import', () => {
  it('finds an unfinished import without changing it', async () => {
    const store = new MemoryRecordStore();
    const lib = library([local('s1', 'Record', 'One'), local('s2', 'Record', 'Two')]);
    expect(await MigrationRecord.unfinished(store, 'user-1', lib)).toBeNull();

    const record = await MigrationRecord.open(store, 'user-1', lib);
    record.addFound(['s1', 's2']);
    record.note('s1', 'imported', 'id-1');
    await record.flush();

    expect(await MigrationRecord.unfinished(store, 'user-1', lib)).toEqual({ found: 2, imported: 1, alreadyInRpm: 0, notImported: 0, waiting: 1 });
    expect(await MigrationRecord.unfinished(store, 'user-2', lib)).toBeNull();

    record.finish();
    await record.flush();
    expect(await MigrationRecord.unfinished(store, 'user-1', lib)).toBeNull();
  });

  it('counts a stored import for the card that offers to continue it, without opening it', async () => {
    const store = new MemoryRecordStore();
    const lib = library([local('s1', 'Record', 'One'), local('s2', 'Record', 'Two'), local('s3', 'Record', 'Three')]);
    const record = await MigrationRecord.open(store, 'user-1', lib);
    record.addFound(['s1', 's2', 's3']);
    record.note('s1', 'imported', 'id-1');
    record.note('s2', 'already', 'id-2');
    await record.flush();

    const [stored] = await store.list('user-1:');
    expect(MigrationRecord.countsOf(stored!)).toEqual({ found: 3, imported: 1, alreadyInRpm: 1, notImported: 0, waiting: 1 });
  });

  it('starts over by checking every track again, and keeps the playlists it made', async () => {
    const store = new MemoryRecordStore();
    const lib = library([local('s1', 'Record', 'One'), local('s2', 'Record', 'Two')]);
    const record = await MigrationRecord.open(store, 'user-1', lib);
    record.addFound(['s1', 's2']);
    record.note('s1', 'imported', 'id-1');
    record.note('s2', 'notimported', null, 'Migration_ReasonFileNotFound');
    record.notePlaylist('p1', 'pl-9', ['s1']);

    record.startOver();

    expect(record.due(Date.now()).map((r) => r.sourceId)).toEqual(['s1', 's2']);
    expect(record.counts()).toEqual({ found: 2, imported: 0, alreadyInRpm: 0, notImported: 0, waiting: 2 });
    expect(record.playlist('p1')).toEqual({ playlistId: 'pl-9', entries: ['s1'] });
  });
});

describe('forgetting an import', () => {
  it('removes its record, so it is no longer offered and a new import starts fresh', async () => {
    const store = new MemoryRecordStore();
    const lib = library([local('s1', 'Record', 'One')]);
    const record = await MigrationRecord.open(store, 'user-1', lib);
    record.addFound(['s1']);
    record.note('s1', 'imported', 'id-1');
    await record.flush();

    await store.remove(record.key);

    expect(await MigrationRecord.unfinished(store, 'user-1', lib)).toBeNull();
    expect((await MigrationRecord.open(store, 'user-1', lib)).counts().found).toBe(0);
  });
});

describe('other imports', () => {
  it('names the other libraries that brought tracks in, for the summary', async () => {
    const store = new MemoryRecordStore();
    const musicbee = library([local('s1', 'Record', 'One')]);
    const itunes = library([local('s1', 'Record', 'One')], { kind: 'itunes', libraryId: 'it-1', name: 'iTunes' });
    expect(await MigrationRecord.others(store, 'user-1', musicbee)).toEqual([]);

    const record = await MigrationRecord.open(store, 'user-1', itunes);
    record.addFound(['s1']);
    await record.flush();
    expect(await MigrationRecord.others(store, 'user-1', musicbee)).toEqual([]);

    record.note('s1', 'imported', 'id-1');
    await record.flush();
    expect(await MigrationRecord.others(store, 'user-1', musicbee)).toEqual(['iTunes']);
    expect(await MigrationRecord.others(store, 'user-1', itunes)).toEqual([]);
    expect(await MigrationRecord.others(store, 'user-2', musicbee)).toEqual([]);
  });
});

describe('the rules shared with the desktop', () => {
  it('merges details as the desktop does', () => {
    const source = local('s', 'R', 'T', { rating: 9, favorite: true, added: Y2015, lastPlayed: Y2021 });
    expect(mergeDetails({ rating: 4, favorite: false, favoritedAt: 0, added: seconds(Y2021), lastPlayed: 0 }, source)).toEqual({
      rating: 4, favorite: true, favoritedAt: seconds(Y2015), added: seconds(Y2015), lastPlayed: seconds(Y2021),
    });
  });

  it('estimates what the account has within two seconds, and groups albums', () => {
    const lib = library([local('a', 'R', 'One', { durationSeconds: 200, sizeBytes: 10 }), local('b', 'R', 'Two', { durationSeconds: 300, sizeBytes: 20 })]);
    expect(estimate(lib, [{ artist: 'band', album: 'r', title: 'ONE', durationSeconds: 201.9 }])).toEqual({ aboutAlreadyInRpm: 1, aboutBytesNeeded: 20, totalBytes: 30 });
    expect(albumBatches([local('1', 'B', 'x'), local('2', 'A', 'x'), local('3', 'B', 'y')]).map((b) => b.map((t) => t.sourceId))).toEqual([['1', '3'], ['2']]);
  });
});
