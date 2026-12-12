// What the report shows at the end of an import. Every track the source listed is in one of the counts, and
// every track that was not imported is listed with its reason. What came along is counted over the tracks that
// are in rpm, and arrived is the run's last list of landed albums. The desktop builds the same report
// (RPM.Core/Migration/MigrationReport.cs).

import { libraryFacts, type LibraryFacts } from './facts';
import type { SourceLibrary, SourceSkip } from './model';
import type { MigrationRecord, PlaylistOutcome } from './record';
import type { LandedAlbum } from './run';

export interface MigrationReport {
  label: string;
  counts: ReturnType<MigrationRecord['counts']>;
  notImported: { sourceId: string; what: string; reasonKey: string; detail: string | null }[];
  lowerQuality: string[];
  playlists: PlaylistOutcome[];
  skipped: SourceSkip[];
  cameAlong: LibraryFacts;
  arrived: LandedAlbum[];
}

// The track as a person names it.
const what = (artist: string, title: string) => (artist ? `${artist} - ${title}` : title);

export function migrationReport(library: SourceLibrary, record: MigrationRecord, label: string, arrived: LandedAlbum[]): MigrationReport {
  const bySource = new Map(library.tracks.map((t) => [t.sourceId, t]));
  return {
    label,
    counts: record.counts(),
    // A track not imported that can still be tried again is waiting, not given up on.
    notImported: record.rows('notimported').filter((r) => record.through(r.sourceId)).map((r) => {
      const track = bySource.get(r.sourceId);
      return { sourceId: r.sourceId, what: track ? what(track.artist, track.title) : r.sourceId, reasonKey: r.reason ?? 'Migration_ReasonReadFailed', detail: r.detail };
    }),
    lowerQuality: record.rows('already').filter((r) => r.reason === 'Migration_ReasonLowerQualityInRpm' && r.detail).map((r) => r.detail!),
    playlists: record.playlistOutcomes,
    skipped: library.skipped,
    cameAlong: libraryFacts(library, new Set(record.trackIds().keys())),
    arrived,
  };
}
