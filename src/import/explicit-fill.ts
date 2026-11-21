// The explicit flag that a record's songs lack, taken from the release rpm's catalogue matches the record to.
// Ported from AdvisoryFill and CatalogueFill.FindAsync on the desktop, which use the same rules.
//
// Where the answer comes from: the rpm API's release listing carries a flag per track, which the API takes
// from the iTunes store for a store album with the same title, artist and track count. The web app asks no
// store itself.
//
// What may change: only a song with no flag, or with Clean, and only ever to explicit. Clean is changed
// only on a strong match (the same place on the record, both lengths known and close, and a listing with as
// many tracks as the record has songs), because many downloaders write Clean when they mean "not
// explicit". Nothing is ever made Clean, and explicit is never taken away.
//
// It runs after an import, on the tracks that reached the cloud, and writes through cloud/catalog/tags. The
// import never waits for it, and a failure here changes nothing.

import type { ReleaseDetail, ReleaseQuery, ReleaseResult, ReleaseTrack } from './release';
import { EXPLICIT_MARK } from './explicit-mark';

export const EXPLICIT = 1;
export const CLEAN = 2;

// How far apart two lengths may be for a song with no flag, and before a Clean song is changed.
export const NEAR_SECONDS = 8;
export const STRONG_SECONDS = 3;

export interface Song {
  title: string | null | undefined;
  seconds: number; // 0 when not known
  disc: number; // 0 when the song names none, read as disc 1
  track: number; // 0 when the song has none
  advisory: number; // 1 explicit, 2 clean, 0 not known
}

export const wants = (advisory: number | undefined): boolean => !advisory || advisory === CLEAN;

