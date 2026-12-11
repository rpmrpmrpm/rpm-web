// The shapes the cloud sends. Every optional field follows one rule: absent, empty or zero means "not
// known", never "zero". Rows written before the catalogue existed carry few of these fields. Treating
// a missing track number as track 0 puts the track first and draws the album in the wrong order.

import { ApiError } from './http';

export interface CloudTrackTags {
  durationSeconds?: number;
  trackNumber?: number;
  trackCount?: number;
  discNumber?: number;
  discCount?: number;
  year?: number;
  genre?: string | null;
  albumArtist?: string | null;
  extension?: string | null;
  channels?: number;
  sampleRate?: number;
  bitsPerSample?: number;
  bitrateKbps?: number;
  codecDescription?: string | null;
  loudnessLufs?: number | null;
  truePeak?: number | null;
  favorite?: boolean;
  favoritedAt?: number;
  // The song's star rating, 0 to 10 (half stars), 0 = not rated. Set only through PUT cloud/track-ratings.
  rating?: number;
  advisory?: number;
  composer?: string | null;
  work?: string | null;
  movementName?: string | null;
  movementNumber?: number;
  // Which pressing the record is, and what kind of release.
  catno?: string | null;
  barcode?: string | null;
  mbReleaseId?: string | null;
  discId?: string | null;
  releaseType?: string | null;
}

// Where a track's audio is: rpm's own storage, or the person's Dropbox or OneDrive.
export type TrackSource = 'blob' | 'linked';

// For a linked track: the file is there, it is gone from the provider, or the provider refused rpm's
// sign-in. A track in rpm's own storage is always available.
export type TrackState = 'available' | 'missing' | 'needs-signin';

export interface CloudTrack {
  rpmId: string;
  // The content hash, or empty. A linked track has none until its audio has been read in full.
  sha256: string;
  relativePath: string | null;
  originalSize: number;
  title: string | null;
  artist: string | null;
  album: string | null;
  addedAt: number;
  tags: CloudTrackTags | null;
  updatedAt: number;
  source: TrackSource;
  // For a linked track, 'dropbox' or 'onedrive'.
  provider: string | null;
  state: TrackState;
}

export interface CloudPage {
  tracks: CloudTrack[];
  cursor: string | null;
}

export interface CloudQuota {
  usedBytes: number;
  quotaBytes: number;
  fileCount: number;
  unlimited: boolean;
  tester: boolean;
}

export interface CloudStream {
  url: string;
  kilobits: number;
  live: boolean;
  // How long the address may be used, in seconds. 0 when the API does not say.
  expiresInSeconds: number;
  // The size of the file in bytes, for a linked track. Some hosts do not let the page read Content-Range,
  // and the player needs the size to read the file by range. Null when the API does not say.
  sizeBytes: number | null;
}

function record(raw: unknown, what: string): Record<string, unknown> {
  if (typeof raw !== 'object' || raw === null) throw new ApiError(200, `${what} is not an object.`);
  return raw as Record<string, unknown>;
}

const text = (value: unknown): string | null => (typeof value === 'string' ? value : null);
const number = (value: unknown): number => (typeof value === 'number' ? value : 0);

export function readTrack(raw: unknown): CloudTrack {
  const row = record(raw, 'A track');
  if (typeof row.rpmId !== 'string') throw new ApiError(200, 'A track has no id.');
  return {
    rpmId: row.rpmId,
    sha256: text(row.sha256) ?? '',
    relativePath: text(row.relativePath),
    originalSize: number(row.originalSize),
    title: text(row.title),
    artist: text(row.artist),
    album: text(row.album),
    addedAt: number(row.addedAt),
    tags: row.tags ? (row.tags as CloudTrackTags) : null,
    updatedAt: number(row.updatedAt),
    // A row from an API that does not send these is in rpm's own storage. A value this app does not
    // know is read as the plain case, so the row stays on the wall.
    source: row.source === 'linked' ? 'linked' : 'blob',
    provider: text(row.provider),
    state: row.state === 'missing' || row.state === 'needs-signin' ? row.state : 'available',
  };
}

export function readPage(raw: unknown): CloudPage {
  const page = record(raw, 'A page of tracks');
  if (!Array.isArray(page.files)) throw new ApiError(200, 'A page of tracks has no files.');
  return { tracks: page.files.map(readTrack), cursor: text(page.cursor) };
}

export function readQuota(raw: unknown): CloudQuota {
  const quota = record(raw, 'The quota');
  if (typeof quota.quotaBytes !== 'number') throw new ApiError(200, 'The quota has no limit.');
  return {
    usedBytes: number(quota.usedBytes),
    quotaBytes: quota.quotaBytes,
    fileCount: number(quota.fileCount),
    unlimited: quota.unlimited === true,
    tester: quota.tester === true,
  };
}

export function readStream(raw: unknown): CloudStream {
  const stream = record(raw, 'A stream');
  if (typeof stream.url !== 'string') throw new ApiError(200, 'A stream has no address.');
  return {
    url: stream.url,
    kilobits: number(stream.kilobits),
    live: stream.live === true,
    expiresInSeconds: number(stream.expiresInSeconds),
    sizeBytes: typeof stream.sizeBytes === 'number' && stream.sizeBytes > 0 ? stream.sizeBytes : null,
  };
}

// Whether the track shows the E. The wire carries a number, and 2 means stated to be clean, so "not
// zero" is the wrong question.
export const isExplicit = (track: CloudTrack): boolean => track.tags?.advisory === 1;

export const isLinked = (track: CloudTrack): boolean => track.source === 'linked';

