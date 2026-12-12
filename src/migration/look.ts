// The look of a source app in the import window. accent is a colour of the rpm palette: the window uses it
// where rpm uses its accent, which is the tint over the vinyl band, the focused field, the chosen place to import
// to and the current step. Everything else keeps rpm's own look. The app's own colours stay in its logo: mark
// names its shapes in brand-marks.generated.ts, or is null for playlist files, which have no app.
// The desktop uses the same values (RPM.Desktop/Presentation/Dialogs/MigrationLook.cs); change both.

import type { BRAND_LOGOS } from '../design/brand-marks.generated';
import { accents, type Rgb } from '../design/palette.generated';
import { coverKey } from '../library/art-key';
import type { SourceKind } from './model';
import type { LandedAlbum } from './run';

export type BrandName = keyof typeof BRAND_LOGOS;

export interface MigrationLook {
  accent: Rgb;
  mark: BrandName | null;
}

// iBroadcast's own mark is grey, so its accent is a blue of the palette.
const LOOKS: Record<SourceKind, { accent: string; mark: BrandName | null }> = {
  musicbee: { accent: 'Gold', mark: 'musicbee' },
  itunes: { accent: 'Crimson', mark: 'itunes' },
  jellyfin: { accent: 'Magenta', mark: 'jellyfin' },
  plex: { accent: 'Gold', mark: 'plex' },
  navidrome: { accent: 'Indigo', mark: 'navidrome' },
  ibroadcast: { accent: 'Azure', mark: 'ibroadcast' },
  playlistfiles: { accent: 'Rust', mark: null },
};

export function lookOf(kind: SourceKind): MigrationLook {
  const { accent, mark } = LOOKS[kind];
  return { accent: accents.find((entry) => entry.name === accent)!.base, mark };
}

export const rgba = ([r, g, b]: Rgb, alpha: number) => `rgb(${r} ${g} ${b} / ${alpha})`;

// The gradient laid over the vinyl band: the accent at the left, fading to nothing.
export const headOf = (look: MigrationLook) =>
  `linear-gradient(90deg, ${rgba(look.accent, 0.48)}, ${rgba(look.accent, 0.16)} 55%, ${rgba(look.accent, 0)})`;

// The background of the chosen option and of the current step.
export const selectedOf = (look: MigrationLook) => rgba(look.accent, 0.26);

// The keys a landed album's cover can be stored under: by its album artist, and by the artist of the track that
// landed (as coverSpellings reads a track).
export async function landedSpellings(album: LandedAlbum): Promise<string[]> {
  const keys = [await coverKey(album.artist, album.title), await coverKey(album.trackArtist, album.title)];
  return [...new Set(keys)];
}
