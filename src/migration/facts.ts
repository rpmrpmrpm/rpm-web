// What the import window shows about a library: how big it is, what comes along with the tracks, who is
// played most, the playlists in their folders, and the years of the music. Everything is counted from what
// the reader found; nothing is read again. The desktop counts the same way (RPM.Core/Migration/LibraryFacts.cs);
// change both.

import type { SourceFile, SourceLibrary, SourcePlaylist, SourceTrack } from './model';

export interface ArtistTally {
  name: string;
  tracks: number;
  plays: number;
}

// How many tracks are from the ten years that start at decade (1990 for the nineties).
export interface DecadeTally {
  decade: number;
  tracks: number;
}

// A playlist folder of the other app, with the folders and playlists directly in it, in the order the other
// app gave them. The top of the tree has no name. count takes in the playlists of the folders inside it.
export interface PlaylistFolder {
  name: string;
  folders: PlaylistFolder[];
  playlists: SourcePlaylist[];
  count: number;
}

export interface LibraryFacts {
  tracks: number;
  albums: number;
  artists: number;
  seconds: number;
  bytes: number;
  formats: string[];
  rated: number;
  favourites: number;
  plays: number;
  lastPlayed: number; // tracks with a date last played
  added: number; // tracks with a date added
  playlists: number;
  topArtists: ArtistTally[];
  topByPlays: boolean;
  decades: DecadeTally[];
  playlistFolders: PlaylistFolder;
}

const FORMATS_SHOWN = 3;
const ARTISTS_SHOWN = 5;
// A year before this is a mistake in the tags, not a recording.
const FIRST_YEAR = 1900;

const key = (value: string) => value.trim().toLowerCase();
const blank = (value: string) => value.trim().length === 0;
// Code unit order, as the desktop's ordinal order.
const byName = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

// The file's extension in capitals, without the dot, or '' when it has none.
function format(file: SourceFile): string {
  const extension = file.kind === 'remote' ? file.extension : (/\.[^./\\]*$/.exec(file.path)?.[0] ?? '');
  return extension.replace(/^\.+/, '').toUpperCase();
}

// The facts of the library, or of the tracks in only (such as the tracks that are in rpm after an import).
// The playlists are always the library's.
export function libraryFacts(library: SourceLibrary, only?: ReadonlySet<string>): LibraryFacts {
  const tracks: SourceTrack[] = only ? library.tracks.filter((t) => only.has(t.sourceId)) : library.tracks;
  const albums = new Set<string>();
  const artists = new Map<string, ArtistTally>();
  const formats = new Map<string, number>();
  const decades = new Map<number, number>();
  let seconds = 0;
  let bytes = 0;
  let plays = 0;
  let rated = 0;
  let favourites = 0;
  let lastPlayed = 0;
  let added = 0;

  for (const track of tracks) {
    seconds += track.durationSeconds;
    bytes += track.sizeBytes;
    plays += track.plays;
    if (track.rating > 0) rated++;
    if (track.favorite) favourites++;
    if (track.lastPlayed) lastPlayed++;
    if (track.added) added++;

    const album = key(track.album);
    if (album) albums.add(`${key(blank(track.albumArtist) ? track.artist : track.albumArtist)}|${album}`);

    const artist = key(track.artist);
    if (artist) {
      const seen = artists.get(artist) ?? { name: track.artist.trim(), tracks: 0, plays: 0 };
      artists.set(artist, { name: seen.name, tracks: seen.tracks + 1, plays: seen.plays + track.plays });
    }

    const kind = format(track.file);
    if (kind) formats.set(kind, (formats.get(kind) ?? 0) + 1);

    if (track.year >= FIRST_YEAR) {
      const decade = Math.floor(track.year / 10) * 10;
      decades.set(decade, (decades.get(decade) ?? 0) + 1);
    }
  }

  const topByPlays = plays > 0;
  const topArtists = [...artists.values()]
    .filter((a) => !topByPlays || a.plays > 0)
    .sort((a, b) => (topByPlays ? b.plays - a.plays : b.tracks - a.tracks) || b.tracks - a.tracks || byName(a.name, b.name))
    .slice(0, ARTISTS_SHOWN);

  return {
    tracks: tracks.length,
    albums: albums.size,
    artists: artists.size,
    seconds,
    bytes,
    formats: [...formats].sort((a, b) => b[1] - a[1] || byName(a[0], b[0])).slice(0, FORMATS_SHOWN).map(([name]) => name),
    rated,
    favourites,
    plays,
    lastPlayed,
    added,
    playlists: library.playlists.length,
    topArtists,
    topByPlays,
    decades: columns(decades),
    playlistFolders: tree(library.playlists),
  };
}

// Every decade from the first to the last with music, so a chart of them has no holes.
function columns(decades: Map<number, number>): DecadeTally[] {
  if (decades.size === 0) return [];
  const first = Math.min(...decades.keys());
  const last = Math.max(...decades.keys());
  const out: DecadeTally[] = [];
  for (let decade = first; decade <= last; decade += 10) out.push({ decade, tracks: decades.get(decade) ?? 0 });
  return out;
}

// Folders of the same name in one folder are one folder.
function tree(playlists: readonly SourcePlaylist[]): PlaylistFolder {
  type Node = { name: string; folders: Node[]; playlists: SourcePlaylist[] };
  const root: Node = { name: '', folders: [], playlists: [] };
  for (const playlist of playlists) {
    let node = root;
    for (const name of playlist.folder) {
      let child = node.folders.find((f) => f.name === name);
      if (!child) {
        child = { name, folders: [], playlists: [] };
        node.folders.push(child);
      }
      node = child;
    }
    node.playlists.push(playlist);
  }
  const freeze = (node: Node): PlaylistFolder => {
    const folders = node.folders.map(freeze);
    return { name: node.name, folders, playlists: node.playlists, count: node.playlists.length + folders.reduce((sum, f) => sum + f.count, 0) };
  };
  return freeze(root);
}
