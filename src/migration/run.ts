// The web app's import run: the tracks of another app's library, matched against what the account holds and
// uploaded through the normal importer, album by album and as many tracks at a time as there are lanes; the
// details of an album when its last track is through; then the playlists. It is
// RPM.Core/Migration/MigrationRun.cs of the desktop app, without the cloud-only staging (the web app always
// imports to the cloud, and a track keeps its lane from its download to the end of its upload).

import type { PickedFile, TrackTags } from '../import/queue';
import type { UploadLanes } from '../import/upload-lanes';
import { QuotaFull } from '../import/upload-line';
import { albumBatches, albumKey, LENGTH_TOLERANCE, lossless, loose, mergeDetails, songKey } from './merge';
import { deviceId, tagRule, type SourceLibrary, type SourceTrack } from './model';
import type { MigrationRecord, PlaylistOutcome, TrackState } from './record';
import { type MediaServer, ServerBlocked, SignInExpired } from './server';

// A track the account holds, as the matching reads it. Times are unix seconds.
export interface CatalogueTrack {
  rpmId: string;
  artist: string;
  album: string;
  title: string;
  durationSeconds: number;
  extension: string;
  favorite: boolean;
  rating: number;
  addedAt: number;
}

export interface MigrationCloud {
  // Null when the quota could not be read (no connection, or the service failed). Null is not "full".
  quota(): Promise<{ used: number; quota: number; unlimited: boolean } | null>;
  catalogue(): readonly CatalogueTrack[];
  mark(rpmId: string, favoritedAt: number): Promise<void>;
  putRatings(rows: { rpmId: string; rating: number }[]): Promise<void>;
  putPlays(device: string, rows: { rpmId: string; plays: number; lastPlayedAt: number }[]): Promise<void>;
  putAdded(rows: { rpmId: string; addedAt: number }[]): Promise<void>;
  playlists(): Promise<{ playlistId: string; name: string; folder: string[]; trackIds: string[] }[]>;
  createPlaylist(name: string, trackIds: string[], folder: string[]): Promise<string>;
  // Adds to a playlist this import made. When the list is still exactly `made`, it becomes `whole`, in the other
  // app's order; when the person changed it, `fresh` goes on the end. Returns whether it became `whole`.
  fillIn(id: string, made: string[], whole: string[], fresh: string[]): Promise<boolean>;
}

// What one file into the account gives: its id and whether the account held the audio already; a failure,
// final when the same file would fail again; or no answer at all from the service.
export type ImportOutcome = { rpmId: string; known: boolean } | { failed: string; final: boolean } | { noAnswer: true };

// One file into the account. `replace` holds the tags that replace the ones read from the file ({} keeps
// the file's). A full store throws QuotaFull.
export interface TrackImporter {
  importOne(file: File, path: string, addedAt: number, replace: Partial<TrackTags>): Promise<ImportOutcome>;
}

// The tags of the other app that replace the file's, by the library's tag rule: every tag the other app
// gives when its tags win, none when the file's tags win. A tag the other app leaves blank is not sent, so
// the file's value stays.
export function replacedTags(library: SourceLibrary, track: SourceTrack): Partial<TrackTags> {
  if (tagRule(library.kind) === 'file') return {};
  const tags: Partial<TrackTags> = {};
  if (track.title.trim()) tags.Title = track.title;
  if (track.artist.trim()) tags.Artist = track.artist;
  if (track.album.trim()) tags.Album = track.album;
  if (track.albumArtist.trim()) tags.AlbumArtist = track.albumArtist;
  if (track.trackNumber > 0) tags.TrackNumber = track.trackNumber;
  if (track.discNumber > 0) tags.DiscNumber = track.discNumber;
  if (track.year > 0) tags.Year = track.year;
  if (track.genre.trim()) tags.Genre = track.genre;
  return tags;
}

// 'failed' is never returned by the run: the window sets it when the run throws an error nothing expected.
export type RunEnd = 'finished' | 'paused' | 'signin' | 'cloudfull' | 'failed';
// 'waiting': the media server or the cloud gives no answer, and the run tries again by itself.
export type Stage = 'tracks' | 'playlists' | 'finishing' | 'waiting';

