// What one album is. An album is a folder with tracks directly in it. That is the shape the library is
// filed in (Artist/Album/track), and it gets three cases a tag-based grouping cannot: a compilation
// belongs to its album artist, a merged multi-disc set is one record, and a disc given its own folder
// reads as its own record. This is the desktop's rule, as the phone apps have it.

import { isLinked, type CloudTrack } from '../api/wire';

const blank = (value: string | null | undefined) => !value || value.trim().length === 0;
const norm = (value: string | null | undefined) => (value ?? '').trim().toLowerCase();

// The desktop's own pattern: strips "Album (Disc 2)" and the like, so a set groups as one record.
const DISC_SUFFIX = /[\s\-–—_:,]*[([]?\s*(cd|disc|disk)\s*[-_ ]?\d+\s*[)\]]?$/i;

// A name that is nothing but a decoration keeps it: an album called "Disc 2" would otherwise normalise
// to the empty string and join every other untitled record.
export function normalizedAlbumName(album: string): string {
  const trimmed = album.trim();
  return trimmed.replace(DISC_SUFFIX, '').trim() || trimmed;
}

// The folder a row sits in: everything ahead of the file name, the empty string for a track loose at
// the library root, which is one album too. Null only when the row carries no path.
export function folderOf(relativePath: string | null | undefined): string | null {
  if (blank(relativePath)) return null;
  const path = relativePath!.trim().replace(/\\/g, '/').replace(/^\/+/, '');
  const cut = path.lastIndexOf('/');
  return cut < 0 ? '' : path.slice(0, cut);
}

export function albumKey(
  relativePath: string | null | undefined,
  albumArtist: string | null | undefined,
  artist: string | null | undefined,
  album: string | null | undefined,
): string {
  const folder = folderOf(relativePath);
  if (folder !== null) return `folder:${folder.toLowerCase()}`;

  const owner = blank(albumArtist) ? artist : albumArtist;
  const name = blank(album) ? '' : normalizedAlbumName(album!);
  return `tags:${norm(owner)}|${norm(name)}`;
}

// The path a linked track is filed under: its path in the person's storage, with a folder named after its
// album in front of the file name. rpm files its own library as Artist/Album/track, so there a folder is an
// album. A folder in the person's Dropbox or OneDrive is filed by the person and can hold loose tracks of many
// records, so each record gets a folder of its own. Nothing is added when the folder already has the album's
// name, or when the track has no album name: those tracks stay in the folder, which is their album.
// The album name loses its disc decoration, so the discs of a set are one album. RPM.Core's
// CloudAlbumGrouping.LinkedPathFor, the iPhone's AlbumGrouping.linkedPath and the Android apps'
// AlbumWall.linkedPath are the same rule: change all four. Null when the track has no path.
export function linkedPathOf(relativePath: string | null | undefined, album: string | null | undefined): string | null {
  if (blank(relativePath)) return null;
  const path = relativePath!.trim().replace(/\\/g, '/').replace(/^\/+/, '');
  if (blank(album)) return path;

  const name = normalizedAlbumName(album!);
  const named = sanitizedSegment(name);
  if (!named) return path;

  const cut = path.lastIndexOf('/');
  const folder = cut < 0 ? '' : path.slice(0, cut);
  const last = segment(folder, 0);
  const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
  if (last !== null && (same(last, album!) || same(last, name) || same(last, named))) return path;

  return `${folder ? `${folder}/` : ''}${named}/${path.slice(cut + 1)}`;
}

// A folder name as the desktop writes one (RPM.Core's PathSanitizer.SanitizeSegment), or the empty string
// when nothing is left.
const INVALID_IN_NAME = new Set(['<', '>', ':', '"', '|', '?', '*']);
const RESERVED_NAMES = new Set(['CON', 'PRN', 'AUX', 'NUL', ...[1, 2, 3, 4, 5, 6, 7, 8, 9].flatMap((n) => [`COM${n}`, `LPT${n}`])]);
const MAX_SEGMENT_LENGTH = 120;