export const durationSeconds = (track: CloudTrack): number => Math.max(0, track.tags?.durationSeconds ?? 0);

// A folder rpm reads in linked storage. The path starts with "/".
export interface LinkedFolder {
  id: string;
  path: string;
}

// A folder in linked storage, for the folder picker.
export interface DriveFolder {
  id: string;
  path: string;
  name: string;
}

// One linked storage account (Dropbox or OneDrive) and what rpm holds from it, as GET cloud/linked
// answers. state is linked, needs-signin, removing, or unavailable (rpm's accounts service could not be
// asked). lastScanResult is a reason code such as folder-gone, or null before the first scan.
export interface LinkedSourceEntry {
  provider: string;
  state: string;
  accountName: string | null;
  canWrite: boolean;
  folders: LinkedFolder[];
  trackCount: number;
  missingCount: number;
  scanning: boolean;
  lastScanAt: number;
  lastScanResult: string | null;
}

const readLinkedFolder = (raw: unknown): LinkedFolder => {
  const folder = record(raw, 'A linked folder');
  return { id: text(folder.id) ?? '', path: text(folder.path) ?? '' };
};

const readDriveFolder = (raw: unknown): DriveFolder => {
  const folder = record(raw, 'A folder');
  return { id: text(folder.id) ?? '', path: text(folder.path) ?? '', name: text(folder.name) ?? '' };
};

// Whether the person may link storage and use the linked storage settings, as the server decides. unknown:
// the server could not ask, or said a word this app does not know.
export type LinkAccess = 'allowed' | 'refused' | 'unknown';

// GET cloud/linked: the linked storage accounts, and whether the person may link.
export interface LinkedList {
  sources: LinkedSourceEntry[];
  access: LinkAccess;
}

const readAccess = (raw: unknown): LinkAccess => (raw === 'allowed' || raw === 'refused' ? raw : 'unknown');

// The linked storage accounts. An answer without the list says nothing about what is linked, so it is an
// error and never an empty list.
export function readLinked(raw: unknown): LinkedList {
  const answer = record(raw, 'The linked storage list');
  if (!Array.isArray(answer.sources)) throw new ApiError(200, 'The linked storage list has no sources.');
  const sources = answer.sources.map((item) => {
    const source = record(item, 'A linked storage account');
    return {
      provider: text(source.provider) ?? '',
      state: text(source.state) ?? '',
      accountName: text(source.accountName),
      canWrite: source.canWrite === true,
      folders: Array.isArray(source.folders) ? source.folders.map(readLinkedFolder) : [],
      trackCount: number(source.trackCount),
      missingCount: number(source.missingCount),
      scanning: source.scanning === true,
      lastScanAt: number(source.lastScanAt),
      lastScanResult: text(source.lastScanResult),
    };
  });
  return { sources, access: readAccess(answer.access) };
}

// The folders of a folder list answer. An answer without the list is an error, never "no folders".
export function readDriveFolders(raw: unknown): DriveFolder[] {
  const answer = record(raw, 'The folder list');
  if (!Array.isArray(answer.folders)) throw new ApiError(200, 'The folder list has no folders.');
  return answer.folders.map(readDriveFolder);
}

// An audio file in a folder of linked storage, for the folder picker. number and title come from the file
// name; format is the extension in capitals.
export interface DriveAudioFile {
  id: string;
  name: string;
  size: number;
  format: string;
  number: number | null;
  title: string;
}

// What is directly in one folder of linked storage. cover is the folder's picture as a data: URL, or null.
export interface DriveContents {
  folders: DriveFolder[];
  files: DriveAudioFile[];
  cover: string | null;
}

const readAudioFile = (raw: unknown): DriveAudioFile => {
  const file = record(raw, 'A file');
  const name = text(file.name) ?? '';
  return {
    id: text(file.id) ?? '',
    name,
    size: number(file.size),
    format: text(file.format) ?? '',
    number: typeof file.number === 'number' ? file.number : null,
    title: text(file.title) ?? name,
  };
};

// The contents of a folder. An answer without its lists is an error, never an empty folder. A cover is
// taken only as a picture inside the answer, so the page never loads one from another host.
export function readDriveContents(raw: unknown): DriveContents {
  const answer = record(raw, 'The folder contents');
  if (!Array.isArray(answer.folders) || !Array.isArray(answer.files)) throw new ApiError(200, 'The folder contents have no lists.');
  const cover = text(answer.cover);
  return {
    folders: answer.folders.map(readDriveFolder),
    files: answer.files.map(readAudioFile),
    cover: cover?.startsWith('data:image/') ? cover : null,
  };
}

// The audio files under a folder of linked storage and their size. When complete is false the count
// stopped early, and the numbers are the least there are.
export interface FolderTally {
  tracks: number;
  bytes: number;
  complete: boolean;
}

// A tally. One without its numbers is an error, because a count not read is not zero.
export function readFolderTally(raw: unknown): FolderTally {
  const answer = record(raw, 'The folder tally');
  if (typeof answer.tracks !== 'number' || typeof answer.bytes !== 'number') throw new ApiError(200, 'The folder tally has no numbers.');
  return { tracks: answer.tracks, bytes: answer.bytes, complete: answer.complete === true };
}

// How many of the account's tracks are under a folder. A count that is not in the answer is an error,
// because a count not read is not zero.
export function readFolderCount(raw: unknown): number {
  const answer = record(raw, 'The folder count');
  if (typeof answer.tracks !== 'number') throw new ApiError(200, 'The folder count has no number.');
  return answer.tracks;
}