// Where one track of the album on the card is. Several can be 'working' at the same time. 'notimported' is for this time: a track that can be tried
// again is tried later in the run.
export type AlbumTrackState = 'waiting' | 'working' | 'done' | 'already' | 'notimported';

// One track on the album card. number is 0 when the source gives none; bytes is the size the source gives.
export interface AlbumTrackNow {
  number: number;
  title: string;
  bytes: number;
  state: AlbumTrackState;
}

// The album being imported, the first of them when several are, with its tracks in track order. A track with no album has a card of its own, with
// the track's title as the title. year is 0 when no track has one.
export interface AlbumNow {
  title: string;
  artist: string;
  year: number;
  tracks: AlbumTrackNow[];
}

// An album with a track in rpm from this import. artist is the album artist (the artist when there is none);
// trackArtist is the artist of the track that landed. A cover can be stored under either.
export interface LandedAlbum {
  key: string;
  title: string;
  artist: string;
  trackArtist: string;
}

// The most albums the progress lists.
export const LANDED_SHOWN = 48;

// album is null before the first album and while the playlists are added. landed is the albums with a track in
// rpm from this import, newest first, at most LANDED_SHOWN; a run that continues starts with the albums an
// earlier run brought in. Both are new objects when they change, never changed in place.
export interface RunProgress {
  stage: Stage;
  counts: ReturnType<MigrationRecord['counts']>;
  bytesDone: number;
  bytesTotal: number;
  album: AlbumNow | null;
  landed: LandedAlbum[];
  timeLeft: number | null; // seconds
}

export interface RunOptions {
  library: SourceLibrary;
  record: MigrationRecord;
  importer: TrackImporter;
  cloud: MigrationCloud;
  server: MediaServer | null;
  lanes: UploadLanes;
  picked: ReadonlyMap<string, PickedFile>;
  label: string; // shown in brackets on a renamed playlist
  progress: (progress: RunProgress) => void;
  signal: AbortSignal;
  // The clock and the wait, replaced in tests so a backoff of minutes takes no time.
  now?: () => number;
  delay?: (ms: number, signal: AbortSignal) => Promise<void>;
}

class Stop {
  constructor(readonly end: RunEnd) {}
}

// An album under way in one pass over the library, and the details its tracks gather until the last one is through.
interface AlbumRun {
  tracks: SourceTrack[]; // the whole album, in track order
  waiting: SourceTrack[]; // the tracks of this pass that have no lane yet
  working: number; // how many have one
  bytes: number; // the size of this pass's tracks
  sent: number; // the size of the ones that were uploaded
  ratings: { rpmId: string; rating: number }[];
  plays: { rpmId: string; plays: number; lastPlayedAt: number }[];
  added: { rpmId: string; addedAt: number }[];
}

const BATCH = 200;
// What a track counts for in the lanes when its source gives no size.
const UNKNOWN_SIZE = 40e6;
const seconds = (at: Date | null) => (at ? Math.floor(at.getTime() / 1000) : 0);
// How long to wait for a server or the cloud that gives no answer: 5 seconds, doubling to at most a minute.
const connectionWait = (waits: number) => Math.min(60_000, 5_000 * 2 ** Math.min(waits, 4));
// The file a track is: the same file listed under two ids is uploaded once.
const fileKey = (track: SourceTrack) => (track.file.kind === 'local' ? `local:${track.file.path}` : `remote:${track.file.key}`);
const extensionOf = (track: SourceTrack) =>
  track.file.kind === 'remote' ? track.file.extension : (/\.[^./\\]+$/.exec(track.file.path)?.[0] ?? '').toLowerCase();

