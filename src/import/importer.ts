// The upload sequence for one track, and the run over a queue. It follows CloudSyncService.Upload and
// RpmCloudClient.UploadAsync on the desktop. A track counts as imported when the service has confirmed it, and
// not before. Nothing is encoded here: the service makes the 128 kbit/s copy and measures the loudness.

import { withoutRpmIds } from '../api/entry-ids';
import { ApiError, type Api } from '../api/http';
import { readQuota } from '../api/wire';
import { coverKeyForTrack, discKeyForTrack } from '../library/art-key';
import { releaseOf, sameReleaseCopy, type StoredCopy } from '../library/grouping';
import type { Catalogue, Imported } from './explicit-fill';
import { askFor, askStore, byRecord, findRelease, flagsBySong, flagsFor, wants } from './explicit-fill';
import type { ImportMedia } from './media';
import { listedTitle, relativePath } from './naming';
import type { ImportQueue, ImportRow, PictureOrigin } from './queue';
import { QuotaFull, type UploadLine } from './upload-line';

const MAX_COVER_BYTES = 12 * 1024 * 1024;
const TRIES = 3;
// How often a track of a run waits for a service that gives no answer before it fails: about seven minutes in all.
const NO_ANSWER_WAITS = 10;
// Reports per request to the fingerprint database, as the desktop sends them: small enough to answer inside the
// store's time limit, which looks every report up against the whole database.
const REPORT_BATCH = 8;
// How long a part batch waits for more reports before it is sent anyway.
const REPORT_WAIT_MS = 5000;
// About a minute of fingerprint. The store files nothing shorter (FingerprintsController.MinFrames): a short
// fingerprint would match too much of other tracks.
const MIN_REPORT_FRAMES = 420;

// One report as the store reads it (POST fingerprints): the song it claims, and the audio's fingerprint.
interface FingerprintReport {
  title: string;
  artist: string;
  album: string | null;
  year: number;
  durationSeconds: number;
  rawFingerprint: number[];
}

interface InitAnswer {
  status: 'upload' | 'challenge';
  sidecarUrl: string;
  blobUrl?: string;
  checksumSha256?: string;
  challengeId?: string;
  nonce?: string;
  ranges?: { offset: number; length: number }[];
}

// A failure that the same bytes would meet again, as CloudFailure.Classify decides from ffmpeg's words.
// Anything not recognised is not permanent: wrongly giving up loses a track, wrongly retrying costs a try.
export function classify(said: string): { key: string; permanent: boolean } {
  if (/Rematrix is needed|not enough information to do it|Invalid channel layout|channel layout is not supported/i.test(said)) {
    return { key: 'Cloud_FailChannels', permanent: true };
  }
  if (/Invalid data found|Error while decoding|could not find codec parameters|Decoder not found|Unknown decoder/i.test(said)) {
    return { key: 'Cloud_FailUnreadable', permanent: true };
  }
  if (/Could not find tag for codec|Could not write header|Output file does not contain/i.test(said)) {
    return { key: 'Cloud_FailTranscode', permanent: true };
  }
  return { key: 'Cloud_FailUnknown', permanent: false };
}

export type RowOutcome = { rpmId: string } | { failed: string; final: boolean; noAnswer: boolean };

