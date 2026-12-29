// The heavy part of an import, away from the page: reading tags, fingerprints, the canonical copy, and the clip
// that recognition sends.
// Messages can overlap where one of them awaits, so nothing in the module is held across an await.

import { ADVISORY_EXPLICIT, splitExplicitMark } from './explicit-mark';
import { rpmIdOf } from './rpm-id';
import { parseBlob } from 'music-metadata';

// @ts-expect-error chain.js is plain JavaScript, shared with the tests that run in Node.
import { FileSource } from '../audio/chain.js';
import type { TrackTags } from './queue';

export type ToImportWorker =
  | { id: number; type: 'tags'; file: File }
  | { id: number; type: 'fingerprint'; file: File }
  | { id: number; type: 'clip'; file: File; kilobits: number; start: number; seconds: number }
  | { id: number; type: 'art'; file: File }
  | { id: number; type: 'canonical'; file: File; extension: string };

export interface ArtBytes {
  bytes: Uint8Array;
  mime: string;
}

const module = new URL('/media/rpm-media.js', self.location.origin).href;
const { default: createRpmMedia } = await import(/* @vite-ignore */ module);
const media = await createRpmMedia();
media.FS.mkdir('/in');
media.FS.mkdir('/out');

const sources = new Map<number, InstanceType<typeof FileSource>>();
media.rmSources = {
  read: (id: number, view: Uint8Array) => sources.get(id)!.read(view),
  seek: (id: number, offset: number, whence: number) => sources.get(id)!.seek(offset, whence),
};

const lastError = (): string => media.UTF8ToString(media._rpm_last_error());

const first = (values: (string | undefined)[] | undefined) => values?.[0] ?? null;

// The length is read from the headers when they say it. Some files do not: Ogg Vorbis and Opus give it only in
// the last page, and an MP3 without a frame count only in its frames. Those are read again, to the end, because a
// track stored with no length looks a few seconds long to every player.
async function readTags(file: File): Promise<{ tags: TrackTags; hasArt: boolean }> {
  let { common, format, native } = await parseBlob(file, { skipPostHeaders: false });
  if (!format.duration) ({ common, format, native } = await parseBlob(file, { skipPostHeaders: false, duration: true }));

  // A download tool's explicit mark at the end of the title is the advisory flag, not part of the name.
  const { title, marked } = splitExplicitMark(common.title);
  return {
    hasArt: (common.picture?.length ?? 0) > 0,
    tags: {
      Title: title,
      ...(marked ? { Advisory: ADVISORY_EXPLICIT } : {}),
      Artist: common.artist ?? null,
      AlbumArtist: common.albumartist ?? null,
      Album: common.album ?? null,
      Genre: first(common.genre),
      TrackNumber: common.track?.no ?? 0,
      TrackCount: common.track?.of ?? 0,
      DiscNumber: common.disk?.no ?? 0,
      DiscCount: common.disk?.of ?? 0,
      DiscSubtitle: first(common.discsubtitle),
      Year: common.year ?? 0,
      Composers: common.composer?.join('; ') ?? null,
      Conductor: first(common.conductor),
      Comment: common.comment?.[0]?.text ?? null,
      Lyrics: common.lyrics?.[0]?.text ?? null,
      Grouping: common.grouping ?? null,
      Bpm: common.bpm ?? 0,
      Copyright: common.copyright ?? null,
      Publisher: first(common.label),
      Isrc: first(common.isrc),
      MusicalKey: common.key ?? null,
      ReleaseCountry: common.releasecountry ?? null,
      TitleSort: common.titlesort ?? null,
      ArtistSort: common.artistsort ?? null,
      AlbumArtistSort: common.albumartistsort ?? null,
      ComposerSort: common.composersort ?? null,
      Work: common.work ?? null,
      MovementName: common.movement ?? null,
      MovementNumber: common.movementIndex?.no ?? 0,
      MovementCount: common.movementIndex?.of ?? 0,
      Lyricist: first(common.lyricist),
      Arranger: first(common.arranger),
      Barcode: common.barcode ?? null,
      CatalogNumber: first(common.catalognumber),
      Media: common.media ?? null,
      ReleaseType: first(common.releasetype),
      OriginalYear: common.originalyear ?? 0,
      MusicBrainzRecordingId: common.musicbrainz_recordingid ?? null,
      MusicBrainzReleaseId: common.musicbrainz_albumid ?? null,
      MusicBrainzReleaseGroupId: common.musicbrainz_releasegroupid ?? null,
      MusicBrainzArtistId: first(common.musicbrainz_artistid),
      MusicBrainzReleaseArtistId: first(common.musicbrainz_albumartistid),
      DurationSeconds: format.duration ?? 0,
      Channels: format.numberOfChannels ?? 0,
      SampleRate: format.sampleRate ?? 0,
      BitsPerSample: format.bitsPerSample ?? 0,
      BitrateKbps: format.bitrate ? Math.round(format.bitrate / 1000) : 0,
      CodecDescription: format.codec ?? null,
      RpmId: rpmIdOf(native as Record<string, { id: string; value: unknown }[]>),
    },
  };
}