export async function runMigration(options: RunOptions): Promise<RunEnd> {
  const { library, record, cloud, signal } = options;
  const now = options.now ?? Date.now;
  const delay = options.delay ?? wait;
  const nowSeconds = () => Math.floor(now() / 1000);
  // A date the server takes: after 1970 and not after now. A source date outside that is not a real one.
  const sane = (at: number) => (at > 0 && at <= nowSeconds() ? at : 0);
  const bySource = new Map(library.tracks.map((t) => [t.sourceId, t]));
  // The account's songs, and the ones this run puts there, so a song listed twice is uploaded once.
  const catalogue = new Map<string, CatalogueTrack[]>();
  const byTitle = new Map<string, CatalogueTrack[]>();
  const learn = (track: CatalogueTrack) => {
    const key = songKey(track.artist, track.album, track.title);
    catalogue.set(key, [...(catalogue.get(key) ?? []), track]);
    const title = loose(track.title);
    if (title) byTitle.set(title, [...(byTitle.get(title) ?? []), track]);
  };
  // The song the account holds already, or undefined.
  const sameSong = (track: SourceTrack): CatalogueTrack | undefined =>
    catalogue.get(songKey(track.artist, track.album, track.title))?.find((c) => isSong(track, c)) ?? byTitle.get(loose(track.title))?.find((c) => isSong(track, c));
  for (const track of cloud.catalogue()) learn(track);
  const byFile = new Map<string, string>();

  record.addFound(library.tracks.map((t) => t.sourceId));
  record.reopenFailed();

  // A second run sends the source's current play totals for the tracks an earlier run brought in. They
  // replace the old ones on the source's device, so nothing is counted twice.
  const known = record.trackIds();
  const refreshed = library.tracks
    .filter((t) => known.has(t.sourceId) && (t.plays > 0 || t.lastPlayed))
    .map((t) => ({ rpmId: known.get(t.sourceId)!, plays: t.plays, lastPlayedAt: seconds(t.lastPlayed) }));
  for (let i = 0; i < refreshed.length; i += BATCH) await best(() => cloud.putPlays(deviceId(library), refreshed.slice(i, i + BATCH)));

  const total = library.tracks.reduce((sum, t) => sum + t.sizeBytes, 0);
  const albums: { at: number; bytes: number }[] = [];
  let uploaded = 0;
  // The bytes of the tracks that are through, kept as tracks finish rather than summed from every row.
  let done = library.tracks.reduce((sum, t) => sum + (record.through(t.sourceId) ? t.sizeBytes : 0), 0);
  const through = (track: SourceTrack, wasThrough: boolean) => {
    if (!wasThrough && record.through(track.sourceId)) done += track.sizeBytes;
  };

  // What is under way: the albums with a track that is not through, and the tracks in a lane, each in the order
  // they started. offline holds the tracks that wait for a server or the cloud to answer.
  const open: AlbumRun[] = [];
  const working = new Map<string, SourceTrack>();
  const offline = new Set<string>();
  // The first thing that stopped the run. No track starts after it, and the ones in a lane end first.
  let stopped: { by: unknown } | null = null;
  // Those that wait for a track or an album to end.
  let waiters: (() => void)[] = [];
  const nextEnd = () => new Promise<void>((go) => waiters.push(go));
  const ended = () => {
    const now = waiters;
    waiters = [];
    for (const go of now) go();
  };
  // The albums are closed one after another, so an older state of the record is never written over a newer one.
  let closing: Promise<void> = Promise.resolve();

  // The album card. The states are read from the record, which is in memory, each time a report asks. An album
  // that is through stays on the card until the next one starts.
  let card: SourceTrack[] | null = null;
  const cardNow = (): AlbumNow | null => {
    const album = open[0];
    // Tracks with no album are batched by artist; each of them has a card of its own.
    if (album?.tracks[0]!.album.trim()) card = album.tracks;
    else if (album) {
      const track = album.tracks.find((t) => working.has(t.sourceId));
      if (track) card = [track];
    }
    if (!card) return null;
    const first = card[0]!;
    return {
      title: (first.album.trim() ? first.album : first.title).trim(),
      artist: artistOf(first),
      year: card.find((t) => t.year > 0)?.year ?? 0,
      tracks: card.map((t) => ({
        number: t.trackNumber,
        title: t.title,
        bytes: t.sizeBytes,
        state: working.has(t.sourceId) ? 'working' : cardState(record.stateOf(t.sourceId)),
      })),
    };
  };

  // The albums that landed: the key of every one, and the newest of them, oldest first. It starts with the
  // albums an earlier run of this import brought in, in the order of the library.
  const landedKeys = new Set<string>();
  const landedNewest: LandedAlbum[] = [];
  let landed: LandedAlbum[] = [];
  const land = (track: SourceTrack) => {
    const key = track.album.trim() ? albumKey(track) : null;
    if (key === null || landedKeys.has(key)) return;
    landedKeys.add(key);
    landedNewest.push({ key, title: track.album.trim(), artist: artistOf(track), trackArtist: track.artist.trim() });
    if (landedNewest.length > LANDED_SHOWN) landedNewest.shift();
    landed = [...landedNewest].reverse();
  };
  for (const album of albumBatches(library.tracks)) {
    const track = album.find((t) => known.has(t.sourceId));
    if (track) land(track);
  }

  const report = (stage: Stage) => {
    let timeLeft: number | null = null;
    if (albums.length >= 3) {
      const recent = albums.slice(-10);
      const span = (recent[recent.length - 1]!.at - recent[0]!.at) / 1000;
      const bytes = recent.slice(1).reduce((sum, a) => sum + a.bytes, 0);
      if (span > 0 && bytes > 0 && total > done) timeLeft = (total - done) / (bytes / span);
    }
    options.progress({ stage, counts: record.counts(), bytesDone: done, bytesTotal: total, album: cardNow(), landed, timeLeft });
  };

  // The run waits when every track under way does.
  const reportTracks = () => report(offline.size > 0 && offline.size === working.size ? 'waiting' : 'tracks');

  try {
    // An unreadable quota is not a full one: wait and read it again.
    let space = await cloud.quota();
    for (let waits = 0; space === null; waits++) {
      report('waiting');
      await delay(connectionWait(waits), signal);
      space = await cloud.quota();
    }

    for (;;) {
      const due = new Set(record.due(now()).map((r) => r.sourceId));
      if (due.size === 0) {
        const next = record.nextTry();
        if (next === null) break;
        await delay(Math.max(0, next - now()), signal);
        continue;
      }

      for (const album of albumBatches(library.tracks)) {
        const work = album.filter((t) => due.has(t.sourceId));
        if (work.length > 0) await startAlbum(album, work, space);
      }
      await allEnded();
      if (stopped) break;
    }
  } catch (error) {
    stopped ??= { by: error };
    await allEnded();
  }

  if (stopped) {
    const { by } = stopped as { by: unknown };
    await record.flush();
    if (by instanceof Stop) {
      if (by.end === 'cloudfull') await playlistStep();
      return by.end;
    }
    if (signal.aborted) return 'paused';
    throw by;
  }

  await playlistStep();
  report('finishing');
  record.finish();
  await record.flush();
  return 'finished';

  async function allEnded() {
    while (open.length > 0) await nextEnd();
  }

  // Starts the tracks of one album that are due (work), in the order of the album card, each when it has a lane.
  // Returns when the last one has started, or when something stopped the run.
  async function startAlbum(tracks: SourceTrack[], work: SourceTrack[], space: { used: number; quota: number; unlimited: boolean }) {
    const bytes = work.reduce((sum, t) => sum + t.sizeBytes, 0);
    // An album is imported whole or not at all. The albums under way may need less than their size, because the
    // account can hold songs of them, so an album that does not fit beside them waits until they are through.
    while (!stopped && !space.unlimited && space.used + uploaded + open.reduce((sum, a) => sum + a.bytes, 0) + bytes > space.quota) {
      if (open.length === 0) throw new Stop('cloudfull');
      await nextEnd();
    }
    if (stopped) return;

    const album: AlbumRun = { tracks: inTrackOrder(tracks), waiting: inTrackOrder(work), working: 0, bytes, sent: 0, ratings: [], plays: [], added: [] };
    open.push(album);
    for (let track = album.waiting[0]; track && !stopped; track = album.waiting[0]) {
      const next = track;
      // The second entry of a file or a song is matched with what the first one left, so the two never go at the
      // same time. Only this loop starts tracks, so nothing new can clash while it waits for the lane.
      if ([...working.values()].some((other) => fileKey(other) === fileKey(next) || isSong(next, other))) {
        await nextEnd();
        continue;
      }
      const leave = await options.lanes.enter(next.sizeBytes || UNKNOWN_SIZE);
      if (stopped || signal.aborted) {
        stopped ??= { by: new Stop('paused') };
        leave();
        break;
      }
      album.waiting.shift();
      album.working++;
      working.set(next.sourceId, next);
      void inLane(album, next, leave);
    }
    // The last track of the album closes it.
    if (album.waiting.length === 0) return;
    // The run stopped: the tracks that did not start leave the album, so it ends with the ones that did.
    album.waiting = [];
    if (album.working === 0) close(album);
  }

  async function inLane(album: AlbumRun, track: SourceTrack, leave: () => void) {
    try {
      await untilAnswered(album, track);
    } catch (error) {
      stopped ??= { by: error };
    }
    working.delete(track.sourceId);
    album.working--;
    leave();
    reportTracks();
    if (album.working === 0 && album.waiting.length === 0) close(album);
    ended();
  }

  // A server or a cloud that gives no answer is waited for, and the same track tried again. It costs the track no
  // attempt: the network being down says nothing about the file.
  async function untilAnswered(album: AlbumRun, track: SourceTrack) {
    for (let waits = 0; !stopped; waits++) {
      if (signal.aborted) throw new Stop('paused');
      reportTracks();
      const wasThrough = record.through(track.sourceId);
      const step = await trackRun(track, album.ratings, album.plays, album.added);
      through(track, wasThrough);
      const state = record.stateOf(track.sourceId);
      if (state === 'imported' || state === 'already') land(track);
      if (step !== 'again') {
        album.sent += step;
        return;
      }
      offline.add(track.sourceId);
      reportTracks();
      try {
        await delay(connectionWait(waits), signal);
      } finally {
        offline.delete(track.sourceId);
      }
    }
  }

  // The end of an album: the ratings, plays and dates of its tracks in batches, and the record. An album that
  // stopped part-way sends the details of the tracks that are in.
  function close(album: AlbumRun) {
    closing = closing.then(async () => {
      const { ratings, plays, added } = album;
      try {
        for (let i = 0; i < ratings.length; i += BATCH) await best(() => cloud.putRatings(ratings.slice(i, i + BATCH)));
        for (let i = 0; i < plays.length; i += BATCH) await best(() => cloud.putPlays(deviceId(library), plays.slice(i, i + BATCH)));
        for (let i = 0; i < added.length; i += BATCH) await best(() => cloud.putAdded(added.slice(i, i + BATCH)));
        await record.flush();
      } catch (error) {
        stopped ??= { by: error };
      }
      uploaded += album.sent;
      albums.push({ at: now(), bytes: album.bytes });
      open.splice(open.indexOf(album), 1);
      reportTracks();
      ended();
    });
  }

  async function trackRun(
    track: SourceTrack,
    ratings: { rpmId: string; rating: number }[],
    plays: { rpmId: string; plays: number; lastPlayedAt: number }[],
    added: { rpmId: string; addedAt: number }[],
  ): Promise<number | 'again'> {
    // A file this run put in the account already, listed again under another id: the same track.
    const sameFile = byFile.get(fileKey(track));
    if (sameFile) {
      details(sameFile, { rating: 0, favorite: false, favoritedAt: 0, added: 0, lastPlayed: 0 }, track, ratings, plays, []);
      record.note(track.sourceId, 'already', sameFile);
      return 0;
    }

    // A song the account holds already, by its tags and length: merged, not uploaded.
    const same = sameSong(track);
    if (same) {
      const lower = lossless(extensionOf(track)) && !lossless(same.extension);
      details(same.rpmId, { rating: same.rating, favorite: same.favorite, favoritedAt: 0, added: same.addedAt, lastPlayed: 0 }, track, ratings, plays, added);
      record.note(track.sourceId, 'already', same.rpmId, lower ? 'Migration_ReasonLowerQualityInRpm' : null, lower && track.file.kind === 'local' ? track.file.path : null);
      return 0;
    }

    let file: File;
    let path: string;
    if (track.file.kind === 'local') {
      const pick = options.picked.get(track.sourceId);
      if (!pick) {
        record.note(track.sourceId, 'notimported', null, 'Migration_ReasonFileNotFound', track.file.path);
        return 0;
      }
      file = pick.file;
      path = pick.path;
    } else {
      if (!options.server) throw new Error('A media server track needs the server.');
      try {
        const blob = await options.server.open(track.file, signal);
        const name = `${track.title || track.sourceId}${track.file.extension}`.replace(/[/\\]/g, '_');
        file = new File([blob], name, { type: blob.type });
        path = `${track.albumArtist || track.artist}/${track.album}/${name}`;
      } catch (error) {
        if (error instanceof SignInExpired) throw new Stop('signin');
        if (signal.aborted) throw new Stop('paused');
        if (error instanceof ServerBlocked) return 'again';
        record.noteFailure(track.sourceId, 'Migration_ReasonReadFailed', now());
        return 0;
      }
    }

    let result: ImportOutcome;
    try {
      result = await options.importer.importOne(file, path, sane(seconds(track.added)) || nowSeconds(), replacedTags(library, track));
    } catch (error) {
      if (error instanceof QuotaFull) throw new Stop('cloudfull');
      throw error;
    }
    if ('noAnswer' in result) return 'again';
    if ('failed' in result) {
      if (result.final) record.note(track.sourceId, 'notimported', null, result.failed, null);
      else record.noteFailure(track.sourceId, result.failed, now());
      return 0;
    }

    byFile.set(fileKey(track), result.rpmId);
    learn({
      rpmId: result.rpmId, artist: track.artist, album: track.album, title: track.title, durationSeconds: track.durationSeconds,
      extension: extensionOf(track), favorite: false, rating: 0, addedAt: 0,
    });
    const account = { rating: 0, favorite: false, favoritedAt: 0, added: result.known ? 0 : sane(seconds(track.added)), lastPlayed: 0 };
    details(result.rpmId, account, track, ratings, plays, result.known ? added : []);
    record.note(track.sourceId, result.known ? 'already' : 'imported', result.rpmId);
    return result.known ? 0 : track.sizeBytes;
  }

  function details(
    rpmId: string,
    account: { rating: number; favorite: boolean; favoritedAt: number; added: number; lastPlayed: number },
    track: SourceTrack,
    ratings: { rpmId: string; rating: number }[],
    plays: { rpmId: string; plays: number; lastPlayedAt: number }[],
    added: { rpmId: string; addedAt: number }[],
  ) {
    const merged = mergeDetails(account, track);
    if (account.rating === 0 && merged.rating > 0) ratings.push({ rpmId, rating: merged.rating });
    if (merged.favorite && !account.favorite) void best(() => cloud.mark(rpmId, sane(merged.favoritedAt) || nowSeconds()));
    if (track.plays > 0 || track.lastPlayed) plays.push({ rpmId, plays: track.plays, lastPlayedAt: sane(seconds(track.lastPlayed)) });
    // One date the server refuses would make it refuse the whole batch.
    const addedAt = sane(merged.added);
    if (addedAt > 0 && (account.added === 0 || addedAt < account.added)) added.push({ rpmId, addedAt });
  }

  // The source's playlists with the tracks that are in the account. The first time a playlist is created
  // (a name taken by one the person made gets the source's name in brackets). After that the new entries are
  // put in their places while the playlist is still exactly what the import made (a run that stopped at
  // "cloud full" and was continued), and added to the end once the person has changed it. Nothing the person
  // did is undone.
  async function playlistStep() {
    card = null;
    report('playlists');
    const trackIds = record.trackIds();
    const existing = await cloud.playlists();
    const outcomes: PlaylistOutcome[] = [];
    for (const playlist of library.playlists) {
      const resolved = playlist.trackIds.filter((id) => trackIds.has(id));
      const unmatched = playlist.unresolved.length + playlist.trackIds.length - resolved.length;
      const before = record.playlist(playlist.sourceId);
      if (before) {
        const node = existing.find((p) => p.playlistId === before.playlistId);
        if (!node) {
          outcomes.push({ name: playlist.name, entries: 0, unmatched, wasSmart: playlist.smart, renamed: false });
          continue;
        }
        const left = new Map<string, number>();
        for (const id of before.entries) left.set(id, (left.get(id) ?? 0) + 1);
        const fresh = resolved.filter((id) => {
          const n = left.get(id) ?? 0;
          if (n > 0) left.set(id, n - 1);
          return n === 0;
        });
        let whole = false;
        if (fresh.length > 0) {
          const made = before.entries.filter((id) => trackIds.has(id)).map((id) => trackIds.get(id)!);
          whole = await cloud.fillIn(node.playlistId, made, resolved.map((id) => trackIds.get(id)!), fresh.map((id) => trackIds.get(id)!));
        }
        const entries = whole ? resolved : [...before.entries, ...fresh];
        record.notePlaylist(playlist.sourceId, node.playlistId, entries);
        outcomes.push({ name: node.name, entries: entries.length, unmatched, wasSmart: playlist.smart, renamed: false });
        continue;
      }
      let name = playlist.name.trim() || options.label;
      // Another device may have imported this playlist already (its record is its own): a playlist in the same
      // folder, under this name or with the source's name in brackets, holding exactly these tracks in this
      // order, is that one. It is linked instead of made a second time.
      const ids = resolved.map((s) => trackIds.get(s)!);
      const twin = ids.length === 0 ? undefined : existing.find((p) =>
        p.folder.join('/') === playlist.folder.join('/')
        && [name.toLowerCase(), `${name} (${options.label})`.toLowerCase()].includes(p.name.toLowerCase())
        && p.trackIds.length === ids.length && p.trackIds.every((t, i) => t === ids[i]));
      if (twin) {
        record.notePlaylist(playlist.sourceId, twin.playlistId, resolved);
        outcomes.push({ name: twin.name, entries: resolved.length, unmatched, wasSmart: playlist.smart, renamed: false });
        continue;
      }
      const taken = existing.some((p) => p.name.toLowerCase() === name.toLowerCase() && p.folder.join('/') === playlist.folder.join('/'));
      if (taken) name = `${name} (${options.label})`;
      const id = await cloud.createPlaylist(name, resolved.map((s) => trackIds.get(s)!), playlist.folder);
      record.notePlaylist(playlist.sourceId, id, resolved);
      outcomes.push({ name, entries: resolved.length, unmatched, wasSmart: playlist.smart, renamed: taken });
    }
    record.playlistOutcomes = outcomes;
    await record.flush();
  }
}

