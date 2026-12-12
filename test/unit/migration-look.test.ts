import { describe, expect, it } from 'vitest';

import { BRAND_LOGOS } from '../../src/design/brand-marks.generated';
import { coverKey } from '../../src/library/art-key';
import { headOf, landedSpellings, lookOf, selectedOf } from '../../src/migration/look';
import type { SourceKind } from '../../src/migration/model';

// The same values as the desktop's MigrationLookTests, so the two windows look the same.

describe('the look of each app', () => {
  it('gives each app an accent of the rpm palette', () => {
    const accents: [SourceKind, [number, number, number]][] = [
      ['musicbee', [0xef, 0xaf, 0x12]],
      ['itunes', [0xea, 0x15, 0x4e]],
      ['jellyfin', [0xac, 0x52, 0x8d]],
      ['plex', [0xef, 0xaf, 0x12]],
      ['navidrome', [0x47, 0x50, 0xae]],
      ['ibroadcast', [0x03, 0x71, 0xd0]],
      ['playlistfiles', [0xcc, 0x6e, 0x11]],
    ];
    for (const [kind, accent] of accents) expect(lookOf(kind).accent, kind).toEqual(accent);
  });

  it('draws every app with its own logo, and playlist files with none', () => {
    for (const kind of ['musicbee', 'itunes', 'jellyfin', 'plex', 'navidrome', 'ibroadcast'] as const) {
      const mark = lookOf(kind).mark;
      expect(mark && mark in BRAND_LOGOS, kind).toBe(true);
    }
    expect(lookOf('playlistfiles').mark).toBeNull();
  });

  it('tints the band with the accent, fading to nothing at the right', () => {
    expect(headOf(lookOf('jellyfin'))).toBe('linear-gradient(90deg, rgb(172 82 141 / 0.48), rgb(172 82 141 / 0.16) 55%, rgb(172 82 141 / 0))');
  });

  it('marks the chosen option with the accent at about a quarter', () => {
    expect(selectedOf(lookOf('navidrome'))).toBe('rgb(71 80 174 / 0.26)');
  });
});

describe('the cover of a landed album', () => {
  it('is looked for under the album artist and under the artist of the track', async () => {
    const keys = await landedSpellings({ key: 'k', title: 'Aquemini', artist: 'Various Artists', trackArtist: 'OutKast' });
    expect(keys).toEqual([await coverKey('Various Artists', 'Aquemini'), await coverKey('OutKast', 'Aquemini')]);
  });

  it('is looked for once when the two artists are the same', async () => {
    const keys = await landedSpellings({ key: 'k', title: 'Aquemini', artist: 'OutKast', trackArtist: 'OutKast' });
    expect(keys).toEqual([await coverKey('OutKast', 'Aquemini')]);
  });
});