async function readArt(file: File): Promise<ArtBytes | null> {
  const { common } = await parseBlob(file, { skipPostHeaders: true });
  const picture = common.picture?.[0];
  return picture ? { bytes: new Uint8Array(picture.data), mime: picture.format } : null;
}

async function sha256(bytes: Uint8Array): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', bytes as BufferSource);
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// CanonicalAudio.RefusedTheCodec
const refusedTheCodec = (said: string) => /Could not find tag for codec|Could not write header/i.test(said);
const isMp4Family = (extension: string) => ['.m4a', '.mp4', '.m4b'].includes(extension);

function canonicalOnce(input: string, output: string, forceMp4: boolean): string | null {
  const result = media.ccall('rpm_canonical', 'number', ['string', 'string', 'number'], [input, output, forceMp4 ? 1 : 0]);
  return result === 0 ? null : lastError();
}

// The output is copied out of the module's memory, so the largest file this can take is limited by what a browser
// gives a page.
function canonical(file: File, extension: string): Uint8Array {
  media.FS.mount(media.WORKERFS, { files: [file] }, '/in');
  const input = `/in/${file.name}`;
  const output = `/out/canon${extension}`;
  try {
    let said = canonicalOnce(input, output, false);
    if (said !== null && isMp4Family(extension) && refusedTheCodec(said)) said = canonicalOnce(input, output, true);
    if (said !== null) throw new Error(said);
    return media.FS.readFile(output);
  } finally {
    media.FS.unmount('/in');
    try {
      media.FS.unlink(output);
    } catch {
      // It was never written.
    }
  }
}

export interface Fingerprint {
  // The compressed form, which AcoustID reads.
  text: string;
  // The sub-fingerprints, signed, which the rpm database matches on.
  raw: number[];
  seconds: number;
}

function fingerprint(file: File): Fingerprint {
  media.FS.mount(media.WORKERFS, { files: [file] }, '/in');
  const path = media.stringToNewUTF8(`/in/${file.name}`);
  try {
    const made = media._rm_fingerprint(path);
    if (!made) throw new Error(lastError());
    try {
      const at = media._rm_fingerprint_raw(made) >> 2;
      return {
        text: media.UTF8ToString(media._rm_fingerprint_text(made)),
        raw: Array.from(media.HEAP32.subarray(at, at + media._rm_fingerprint_frames(made))),
        seconds: media._rm_fingerprint_seconds(made),
      };
    } finally {
      media._rm_fingerprint_close(made);
    }
  } finally {
    media._free(path);
    media.FS.unmount('/in');
  }
}

const CLIP_RATE = 44100;

// A part of the file as AAC, for the recognition service.
function clip(file: File, kilobits: number, start: number, seconds: number): Uint8Array {
  const id = sources.size + 1;
  sources.set(id, new FileSource(file));
  const name = media.stringToNewUTF8(file.name);
  const decoder = media._rm_open(id, name, CLIP_RATE);
  media._free(name);
  if (!decoder) {
    sources.delete(id);
    throw new Error(lastError());
  }

  const path = '/out/clip.m4a';
  const out = media.stringToNewUTF8(path);
  try {
    if (start > 0 && media._rm_seek(decoder, start) < 0) throw new Error(lastError());
    const result = media._rm_encode(decoder, out, kilobits, seconds);
    if (result !== 0) throw new Error(lastError());
    return media.FS.readFile(path);
  } finally {
    media._free(out);
    media._rm_close(decoder);
    sources.delete(id);
    try {
      media.FS.unlink(path);
    } catch {
      // It was never written.
    }
  }
}

self.onmessage = async ({ data }: MessageEvent<ToImportWorker>) => {
  try {
    switch (data.type) {
      case 'tags':
        postMessage({ id: data.id, result: await readTags(data.file) });
        break;
      case 'art':
        postMessage({ id: data.id, result: await readArt(data.file) });
        break;
      case 'canonical': {
        const bytes = canonical(data.file, data.extension);
        const result = { bytes, sha256: await sha256(bytes) };
        postMessage({ id: data.id, result }, { transfer: [bytes.buffer as ArrayBuffer] });
        break;
      }
      case 'fingerprint':
        postMessage({ id: data.id, result: fingerprint(data.file) });
        break;
      case 'clip': {
        const result = clip(data.file, data.kilobits, data.start, data.seconds);
        postMessage({ id: data.id, result }, { transfer: [result.buffer as ArrayBuffer] });
        break;
      }
    }
  } catch (error) {
    postMessage({ id: data.id, error: error instanceof Error ? error.message : String(error) });
  }
};

postMessage({ ready: true });