// A title or a name as the match compares it: case, accents, punctuation, a "feat." credit and trailing notes
// in brackets set aside.
export function fold(text: string | null | undefined): string {
  return (text ?? '')
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

export function titleKey(title: string | null | undefined): string {
  let text = (title ?? '').trim();
  if (text.endsWith(EXPLICIT_MARK)) text = text.slice(0, -EXPLICIT_MARK.length).trim();
  for (let i = 0; i < 3; i++) {
    const shorter = text.replace(/\s*[([][^()[\]]*[)\]]\s*$/, '');
    if (!shorter || shorter === text) break;
    text = shorter;
  }
  return fold(text.replace(/\s+(?:feat\.?|ft\.?|featuring)\s+.*$/i, ''));
}

const near = (ours: number, theirs: number | null, within: number) => ours <= 0 || !theirs || theirs <= 0 || Math.abs(ours - theirs) <= within;

function samePlace(song: Song, track: ReleaseTrack, release: ReleaseDetail): boolean {
  if (!song.track) return false;
  const disc = song.disc || 1;
  if (!track.disc || release.discCount <= 1) return disc === 1 && (track.discPosition || track.position) === song.track;
  return track.disc === disc && track.discPosition === song.track;
}

// The flag a song should have, or null to leave it as it is.
export function decide(song: Song, release: ReleaseDetail, songsOnRecord: number): number | null {
  if (!wants(song.advisory)) return null;
  const title = titleKey(song.title);
  if (!title) return null;

  const named = release.tracks.filter((t) => titleKey(t.title) === title && near(song.seconds, t.lengthSeconds, NEAR_SECONDS));
  if (!named.length) return null;

  const here = named.filter((t) => samePlace(song, t, release));
  const match = here.length === 1 ? here[0]! : named.length === 1 ? named[0]! : null;

  if (song.advisory === CLEAN) {
    const strong =
      match !== null &&
      here.length === 1 &&
      release.tracks.length === songsOnRecord &&
      song.seconds > 0 &&
      !!match.lengthSeconds &&
      near(song.seconds, match.lengthSeconds, STRONG_SECONDS);
    return strong && match.advisory === EXPLICIT ? EXPLICIT : null;
  }

  if (match) return match.advisory === EXPLICIT ? EXPLICIT : null;
  return named.every((t) => t.advisory === EXPLICIT) ? EXPLICIT : null;
}

// One record as the search asks about it.
export interface AlbumAsk {
  artist: string;
  title: string;
  trackCount: number;
  releaseId: string | null;
}

// Within two tracks, or a sixth of the longer list on a long record. Zero is a catalogue that did not say.
export function closeCount(files: number, release: number): boolean {
  if (release <= 0 || files <= 0) return release <= 0;
  return Math.abs(files - release) <= Math.max(2, Math.floor(Math.max(files, release) / 6));
}

const bare = (title: string) => title.replace(/\s*[([][^()[\]]*[)\]]\s*$/, '');

export function sameTitle(ours: string, theirs: string | null): boolean {
  if (!ours.trim() || !theirs?.trim()) return false;
  const a = fold(ours.replace(/&/g, ' and '));
  const b = fold(theirs.replace(/&/g, ' and '));
  if (a && a === b) return true;
  const bareA = fold(bare(ours).replace(/&/g, ' and '));
  const bareB = fold(bare(theirs).replace(/&/g, ' and '));
  return !!bareA && (bareA === b || a === bareB || bareA === bareB);
}

export const sameArtist = (ours: string, theirs: string | null): boolean => {
  const a = fold(ours.replace(/&/g, ' and ').replace(/^the\s+/i, ''));
  return !!a && a === fold((theirs ?? '').replace(/&/g, ' and ').replace(/^the\s+/i, ''));
};

export const confident = (album: AlbumAsk, found: { title: string; artist: string | null; trackCount: number }): boolean =>
  sameTitle(album.title, found.title) && sameArtist(album.artist, found.artist) && closeCount(album.trackCount, found.trackCount);

export interface Catalogue {
  searchRpm(query: ReleaseQuery, limit?: number): Promise<ReleaseResult[]>;
  detail(result: Pick<ReleaseResult, 'provider' | 'id'>): Promise<ReleaseDetail>;
}

// The release a record surely is, or null when the catalogue has none it is sure of. A failed call throws: an
// error is not "no such record". Two requests at most.
export async function findRelease(catalogue: Catalogue, album: AlbumAsk): Promise<ReleaseDetail | null> {
  if (album.releaseId) {
    const named = await catalogue.detail({ provider: 'rpm', id: album.releaseId });
    if (named.tracks.length) return named;
  }
  const results = await catalogue.searchRpm({ album: album.title, artist: album.artist, media: 'any', catalogNumber: '', barcode: '', country: '', year: 0 }, 10);
  const best = results
    .filter((r) => r.provider === 'rpm' && confident(album, r))
    .sort((a, b) => Number(b.trackCount === album.trackCount) - Number(a.trackCount === album.trackCount) || b.relevance - a.relevance)[0];
  if (!best) return null;
  const listing = await catalogue.detail(best);
  return confident(album, { title: listing.title, artist: listing.artist, trackCount: listing.tracks.length }) ? listing : null;
}

// One imported song: its id in the cloud and what its tags said.
export interface Imported {
  rpmId: string;
  song: Song;
  album: string | null | undefined;
  artist: string | null | undefined;
  albumArtist: string | null | undefined;
  releaseId: string | null | undefined;
}

// The songs of one run, by record: the album under the artist it files under.
export function byRecord(songs: readonly Imported[]): Imported[][] {
  const groups = new Map<string, Imported[]>();
  for (const song of songs) {
    const artist = (song.albumArtist || song.artist || '').trim();
    const album = (song.album ?? '').trim();
    if (!artist || !album) continue;
    const key = `${fold(artist)}|${fold(album)}`;
    groups.set(key, [...(groups.get(key) ?? []), song]);
  }
  return [...groups.values()];
}

// The flags one record's songs get from its release: rpmId to 1, only for the songs that change.
export function flagsFor(record: readonly Imported[], release: ReleaseDetail): Map<string, number> {
  const flags = new Map<string, number>();
  for (const one of record) {
    const flag = decide(one.song, release, record.length);
    if (flag !== null && flag !== one.song.advisory) flags.set(one.rpmId, flag);
  }
  return flags;
}

// The record to search for, or null when no song's flag could change.
export function askFor(record: readonly Imported[]): AlbumAsk | null {
  if (!record.length || !record.some((one) => wants(one.song.advisory))) return null;
  const first = record[0]!;
  const ids = [...new Set(record.map((one) => one.releaseId?.trim()).filter((id): id is string => !!id))];
  return {
    artist: (first.albumArtist || first.artist || '').trim(),
    title: (first.album ?? '').trim(),
    trackCount: record.length,
    releaseId: ids.length === 1 ? ids[0]! : null,
  };
}