// Whether two entries are one song. First the same artist, album and title. Then, for a song whose tags rpm
// corrected after its own import, the same title in its loose form with the artist or the album still the same. A
// title alone is not enough: "Intro" is on many records.
function isSong(track: SourceTrack, other: Pick<CatalogueTrack, 'artist' | 'album' | 'title' | 'durationSeconds'>): boolean {
  if (Math.abs(other.durationSeconds - track.durationSeconds) > LENGTH_TOLERANCE) return false;
  if (songKey(other.artist, other.album, other.title) === songKey(track.artist, track.album, track.title)) return true;
  if (loose(other.title) !== loose(track.title)) return false;
  const artist = loose(track.artist);
  const album = loose(track.album);
  return (artist !== '' && loose(other.artist) === artist) || (album !== '' && loose(other.album) === album);
}

const artistOf = (track: SourceTrack) => (track.albumArtist.trim() ? track.albumArtist : track.artist).trim();

// By disc, then by track number. Tracks with the same numbers keep the source's order.
const inTrackOrder = (album: readonly SourceTrack[]) => [...album].sort((a, b) => a.discNumber - b.discNumber || a.trackNumber - b.trackNumber);

function cardState(state: TrackState | null): AlbumTrackState {
  switch (state) {
    case 'imported': return 'done';
    case 'already': return 'already';
    case 'notimported': return 'notimported';
    default: return 'waiting';
  }
}

// A detail that does not reach the cloud is sent again by the next run; it never stops the import.
async function best(send: () => Promise<void>) {
  try {
    await send();
  } catch {
    // Best effort.
  }
}

function wait(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((done, fail) => {
    const timer = setTimeout(done, ms);
    signal.addEventListener('abort', () => {
      clearTimeout(timer);
      fail(new DOMException('Paused', 'AbortError'));
    }, { once: true });
  });
}
