// rpm's own records have ids that start with "rpm-" (any case). Such an id names an entry in rpm's database, not in
// MusicBrainz, so it never goes into a field named for MusicBrainz: a computer that restores the track writes those
// fields into the file's MusicBrainz tags. The API sends such ids only to an app that says it understands them
// (ENTRIES_HEADER in http.ts).

const MUSICBRAINZ_FIELDS = ['MusicBrainzRecordingId', 'MusicBrainzArtistId', 'MusicBrainzReleaseId', 'MusicBrainzReleaseGroupId', 'MusicBrainzReleaseArtistId'];

export const isRpm = (id: unknown): boolean => typeof id === 'string' && id.trim().toLowerCase().startsWith('rpm-');

// The id when it may stand in a MusicBrainz field, otherwise null.
export const musicBrainzOnly = (id: string | null | undefined): string | null => (id && !isRpm(id) ? id : null);

// The tags with every MusicBrainz field that holds an rpm id left out, as a field with no value is.
export function withoutRpmIds<T extends Record<string, unknown>>(tags: T): T {
  const kept: Record<string, unknown> = { ...tags };
  for (const field of MUSICBRAINZ_FIELDS) if (isRpm(kept[field])) delete kept[field];
  return kept as T;
}