function hex(bytes: ArrayBuffer): string {
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// SHA-256 over the nonce and then the bytes of the range. Only someone who holds the file can answer,
// which is what stops the shared store from handing out music for knowing a hash.
export async function answerChallenge(bytes: Uint8Array, nonce: Uint8Array, ranges: readonly { offset: number; length: number }[]): Promise<string[]> {
  const answers: string[] = [];
  for (const { offset, length } of ranges) {
    if (offset < 0 || length <= 0 || offset + length > bytes.length) throw new Error('The range is outside the file.');
    const joined = new Uint8Array(nonce.length + length);
    joined.set(nonce);
    joined.set(bytes.subarray(offset, offset + length), nonce.length);
    answers.push(hex(await crypto.subtle.digest('SHA-256', joined)));
  }
  return answers;
}

export const base64 = (bytes: Uint8Array): string => {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
};

// The private half of a track: its tags, its art and its id. The names are TagSidecar's, because a
// desktop reads this to rebuild the file. A field with no value is left out, as the desktop does, and so is an rpm
// id in a MusicBrainz field.
export function buildSidecar(row: ImportRow, rpmId: string, path: string, art: { bytes: Uint8Array; mime: string } | null) {
  const sidecar: Record<string, unknown> = { Version: 5, RelativePath: path, Extension: row.extension };
  for (const [field, value] of Object.entries(withoutRpmIds(row.tags))) {
    if (value !== null && value !== undefined && value !== '' && value !== 0) sidecar[field] = value;
  }
  sidecar.RpmId = rpmId;
  if (art) {
    sidecar.Art = base64(art.bytes);
    sidecar.ArtMime = art.mime;
  }
  return sidecar;
}

// The catalogue fields of a track. complete writes these to the account's row.
export function catalogueTags(row: ImportRow) {
  const tags = row.tags;
  return {
    durationSeconds: tags.DurationSeconds ?? 0,
    trackNumber: tags.TrackNumber ?? 0,
    trackCount: tags.TrackCount ?? 0,
    discNumber: tags.DiscNumber ?? 0,
    discCount: tags.DiscCount ?? 0,
    year: tags.Year ?? 0,
    genre: tags.Genre ?? null,
    albumArtist: tags.AlbumArtist ?? null,
    extension: row.extension,
    channels: tags.Channels ?? 0,
    sampleRate: tags.SampleRate ?? 0,
    bitsPerSample: tags.BitsPerSample ?? 0,
    bitrateKbps: tags.BitrateKbps ?? 0,
    codecDescription: tags.CodecDescription ?? null,
    work: tags.Work ?? null,
    movementName: tags.MovementName ?? null,
    movementNumber: tags.MovementNumber ?? 0,
    composer: tags.Composers ?? null,
    // 0 is "not known", which the store reads as no answer and not as clean.
    advisory: tags.Advisory ?? 0,
  };
}

// Only the types the server will sign for.
export const normalizeMime = (mime: string): string => (mime === 'image/png' || mime === 'image/webp' ? mime : 'image/jpeg');

export interface Holdings {
  // Every copy the account stores of this audio, with the record each is on. Empty when it holds none.
  copiesOf(sha256: string): readonly StoredCopy[];
}

export class Importer {
  private readonly coversDone = new Set<string>();
  private readonly discsDone = new Set<string>();
  // The ids of uploads that were not confirmed, by audio and path. The service may have stored such a track, when
  // only its answer was lost, so the next try uses the same id: another id would store the track a second time.
  private readonly unconfirmed = new Map<string, string>();

  constructor(
    private readonly api: Api,
    private readonly media: ImportMedia,
    private readonly line: UploadLine,
    private readonly holdings: Holdings,
    private readonly queue: ImportQueue,
    // How many uploaded files may wait for their fingerprint. A file from the disk costs nothing while it waits;
    // a downloaded one may be held in memory. The fingerprint of a file above the limit is not reported.
    private readonly mostPrints: number,
    private readonly newId: () => string = () => crypto.randomUUID(),
    // Where the explicit flags of an import's records are looked up after the run. None: they are not.
    private readonly explicitCatalogue: Catalogue | null = null,
  ) {}

  // The look-up of explicit flags that follows the last run, so a test or a caller can wait for it. It gives
  // the number of songs it flagged.
  flagging: Promise<number> = Promise.resolve(0);

  private note(row: ImportRow, state: ImportRow['state'], note: string | null = null) {
    row.state = state;
    row.note = note;
    this.queue.changed();
  }

  private post<T>(path: string, body: unknown, read: (raw: unknown) => T = (raw) => raw as T): Promise<T> {
    return this.api.json(path, read, { method: 'POST', body });
  }

  // A valid GUID in the file's own tags is kept, so a file that came from a desktop stays the same track.
  private idFor(row: ImportRow): string {
    const own = row.tags.RpmId;
    return own && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(own) ? own.toLowerCase() : this.newId();
  }

  async coverOf(row: ImportRow): Promise<{ bytes: Uint8Array; mime: string } | null> {
    return (await this.coverFound(row)).picture;
  }

  // The cover and where it is: picked here, inside the file, or the image beside it.
  async coverFound(row: ImportRow): Promise<{ picture: { bytes: Uint8Array; mime: string } | null; origin: PictureOrigin }> {
    if (row.cover) return { picture: row.cover, origin: 'picked' };
    if (row.hasArt) {
      const embedded = await this.media.art(row.file);
      if (embedded) return { picture: embedded, origin: 'files' };
    }
    const file = this.queue.covers.get(folderOfRow(row));
    return file ? { picture: { bytes: new Uint8Array(await file.arrayBuffer()), mime: file.type || 'image/jpeg' }, origin: 'folder' } : { picture: null, origin: 'none' };
  }

  // The picture of the disc and where it is: picked here, or a scan that arrived beside the file.
  async discFound(row: ImportRow): Promise<{ picture: { bytes: Uint8Array; mime: string } | null; origin: PictureOrigin }> {
    if (row.disc) return { picture: row.disc, origin: 'picked' };
    const file = this.queue.discs.get(folderOfRow(row));
    return file ? { picture: { bytes: new Uint8Array(await file.arrayBuffer()), mime: file.type || 'image/jpeg' }, origin: 'folder' } : { picture: null, origin: 'none' };
  }

  // The album's cover, once per album per run. Best effort: a sleeve that will not upload never fails a
  // track that did.
  private async uploadCover(row: ImportRow, cover: { bytes: Uint8Array; mime: string } | null) {
    try {
      const key = await coverKeyForTrack(row.tags.AlbumArtist, row.tags.Artist, row.tags.Album);
      if (this.coversDone.has(key) || !cover || cover.bytes.length > MAX_COVER_BYTES) return;
      this.coversDone.add(key);
      const mime = normalizeMime(cover.mime);
      const slot = await this.post<{ url: string }>(`cloud/art/${key}?contentType=${encodeURIComponent(mime)}`, undefined);
      await this.line.put(slot.url, cover.bytes, { contentType: mime });
    } catch {
      // Best effort.
    }
  }

  // The disc label, by the same rules as the cover, under its own key: the one picked here, or else a scan
  // of the disc that arrived beside the file.
  private async uploadDisc(row: ImportRow) {
    try {
      const key = await discKeyForTrack(row.tags.AlbumArtist, row.tags.Artist, row.tags.Album);
      if (this.discsDone.has(key)) return;
      const disc = (await this.discFound(row)).picture;
      // Asked again after the read, because another track of the album may have sent it meanwhile.
      if (this.discsDone.has(key) || !disc || disc.bytes.length > MAX_COVER_BYTES) return;
      this.discsDone.add(key);
      const mime = normalizeMime(disc.mime);
      const slot = await this.post<{ url: string }>(`cloud/art/${key}?contentType=${encodeURIComponent(mime)}`, undefined);
      await this.line.put(slot.url, disc.bytes, { contentType: mime });
    } catch {
      // Best effort.
    }
  }

  // What this computer's fingerprints teach rpm's own recognition database: "this audio is this song". The
  // desktop's fingerprint pass sends one for every track in a library (FingerprintService). An account with no
  // desktop has nothing else to send them, so the import does, for each track it uploads.
  //
  // Reading one decodes the whole track, so the files wait in a line of their own, one at a time, and no upload
  // waits for them.
  //
  // Sent in batches, as the desktop sends them, because the store answers each report with a lookup of its
  // whole database and allows a number of requests a day, not of reports. A batch is sent when it is full, when
  // the files of a run are read, and a few seconds after the last report, for an import from another app, which
  // has no end of its own here. Best effort: a report that is not sent never fails a track.
  private reports: FingerprintReport[] = [];
  private reportTimer: ReturnType<typeof setTimeout> | null = null;
  private toPrint = 0;

  // The fingerprints of the uploaded files, so a test or a caller can wait for them.
  reporting: Promise<void> = Promise.resolve();

  private reportLater(row: ImportRow) {
    if (this.toPrint >= this.mostPrints) return;
    this.toPrint++;
    this.reporting = this.reporting.then(async () => {
      await this.reportFingerprint(row);
      this.toPrint--;
    });
  }

  private async reportFingerprint(row: ImportRow) {
    const title = row.tags.Title?.trim();
    const artist = row.tags.Artist?.trim();
    // A report claims a title and an artist, and the store refuses one without them.
    if (!title || !artist) return;
    try {
      const print = await this.media.fingerprint(row.file);
      if (print.raw.length < MIN_REPORT_FRAMES || print.seconds <= 0) return;
      this.reports.push({
        title,
        artist,
        album: row.tags.Album?.trim() || null,
        year: row.tags.Year ?? 0,
        durationSeconds: print.seconds,
        rawFingerprint: print.raw,
      });
    } catch {
      return;
    }
    if (this.reports.length >= REPORT_BATCH) await this.sendReports();
    else this.reportTimer ??= setTimeout(() => void this.sendReports(), REPORT_WAIT_MS);
  }

  // Sends every report waiting, a batch at a time.
  async sendReports() {
    if (this.reportTimer) clearTimeout(this.reportTimer);
    this.reportTimer = null;
    while (this.reports.length > 0) {
      const items = this.reports.splice(0, REPORT_BATCH);
      try {
        await this.post('fingerprints', { items });
      } catch {
        // Best effort. The store's daily limit or a dropped request loses these reports, not the tracks.
      }
    }
  }

  // Uploads one row, or finds the account already holds its audio. Returns the track's id either way.
  // addedAt is when the track joined the library (unix seconds): now for a normal import, the date the
  // other app recorded for an import from another app.
  private async importRow(row: ImportRow, addedAt: number): Promise<string> {
    this.note(row, 'working', 'Web_ImportStagePreparing');
    const { bytes, sha256 } = await this.media.canonical(row.file, row.extension);

    // The account may already hold this track, from a desktop or an earlier run. Storing it again would
    // show the song twice on every screen and charge for it twice. The same audio on another record (an
    // album track and the same master on a compilation) is another track: it is uploaded as itself, and
    // the store keeps the bytes once and asks for proof of possession instead.
    const known = sameReleaseCopy(this.holdings.copiesOf(sha256), {
      rpmId: row.tags.RpmId ?? null,
      release: releaseOf(row.tags.AlbumArtist, row.tags.Artist, row.tags.Album),
      track: row.tags.TrackNumber ?? 0,
      disc: row.tags.DiscNumber ?? 0,
    });
    if (known) {
      const verdict = await this.post<{ files: { rpmId: string; ok: boolean }[] }>('cloud/verify', { rpmIds: [known] });
      if (verdict.files.some((file) => file.rpmId === known && file.ok)) {
        // A cover picked here is news even when the audio is not.
        if (row.cover) await this.uploadCover(row, row.cover);
        await this.uploadDisc(row);
        this.note(row, 'known', 'Web_ImportAlreadyThere');
        return known;
      }
    }

    const path = relativePath(row.tags, row.file.name, row.extension);
    const unconfirmed = `${sha256} ${path}`;
    const rpmId = this.unconfirmed.get(unconfirmed) ?? this.idFor(row);
    this.unconfirmed.delete(unconfirmed);
    // For the listing only. The sidecar and the fingerprint report keep what the file's tags say.
    const title = listedTitle(row.tags, row.file.name);
    const cover = await this.coverOf(row);
    const sidecar = new TextEncoder().encode(JSON.stringify(buildSidecar(row, rpmId, path, row.hasArt || row.cover ? cover : null)));

    // The service charges for both.
    const size = bytes.length + sidecar.length;
    await this.line.room.reserve(size);
    try {
      this.note(row, 'working', 'Web_ImportStageUploading');
      const init = await this.post<InitAnswer>('cloud/upload/init', {
        rpmId,
        sha256,
        canonicalSize: bytes.length,
        originalSize: row.file.size,
        extension: row.extension,
        title,
        artist: row.tags.Artist ?? null,
        album: row.tags.Album ?? null,
        relativePath: path,
      });

      await this.line.put(init.sidecarUrl, sidecar, { contentType: 'application/json' });

      if (init.status === 'challenge') {
        if (!init.challengeId || !init.nonce || !init.ranges) throw new Error('The upload challenge arrived incomplete.');
        const nonce = Uint8Array.from(atob(init.nonce), (c) => c.charCodeAt(0));
        await this.post('cloud/upload/prove', { challengeId: init.challengeId, answers: await answerChallenge(bytes, nonce, init.ranges) });
        this.line.lanes.sent(bytes.length);
      } else {
        await this.line.put(init.blobUrl!, bytes, { contentType: 'application/octet-stream', checksum: init.checksumSha256 });
      }
    } catch (error) {
      this.line.room.release(size);
      throw error;
    }

    try {
      await this.line.confirmations.confirm({
        rpmId,
        sha256,
        relativePath: path,
        title,
        artist: row.tags.Artist ?? null,
        album: row.tags.Album ?? null,
        tags: catalogueTags(row),
        addedAt,
        wantsRendition: true,
      }, size);
    } catch (error) {
      this.unconfirmed.set(unconfirmed, rpmId);
      throw error;
    }

    // From here the track is in the cloud, and nothing below can undo that.
    this.note(row, 'done');
    this.reportLater(row);
    await this.uploadCover(row, cover);
    await this.uploadDisc(row);
    return rpmId;
  }

  // The row's id once it is in the account; or why it failed, and whether that failure is final (the same bytes
  // would fail again) or the service gave no answer at all (status 0: the network is down).
  private async withTries(row: ImportRow, addedAt: number): Promise<RowOutcome> {
    for (let attempt = 1; ; attempt++) {
      try {
        return { rpmId: await this.importRow(row, addedAt) };
      } catch (error) {
        if (error instanceof QuotaFull) throw error;
        if (error instanceof ApiError && (error.status === 402 || error.status === 413 || error.status === 507)) throw new QuotaFull();

        const busy = error instanceof ApiError && error.transient;
        if (busy) this.line.lanes.noAnswer();
        const { key, permanent } = classify(error instanceof Error ? error.message : String(error));
        if (permanent || attempt >= TRIES) return { failed: key, final: permanent, noAnswer: error instanceof ApiError && error.status === 0 };
        if (busy) await this.line.pause(1000 * attempt);
      }
    }
  }

  // A row of a run. While the service gives no answer the row waits, longer each time, so a line that drops for a
  // few minutes does not fail every track that is left.
  private async patiently(row: ImportRow): Promise<RowOutcome> {
    const addedAt = Math.floor(Date.now() / 1000);
    for (let waits = 0; ; waits++) {
      const outcome = await this.withTries(row, addedAt);
      if (!('failed' in outcome) || !outcome.noAnswer || waits >= NO_ANSWER_WAITS) return outcome;
      this.note(row, 'waiting');
      await this.line.pause(Math.min(60_000, 5000 * 2 ** waits));
    }
  }

  private async readRoom() {
    this.line.room.learn(await this.api.json('cloud/quota', readQuota).catch(() => null));
  }

  // Works through the rows, as many at a time as the line has lanes, and gives finished the number of rows that are
  // through, after each one. A full store stops the run: no other row starts, and the rows under way end first.
  async run(rows: readonly ImportRow[], finished: (count: number) => void): Promise<'done' | 'full'> {
    this.coversDone.clear();
    this.discsDone.clear();
    for (const row of rows) this.note(row, 'waiting');
    await this.readRoom();

    let full = false;
    let through = 0;
    const imported: Imported[] = [];
    const track = async (row: ImportRow, leave: () => void) => {
      try {
        const outcome = await this.patiently(row);
        if ('failed' in outcome) this.note(row, 'failed', outcome.failed);
        // Only a track uploaded in this run. One the account already held keeps what its catalogue says.
        else if (row.state === 'done') imported.push(importedSong(row, outcome.rpmId));
      } catch {
        full = true;
        this.note(row, 'failed', 'Rpm_Error_StorageFull');
      } finally {
        leave();
      }
      finished(++through);
    };

    const pending = [...rows];
    const started: Promise<void>[] = [];
    while (pending.length > 0) {
      const leave = await this.line.lanes.enter(pending[0]!.file.size);
      // The store may have filled up while this row waited for its lane.
      if (full) {
        leave();
        break;
      }
      started.push(track(pending.shift()!, leave));
    }
    await Promise.all(started);

    for (const row of pending) this.note(row, 'ready');
    // Both after the run, never in its way.
    this.reporting = this.reporting.then(() => this.sendReports());
    this.flagging = this.flagExplicit(imported).catch(() => 0);
    return full ? 'full' : 'done';
  }

  // Looks up the explicit flag of the records this run uploaded, and writes the flags found onto their
  // catalogue rows (see explicit-fill.ts). One record at a time: the release (two requests at most), then the
  // songs it gave no flag, song by song (one request for the record, and a few for single songs a few seconds
  // apart). A call that fails ends the pass after what arrived is written: the next records would meet the same
  // silence.
  private async flagExplicit(imported: readonly Imported[]): Promise<number> {
    const catalogue = this.explicitCatalogue;
    if (!catalogue || !imported.length) return 0;
    let flagged = 0;
    for (const record of byRecord(imported)) {
      const ask = askFor(record);
      if (!ask) continue;
      let release;
      try {
        release = await findRelease(catalogue, ask);
      } catch {
        break;
      }
      const flags = release ? flagsFor(record, release) : new Map<string, number>();

      let reached = true;
      const open = record.filter((one) => !flags.has(one.rpmId) && wants(one.song.advisory));
      if (open.length) {
        try {
          const store = await askStore(catalogue, ask.artist, ask.title, open.map((one) => ({ ...one.song, artist: one.artist })), this.line.pause);
          for (const [rpmId, advisory] of flagsBySong(open, store.explicit)) flags.set(rpmId, advisory);
          reached = store.whole;
        } catch {
          reached = false;
        }
      }

      if (flags.size) {
        try {
          await this.post('cloud/catalog/tags', { items: [...flags].map(([rpmId, advisory]) => ({ rpmId, tags: { advisory } })) });
          flagged += flags.size;
        } catch {
          // Best effort. The track stays as its file described it.
        }
      }
      if (!reached) break;
    }
    return flagged;
  }

  // One row on its own, for an import from another app: uploaded (or found already held) with the given
  // date added. Returns the track's id, or why it failed. A full store throws QuotaFull, so the caller can
  // stop the whole import. The caller holds a lane of the line while this runs.
  async importOne(row: ImportRow, addedAt: number): Promise<RowOutcome> {
    if (!this.line.room.known) await this.readRoom();
    const outcome = await this.withTries(row, addedAt);
    if ('failed' in outcome) this.note(row, 'failed', outcome.failed);
    return outcome;
  }
}

const folderOfRow = (row: ImportRow): string => (row.path.includes('/') ? row.path.slice(0, row.path.lastIndexOf('/')) : '');

// What the explicit look-up needs to know about one uploaded song.
function importedSong(row: ImportRow, rpmId: string): Imported {
  const tags = row.tags;
  return {
    rpmId,
    song: { title: tags.Title, seconds: tags.DurationSeconds ?? 0, disc: tags.DiscNumber ?? 0, track: tags.TrackNumber ?? 0, advisory: tags.Advisory ?? 0 },
    album: tags.Album,
    artist: tags.Artist,
    albumArtist: tags.AlbumArtist,
    releaseId: typeof tags.MusicBrainzReleaseId === 'string' ? tags.MusicBrainzReleaseId : null,
  };
}
