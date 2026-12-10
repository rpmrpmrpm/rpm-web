import { describe, expect, it } from 'vitest';

import type { CloudTrack } from '../../src/api/wire';
import type { CloudAlbum } from '../../src/library/albums';
import { utcTicks } from '../../src/library/favorites';
import { changeOfHeart, everyHeart } from '../../src/social/hearts';

const NOW = 1_800_000_000_000;

const song = (rpmId: string, over: Partial<CloudTrack> = {}, at = 0): CloudTrack => ({
  rpmId,
  sha256: 's',
  relativePath: null,
  originalSize: 1,
  title: `T ${rpmId}`,
  artist: 'Manu Chao',
  album: 'Clandestino',
  addedAt: 1,
  updatedAt: 1,
  tags: { albumArtist: 'Album Artist', favorite: at > 0, favoritedAt: at },
  source: 'blob',
  provider: null,
  state: 'available',
  ...over,
});

const record = (tracks: CloudTrack[], over: Partial<CloudAlbum> = {}): CloudAlbum => ({ key: 'k', album: 'Clandestino', artist: 'Manu Chao', tracks, addedAt: 1, year: 1998, ...over });

describe('a heart as the profile page is sent it', () => {
  it('names a song by its artist, title and album, hearted at its own stamp', () => {
    const at = utcTicks(NOW - 5000);
    expect(changeOfHeart({ kind: 'song', track: song('a'), on: true, at }, NOW)).toEqual({
      kind: 'song',
      on: true,
      changedAt: NOW,
      addedAt: NOW - 5000,
      artist: 'Manu Chao',
      title: 'T a',
      album: 'Clandestino',
      year: 0,
    });
  });

  it('takes the album artist for a song without an artist, and sends no time for a heart taken away', () => {
    const change = changeOfHeart({ kind: 'song', track: song('a', { artist: null }), on: false, at: 0 }, NOW);
    expect(change).toMatchObject({ artist: 'Album Artist', on: false, addedAt: 0 });
  });

  it('sends nothing for a song without a title, or a record without a name', () => {
    expect(changeOfHeart({ kind: 'song', track: song('a', { title: null }), on: true, at: 0 }, NOW)).toBeNull();
    expect(changeOfHeart({ kind: 'album', album: record([], { album: '' }), on: true }, NOW)).toBeNull();
  });

  it('names a record by its artist, title and year, hearted now', () => {
    expect(changeOfHeart({ kind: 'album', album: record([]), on: true }, NOW)).toEqual({
      kind: 'album',
      on: true,
      changedAt: NOW,
      addedAt: NOW,
      artist: 'Manu Chao',
      title: 'Clandestino',
      year: 1998,
    });
  });
});

describe('every heart in the collection', () => {
  it('is each marked song and each marked record, turned on', async () => {
    const at = utcTicks(NOW - 1000);
    const albums = [record([song('a', {}, at), song('b')]), record([song('c')], { key: 'k2', album: 'Next' })];
    const changes = await everyHeart(
      albums,
      (track) => (track.rpmId === 'a' ? { on: true, at } : { on: false, at: 0 }),
      async () => new Set(['k2']),
      NOW,
    );
    expect(changes.map((change) => `${change.kind} ${change.title} ${change.addedAt}`)).toEqual([`song T a ${NOW - 1000}`, `album Next ${NOW}`]);
  });
});
