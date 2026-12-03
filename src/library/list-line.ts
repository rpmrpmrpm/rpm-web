// The line under a list's name on the wall of playlists, where a record shows its artist. It says what kind of row
// it is. The desktop (ListLine, ListLineText), the iPhone (PlaylistRow.byline) and the Android walls say the same:
//
// - A folder says that it is a folder.
// - A list somebody made names the person whose collection is shown, or says only that it is a playlist.
// - A mood list names the genre it is cut to. A list across every genre (a whole mood, a decade, or a mood in a
//   decade) says that it is a mood list.
// - Every other list is made from listening. Its name already says what it is, so the line says how much it holds.

import { text } from '../strings/loc';
import { matchGenre } from './genres';

export type ListLine =
  | { kind: 'folder' }
  | { kind: 'playlist'; owner: string | null }
  | { kind: 'genre'; genre: string }
  | { kind: 'mood' }
  | { kind: 'holding' };

export const MADE_BY_NOBODY_KNOWN: ListLine = { kind: 'playlist', owner: null };

// The desktop's SmartPlaylists.Moods. A kind added there is a list made from listening here until it is added.
const MOOD_KINDS: ReadonlySet<string> = new Set([
  'Calm',
  'Energetic',
  'Danceable',
  'Focus',
  'Sleep',
  'Melancholy',
  'Happy',
  'Angry',
  'Romantic',
  'Zen',
  'NewYearsEve',
  'Christmas',
  'Classical',
]);

// What a generated list is: its kind, and the genre and decade it is cut to.
export interface Cut {
  kind: string;
  genre?: string | null;
  decade?: number;
}

// The line under one list. generated: the list the desktop made, or null for a list somebody made. owner: the name
// of the person whose collection is shown, null or empty when it is not known.
export function lineOf(generated: Cut | null, owner: string | null): ListLine {
  if (!generated) {
    const name = owner?.trim();
    return name ? { kind: 'playlist', owner: name } : MADE_BY_NOBODY_KNOWN;
  }
  if (!MOOD_KINDS.has(generated.kind) && !((generated.decade ?? 0) > 0)) return { kind: 'holding' };
  const genre = generated.genre?.trim();
  // The genres wall's name for it, so the list and the wall call the same music by the same name.
  if (genre) return { kind: 'genre', genre: matchGenre(genre) ?? genre };
  return { kind: 'mood' };
}

// The words for a line. holding is asked only for a list made from listening, because only that line needs the
// list's songs.
export function lineWords(line: ListLine, holding: () => string): string {
  switch (line.kind) {
    case 'folder':
      return text('Playlists_RowFolder');
    case 'playlist':
      return line.owner ? text('Playlists_RowBy', line.owner) : text('Home_QuickPlaylist');
    case 'genre':
      return line.genre;
    case 'mood':
      return text('Playlists_RowMood');
    case 'holding':
      return holding();
  }
}

// How much a list holds: "24 songs  ·  1 hour, 32 minutes". The length is left out under a whole minute. Seconds
// are rounded before they are counted in minutes, as on the desktop.
export function holding(songs: number, seconds: number): string {
  const said = songs === 1 ? text('Stats_SongsOne') : text('Stats_Songs', songs);
  const minutes = Math.floor(Math.round(Math.max(0, seconds)) / 60);
  if (minutes <= 0) return said;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  const length =
    hours < 1
      ? minutes === 1
        ? text('Rpm_Playlists_LenMinuteOne')
        : text('Playlists_LenMinutes', minutes)
      : hours === 1
        ? text('Rpm_Playlists_LenHourOne', rest)
        : text('Playlists_LenHours', hours, rest);
  return `${said}  ·  ${length}`;
}
