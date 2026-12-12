import { describe, expect, it } from 'vitest';

import { libraryFacts } from '../../src/migration/facts';
import type { SourceLibrary, SourcePlaylist, SourceTrack } from '../../src/migration/model';

// The desktop has the same cases (RPM.Core.Tests/Migration/LibraryFactsTests.cs).

function track(id: string, artist: string, album: string, extra: Partial<SourceTrack> & { path?: string } = {}): SourceTrack {
  const { path = '/m/a.flac', ...rest } = extra;
  return {
    sourceId: id, file: { kind: 'local', path }, title: `Title ${id}`, artist, album, albumArtist: '',
    trackNumber: 1, discNumber: 1, year: 0, genre: '', durationSeconds: 60, sizeBytes: 1000, rating: 0, favorite: false, plays: 0, lastPlayed: null, added: null, ...rest,
  };
}

const list = (name: string, folder: string[], smart = false, trackIds: string[] = []): SourcePlaylist =>
  ({ sourceId: name, name, folder, smart, trackIds, unresolved: [] });

const library = (tracks: SourceTrack[], playlists: SourcePlaylist[] = []): SourceLibrary =>
  ({ kind: 'itunes', libraryId: 'x', name: 'iTunes', tracks, playlists, skipped: [] });

describe('the facts of a library', () => {
  it('counts tracks, albums, artists, time and size', () => {
    const facts = libraryFacts(library([
      track('1', 'OutKast', 'Aquemini', { durationSeconds: 100, sizeBytes: 10 }),
      track('2', 'outkast ', 'AQUEMINI', { durationSeconds: 200, sizeBytes: 20 }),
      track('3', 'Guest', 'Aquemini', { albumArtist: 'OutKast', durationSeconds: 300, sizeBytes: 30 }),
      track('4', 'DJ Shadow', 'Endtroducing', { durationSeconds: 400, sizeBytes: 40 }),
      track('5', 'DJ Shadow', ' ', { durationSeconds: 500, sizeBytes: 50 }),
      track('6', '', '', { durationSeconds: 600, sizeBytes: 60 }),
    ]));

    expect(facts.tracks).toBe(6);
    // A blank album is not an album; a guest is counted under the album artist.
    expect(facts.albums).toBe(2);
    // A blank artist is not an artist; spellings that differ in case and spaces are one.
    expect(facts.artists).toBe(3);
    expect(facts.seconds).toBe(2100);
    expect(facts.bytes).toBe(210);
  });

  it('names the three most common formats in capitals, equal counts in name order', () => {
    const facts = libraryFacts(library(['/m/1.flac', '/m/2.FLAC', '/m/3.mp3', '/m/4.mp3', '/m/5.mp3', '/m/6.ogg', '/m/7.m4a', '/m/8'].map((path, i) => track(`${i}`, 'A', 'x', { path }))));
    expect(facts.formats).toEqual(['MP3', 'FLAC', 'M4A']);
  });

  it('reads the format of a file on a server from its extension', () => {
    const facts = libraryFacts(library([{ ...track('1', 'A', 'x'), file: { kind: 'remote', key: 'k', extension: '.opus', size: 5 } }]));
    expect(facts.formats).toEqual(['OPUS']);
  });

  it('counts what comes along', () => {
    const facts = libraryFacts(library(
      [
        track('1', 'A', 'x', { rating: 8, plays: 3, lastPlayed: new Date('2020-01-01') }),
        track('2', 'A', 'x', { favorite: true, plays: 4, added: new Date('2010-01-01') }),
        track('3', 'A', 'x', { rating: 2, favorite: true, added: new Date('2015-01-01') }),
      ],
      [list('Mix', []), list('Party', ['Parties'])],
    ));
    expect([facts.rated, facts.favourites, facts.plays, facts.lastPlayed, facts.added, facts.playlists]).toEqual([2, 2, 7, 1, 2, 2]);
  });

  it('lists the most played artists when the library has plays', () => {
    const facts = libraryFacts(library([
      track('1', 'OutKast', 'x', { plays: 10 }),
      track('2', 'outkast', 'x', { plays: 5 }),
      track('3', 'DJ Shadow', 'y', { plays: 20 }),
      track('4', 'Many Tracks', 'z'),
      track('5', 'Many Tracks', 'z'),
      track('6', 'Many Tracks', 'z'),
      track('7', '', 'z', { plays: 99 }),
    ]));
    expect(facts.topByPlays).toBe(true);
    // An artist with no plays is not among the most played, and a blank artist is no one.
    expect(facts.topArtists).toEqual([{ name: 'DJ Shadow', tracks: 1, plays: 20 }, { name: 'OutKast', tracks: 2, plays: 15 }]);
  });

  it('lists the artists with the most tracks when the library has no plays', () => {
    const facts = libraryFacts(library(['B', 'B', 'A', 'A', 'C', 'D', 'E', 'F'].map((artist, i) => track(`${i}`, artist, 'x'))));
    expect(facts.topByPlays).toBe(false);
    // Five at most; equal counts in name order.
    expect(facts.topArtists.map((a) => a.name)).toEqual(['A', 'B', 'C', 'D', 'E']);
    expect(facts.topArtists[0]!.tracks).toBe(2);
  });

  it('counts tracks by decade, with the decades between as empty columns', () => {
    const facts = libraryFacts(library([1969, 1994, 1999, 0, 1066].map((year, i) => track(`${i}`, 'A', 'x', { year }))));
    expect(facts.decades).toEqual([{ decade: 1960, tracks: 1 }, { decade: 1970, tracks: 0 }, { decade: 1980, tracks: 0 }, { decade: 1990, tracks: 2 }]);
  });

  it('has no decades for a library without years', () => {
    expect(libraryFacts(library([track('1', 'A', 'x')])).decades).toEqual([]);
  });

  it('puts the playlists in their folders in the order they came', () => {
    const facts = libraryFacts(library(
      [track('1', 'A', 'x')],
      [list('Warm-up', ['Parties'], false, ['1', '1']), list('Sunday', []), list('Five stars', ['Parties', 'Smart'], true), list('After midnight', ['Parties'])],
    ));
    const root = facts.playlistFolders;
    expect(root.playlists.map((p) => p.name)).toEqual(['Sunday']);
    expect(root.folders).toHaveLength(1);
    const parties = root.folders[0]!;
    expect(parties.name).toBe('Parties');
    expect(parties.playlists.map((p) => p.name)).toEqual(['Warm-up', 'After midnight']);
    expect(parties.playlists[0]!.trackIds).toHaveLength(2);
    expect(parties.folders[0]!.playlists[0]!.smart).toBe(true);
    // The count of a folder takes in the folders inside it.
    expect(parties.count).toBe(3);
    expect(root.count).toBe(4);
  });

  it('counts only the tracks asked for', () => {
    const lib = library([track('1', 'A', 'x', { rating: 8, plays: 3 }), track('2', 'B', 'y', { favorite: true, plays: 4 })]);
    const facts = libraryFacts(lib, new Set(['2']));
    expect([facts.tracks, facts.rated, facts.favourites, facts.plays]).toEqual([1, 0, 1, 4]);
    expect(facts.topArtists.map((a) => a.name)).toEqual(['B']);
  });
});
