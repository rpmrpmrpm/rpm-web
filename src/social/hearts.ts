// The reader's hearts as the Favourites tab of their page is sent them (Community.sendFavorites): a song by its
// artist, title and album, a record by its artist, title and year. The names are the ones the collection shows, so
// the page and the desktop's copy of it agree.

import type { FavoriteChange } from '../api/community';
import type { CloudTrack } from '../api/wire';
import type { CloudAlbum } from '../library/albums';
import type { Heart, Mark } from '../library/favorites';

const UNIX_EPOCH_SECONDS = 62_135_596_800;

// A favourite's stamp in .NET ticks as Unix ms; now when the stamp is not known.
const millisOf = (ticks: number, now: number): number => (ticks > 0 ? Math.round((ticks / 10_000_000 - UNIX_EPOCH_SECONDS) * 1000) : now);

function songChange(track: CloudTrack, on: boolean, at: number, now: number): FavoriteChange | null {
  if (!track.title) return null;
  const artist = track.artist || track.tags?.albumArtist || '';
  return { kind: 'song', on, changedAt: now, addedAt: on ? millisOf(at, now) : 0, artist, title: track.title, album: track.album ?? '', year: 0 };
}

// A record's heart carries no stamp of its own, so it counts as hearted now.
function albumChange(album: CloudAlbum, on: boolean, now: number): FavoriteChange | null {
  if (!album.album) return null;
  return { kind: 'album', on, changedAt: now, addedAt: on ? now : 0, artist: album.artist, title: album.album, year: album.year };
}

// A heart changed here; null for one the page cannot name.
export const changeOfHeart = (heart: Heart, now: number): FavoriteChange | null =>
  heart.kind === 'song' ? songChange(heart.track, heart.on, heart.at, now) : albumChange(heart.album, heart.on, now);

// Every heart the collection holds, turned on: the first publish. markOf is the song's mark, markedAlbums the keys of
// the hearted records.
export async function everyHeart(
  albums: readonly CloudAlbum[],
  markOf: (track: CloudTrack) => Mark,
  markedAlbums: (albums: readonly CloudAlbum[]) => Promise<Set<string>>,
  now: number,
): Promise<FavoriteChange[]> {
  const changes: FavoriteChange[] = [];
  for (const album of albums)
    for (const track of album.tracks) {
      const mark = markOf(track);
      if (!mark.on) continue;
      const change = songChange(track, true, mark.at, now);
      if (change) changes.push(change);
    }
  const marked = await markedAlbums(albums);
  for (const album of albums) {
    if (!marked.has(album.key)) continue;
    const change = albumChange(album, true, now);
    if (change) changes.push(change);
  }
  return changes;
}
