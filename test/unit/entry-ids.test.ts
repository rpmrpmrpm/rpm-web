// rpm's own ids ("rpm-...") never go into a field named for MusicBrainz, on any path that writes one. The desktop,
// iPhone and Android apps test the same rule.

import { describe, expect, it } from 'vitest';

import { isRpm, musicBrainzOnly, withoutRpmIds } from '../../src/api/entry-ids';
import type { CloudTrack } from '../../src/api/wire';
import { buildSidecar } from '../../src/import/importer';
import { ImportQueue } from '../../src/import/queue';
import type { ReleaseDetail } from '../../src/import/release';
import { mergeSidecar, pushFor } from '../../src/library/edit';

const MB = 'b1a9c0e9-d987-4042-ae91-78d6a3267d69';

describe('rpm ids', () => {
  it('are the ids that start with rpm-, whatever the case', () => {
    expect(isRpm('rpm-0f3c')).toBe(true);
    expect(isRpm(' RPM-0f3c ')).toBe(true);
    expect(isRpm(MB)).toBe(false);
    expect(isRpm(null)).toBe(false);
    expect(musicBrainzOnly('rpm-0f3c')).toBeNull();
    expect(musicBrainzOnly(MB)).toBe(MB);
  });

  it('are taken out of the MusicBrainz fields only', () => {
    expect(withoutRpmIds({ Title: 'rpm-1', MusicBrainzReleaseId: 'rpm-0f3c', MusicBrainzRecordingId: MB, MusicBrainzReleaseGroupId: 'RPM-77' })).toEqual({
      Title: 'rpm-1',
      MusicBrainzRecordingId: MB,
    });
  });
});

describe('no path writes an rpm id as a MusicBrainz id', () => {
  const queueOf = () => {
    const queue = new ImportQueue();
    const rows = queue.add([{ file: new File([new Uint8Array(4)], '1.flac'), path: 'A/1.flac' }]);
    rows[0]!.state = 'ready';
    return { queue, row: rows[0]! };
  };

  // A release from rpm's database: its own ids, and an act that is only in rpm's database.
  const detail: ReleaseDetail = {
    provider: 'rpm', id: 'rpm-rel', title: 'Album', artist: 'Band', year: 1998, originalYear: 0, country: null, format: null,
    tracks: [{ position: 1, discPosition: 1, disc: 1, title: 'One', artist: 'Band', lengthSeconds: 200, recordingId: 'rpm-rec', artistId: 'rpm-act' }],
    discCount: 1, artistSort: null, artistId: 'rpm-act', releaseGroupId: 'rpm-group', barcode: null, label: null, catalogNumber: null, genre: null, subgenre: null, coverUrl: null,
  };

  it('a fill from an rpm release, which leaves the file\'s own ids as they are', () => {
    const { queue, row } = queueOf();
    row.tags = { TrackNumber: 1, MusicBrainzReleaseId: MB };
    queue.applyFill(queue.fillFrom([row], detail), detail, true);
    expect(row.tags).toMatchObject({ Title: 'One', Album: 'Album', MusicBrainzReleaseId: MB });
    expect(JSON.stringify(row.tags)).not.toContain('rpm-');
  });

  it('the sidecar an import uploads', () => {
    const { row } = queueOf();
    row.tags = { Title: 'One', MusicBrainzReleaseId: 'rpm-rel', MusicBrainzRecordingId: MB };
    const sidecar = buildSidecar(row, 'id-1', 'A/1.flac', null);
    expect(sidecar).not.toHaveProperty('MusicBrainzReleaseId');
    expect(sidecar.MusicBrainzRecordingId).toBe(MB);
  });

  const track: CloudTrack = { rpmId: 'a', sha256: 's', relativePath: null, originalSize: 1, title: 'One', artist: 'Band', album: 'Album', addedAt: 1, updatedAt: 1, tags: { mbReleaseId: MB }, source: 'blob', provider: null, state: 'available' };

  // An rpm id typed over a MusicBrainz id is no id: the field is emptied, as the desktop's full overwrite does.
  it('an edit of the catalogue row', () => {
    const push = pushFor(track, { Title: 'One', Artist: 'Band', Album: 'Album', MusicBrainzReleaseId: 'rpm-rel' }, { on: false, at: 0 });
    expect(JSON.stringify(push)).not.toContain('rpm-rel');
    expect(push?.clear).toEqual(['mbReleaseId']);
  });

  it('an edit of the sidecar', () => {
    const merged = mergeSidecar({ Title: 'One', MusicBrainzReleaseId: MB }, { Title: 'One', MusicBrainzReleaseId: MB }, { Title: 'One', MusicBrainzReleaseId: 'rpm-rel' }, undefined);
    expect(merged.MusicBrainzReleaseId).toBeNull();
  });
});