function sanitizedSegment(value: string): string {
  let out = '';
  let lastWasSpace = false;
  for (const unit of value.split('')) {
    let ch = unit;
    if (ch === '/' || ch === '\\' || /\s/.test(ch)) ch = ' ';
    else if (/\p{Cc}/u.test(ch) || INVALID_IN_NAME.has(ch)) continue;
    if (ch === ' ') {
      if (lastWasSpace) continue;
      lastWasSpace = true;
    } else lastWasSpace = false;
    out += ch;
  }
  let result = out.trim().replace(/\.+$/, '');
  if (!result) return '';
  if (result.length > MAX_SEGMENT_LENGTH) result = result.slice(0, MAX_SEGMENT_LENGTH).replace(/[ .]+$/, '');
  return RESERVED_NAMES.has(result.toUpperCase()) ? `${result}_` : result;
}

// Where a track is filed, for the album rule: its own path, or for a linked track the path linkedPathOf gives.
export const filedPathOf = (track: CloudTrack): string | null | undefined =>
  isLinked(track) ? linkedPathOf(track.relativePath, track.album) : track.relativePath;

export const keyOfTrack = (track: CloudTrack): string =>
  albumKey(filedPathOf(track), track.tags?.albumArtist, track.artist, track.album);

function firstFilled(values: readonly (string | null | undefined)[]): string | null {
  const found = values.find((value) => !blank(value));
  return found ? found.trim() : null;
}

// One segment of a folder, counted from the end: 0 is the folder itself, 1 the one above it.
function segment(folder: string | null, fromEnd: number): string | null {
  if (blank(folder)) return null;
  const parts = folder!.split('/').filter(Boolean);
  return parts.length > fromEnd ? parts[parts.length - 1 - fromEnd]! : null;
}

export function albumNameOf(tracks: readonly CloudTrack[], folder: string | null): string | null {
  return firstFilled(tracks.map((t) => t.album)) ?? segment(folder, 0);
}

// The album artist and not the track artist: on a compilation only one of them names the record.
export function albumArtistOf(tracks: readonly CloudTrack[], folder: string | null): string | null {
  return firstFilled(tracks.map((t) => t.tags?.albumArtist)) ?? firstFilled(tracks.map((t) => t.artist)) ?? segment(folder, 1);
}

const position = (value: number | undefined) => (value && value > 0 ? value : 0);
export const discOf = (track: CloudTrack): number => position(track.tags?.discNumber);
export const trackOf = (track: CloudTrack): number => position(track.tags?.trackNumber);

// The record a track is on, as a key to compare two copies of the same audio: its album artist (the artist
// when there is none) and its album name without the disc decoration. The path is not used, because two
// machines may file one record differently. Null when there is no album name, because then nothing shows
// that two files are on one record. The desktop's CloudAdoption.ReleaseOf.
export function releaseOf(
  albumArtist: string | null | undefined,
  artist: string | null | undefined,
  album: string | null | undefined,
): string | null {
  return blank(album) ? null : albumKey(null, albumArtist, artist, album);
}

// One copy of a recording that the account stores, with where it sits on its record. 0 is "not known".
export interface StoredCopy {
  rpmId: string;
  release: string | null;
  track: number;
  disc: number;
}

// A stored copy as a catalogue row describes it.
export const copyOf = (track: CloudTrack): StoredCopy => ({
  rpmId: track.rpmId,
  release: releaseOf(track.tags?.albumArtist, track.artist, track.album),
  track: trackOf(track),
  disc: discOf(track),
});

const agrees = (a: number, b: number) => a <= 0 || b <= 0 || a === b;

// Whether two copies of the same audio are one track: the same record, and the same track and disc number
// where both sides state one. A side with no record is never the same release. The desktop's
// CloudAdoption.SameRelease.
export function sameRelease(a: Omit<StoredCopy, 'rpmId'>, b: Omit<StoredCopy, 'rpmId'>): boolean {
  return a.release !== null && b.release !== null && a.release === b.release && agrees(a.track, b.track) && agrees(a.disc, b.disc);
}

// The id a track about to be uploaded should take: a stored copy of the same audio on the same record, or null
// when there is none. One master on an album and on a compilation has the same audio, and each is a track of
// its own with its own tags. When the track's own id is one of the copies, that id is returned: it is this
// file's earlier upload. The desktop's CloudAdoption.CopyOfSameRelease.
export function sameReleaseCopy(
  copies: readonly StoredCopy[],
  track: Omit<StoredCopy, 'rpmId'> & { rpmId: string | null },
): string | null {
  const own = track.rpmId?.toLowerCase();
  const mine = own ? copies.find((copy) => copy.rpmId.toLowerCase() === own) : undefined;
  if (mine) return mine.rpmId;
  return copies.find((copy) => sameRelease(copy, track))?.rpmId ?? null;
}
