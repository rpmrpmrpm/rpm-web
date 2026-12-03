// What can be recommended, and what a recommendation means for this reader: a song or a record of the collection,
// named as the listening line names them, and the reader's own copy of a recommended song. The desktop's
// FeedRecommend.Of and SongPressAsync do the same.

import type { Recommend, Song } from '../api/community';
import type { CloudTrack } from '../api/wire';
import type { CloudAlbum } from '../library/albums';
import { ownCopy } from './feed-covers';

// A song of the collection: the track artist, else the album artist. Null for a track without a title.
export function recommendOfTrack(track: CloudTrack): Recommend | null {
  if (!track.title) return null;
  return { kind: 'song', song: { artist: track.artist || track.tags?.albumArtist || '', title: track.title, album: track.album ?? '' } };
}

// A record of the collection. Null for one without a title.
export function recommendOfAlbum(album: CloudAlbum): Recommend | null {
  if (!album.album) return null;
  return { kind: 'album', album: { artist: album.artist, title: album.album, year: album.year, albumId: null, albumKey: null } };
}

// The item's names, on three lines: a song's title, artist and album; a record's title, artist and year; a station's
// name and country. A line with nothing to say is empty.
export function linesOf(what: Recommend): [string, string, string] {
  switch (what.kind) {
    case 'song':
      return [what.song.title, what.song.artist, what.song.album];
    case 'album':
      return [what.album.title, what.album.artist, what.album.year > 0 ? String(what.album.year) : ''];
    case 'station':
      return [what.station.name, what.station.country ?? '', ''];
  }
}

const fold = (value: string) => value.trim().toLocaleLowerCase();

// The reader's own copy of a recommended song: the track with that title on the record that holds it, or only the
// record when the track is not there. Null when the collection does not hold the record.
export function ownSong(albums: readonly CloudAlbum[], song: Song): { album: CloudAlbum; track: CloudTrack | null } | null {
  const album = ownCopy(albums, song.album, song.artist);
  if (!album) return null;
  const wanted = fold(song.title);
  return { album, track: album.tracks.find((track) => fold(track.title ?? '') === wanted) ?? null };
}
