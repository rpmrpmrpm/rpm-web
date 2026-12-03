import { beforeAll, describe, expect, it } from 'vitest';

import { holding, lineOf, lineWords, MADE_BY_NOBODY_KNOWN } from '../../src/library/list-line';
import { loadStrings } from '../../src/strings/loc';

beforeAll(() => loadStrings('en'));

describe('the line under a list on the wall', () => {
  it('names the person whose collection it is under a list somebody made, or says only that it is a playlist', () => {
    expect(lineOf(null, 'Ann')).toEqual({ kind: 'playlist', owner: 'Ann' });
    expect(lineOf(null, '  ')).toEqual(MADE_BY_NOBODY_KNOWN);
    expect(lineOf(null, null)).toEqual(MADE_BY_NOBODY_KNOWN);
  });

  it('names the genre a mood list is cut to, as the genres wall names it', () => {
    expect(lineOf({ kind: 'Calm', genre: 'jazz' }, 'Ann')).toEqual({ kind: 'genre', genre: 'Jazz' });
    expect(lineOf({ kind: 'Calm', genre: ' Zzyzx Tapes ' }, 'Ann')).toEqual({ kind: 'genre', genre: 'Zzyzx Tapes' });
  });

  it('says a whole mood, a decade and a mood in a decade are mood lists', () => {
    expect(lineOf({ kind: 'Energetic' }, null)).toEqual({ kind: 'mood' });
    expect(lineOf({ kind: 'Classical', genre: null }, null)).toEqual({ kind: 'mood' });
    expect(lineOf({ kind: 'Decade', decade: 1970 }, null)).toEqual({ kind: 'mood' });
    expect(lineOf({ kind: 'Calm', decade: 1990 }, null)).toEqual({ kind: 'mood' });
  });

  it('says how much a list made from listening holds, and so for a kind it does not know', () => {
    for (const kind of ['RightNow', 'MostPlayed', 'LateNight', 'KeepSkipping', 'favorites', 'SomethingNew']) expect(lineOf({ kind }, 'Ann')).toEqual({ kind: 'holding' });
  });

  it('writes each line in the words of the phones and the desktop', () => {
    const never = () => 'not asked';
    expect(lineWords({ kind: 'folder' }, never)).toBe('Folder');
    expect(lineWords({ kind: 'playlist', owner: 'Ann' }, never)).toBe('Playlist by Ann');
    expect(lineWords(MADE_BY_NOBODY_KNOWN, never)).toBe('Playlist');
    expect(lineWords({ kind: 'genre', genre: 'Jazz' }, never)).toBe('Jazz');
    expect(lineWords({ kind: 'mood' }, never)).toBe('Mood playlist');
    expect(lineWords({ kind: 'holding' }, () => '24 songs')).toBe('24 songs');
  });

  it('says how many songs and how long they play, leaving the length out when there is none', () => {
    expect(holding(1, 0)).toBe('1 song');
    expect(holding(24, 29)).toBe('24 songs');
    expect(holding(2, 89.6)).toBe('2 songs  ·  1 minute');
    expect(holding(9, 59 * 60)).toBe('9 songs  ·  59 minutes');
    expect(holding(24, 92 * 60)).toBe('24 songs  ·  1 hour, 32 minutes');
    expect(holding(80, 185 * 60 + 20)).toBe('80 songs  ·  3 hours, 5 minutes');
  });
});
