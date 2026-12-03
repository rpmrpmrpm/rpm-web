import { describe, expect, it } from 'vitest';

import type { CloudTrack } from '../../src/api/wire';
import type { CloudAlbum } from '../../src/library/albums';
import { linesOf, ownSong, recommendOfAlbum, recommendOfTrack } from '../../src/social/recommend-of';

const track = (title: string | null, over: Partial<CloudTrack> = {}): CloudTrack =>
  ({ rpmId: title ?? 'x', title, artist: 'Manu Chao', album: 'Clandestino', tags: { albumArtist: 'Album Artist' }, ...over }) as CloudTrack;

const record = (tracks: CloudTrack[], over: Partial<CloudAlbum> = {}): CloudAlbum => ({ key: 'k', album: 'Clandestino', artist: 'Manu Chao', tracks, addedAt: 1, year: 1998, ...over });

describe('what can be recommended', () => {
  it('names a song by its artist, else the album artist, and needs a title', () => {
    expect(recommendOfTrack(track('Bongo Bong'))).toEqual({ kind: 'song', song: { artist: 'Manu Chao', title: 'Bongo Bong', album: 'Clandestino' } });
    expect(recommendOfTrack(track('Bongo Bong', { artist: null }))).toMatchObject({ song: { artist: 'Album Artist' } });
    expect(recommendOfTrack(track(null))).toBeNull();
  });

  it('names a record by its artist, title and year, and needs a title', () => {
    expect(recommendOfAlbum(record([]))).toEqual({ kind: 'album', album: { artist: 'Manu Chao', title: 'Clandestino', year: 1998, albumId: null, albumKey: null } });
    expect(recommendOfAlbum(record([], { album: '' }))).toBeNull();
  });

  it('draws a song as title, artist and album; a record as title, artist and year; a station as name and country', () => {
    expect(linesOf({ kind: 'song', song: { artist: 'A', title: 'T', album: 'R' } })).toEqual(['T', 'A', 'R']);
    expect(linesOf({ kind: 'album', album: { artist: 'A', title: 'R', year: 0, albumId: null, albumKey: null } })).toEqual(['R', 'A', '']);
    expect(linesOf({ kind: 'album', album: { artist: 'A', title: 'R', year: 1998, albumId: null, albumKey: null } })).toEqual(['R', 'A', '1998']);
  });

  it('finds the reader\'s own copy of a song: the track on that record, else the record', () => {
    const bongo = track('Bongo Bong');
    const albums = [record([track('Clandestino'), bongo])];
    expect(ownSong(albums, { artist: 'manu chao', title: ' bongo bong ', album: 'CLANDESTINO' })).toEqual({ album: albums[0], track: bongo });
    expect(ownSong(albums, { artist: 'Manu Chao', title: 'Other', album: 'Clandestino' })).toEqual({ album: albums[0], track: null });
    expect(ownSong(albums, { artist: 'Manu Chao', title: 'Other', album: '' })).toBeNull();
    expect(ownSong(albums, { artist: 'Manu Chao', title: 'Bongo Bong', album: 'Esperanza' })).toBeNull();
  });
});
