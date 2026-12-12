import { describe, expect, it } from 'vitest';

import { readTrack } from '../../src/api/wire';
import { deletable, tagsEditable } from '../../src/library/linked';
import { tidy, type MenuEntry } from '../../src/views/menu/entries';

const item = (label: string): MenuEntry => ({ label });

describe('a menu', () => {
  it('keeps a rule between two groups', () => {
    const entries = [item('a'), 'rule', item('b')] as MenuEntry[];
    expect(tidy(entries)).toEqual(entries);
  });

  it('takes a rule away with the group it stood beside', () => {
    expect(tidy(['rule', item('a'), 'rule', 'rule', item('b'), 'rule'])).toEqual([item('a'), 'rule', item('b')]);
  });

  it('is empty when there is nothing to offer', () => {
    expect(tidy(['rule', 'rule'])).toEqual([]);
  });
});

describe('delete', () => {
  it('a linked track has no delete entry', () => {
    const own = readTrack({ rpmId: 'own' });
    const linked = readTrack({ rpmId: 'linked', source: 'linked', provider: 'onedrive' });
    // The file of a linked track is in the person's own storage, so rpm never offers to delete it.
    expect(deletable([linked])).toEqual([]);
    expect(deletable([own, linked])).toEqual([own]);
  });
});

describe('the editors', () => {
  it('are offered for the tracks of rpm cloud', () => {
    expect(tagsEditable([readTrack({ rpmId: 'own' }), readTrack({ rpmId: 'other' })])).toBe(true);
  });

  it('are not offered when one of the tracks is in linked storage', () => {
    const own = readTrack({ rpmId: 'own' });
    const linked = readTrack({ rpmId: 'linked', source: 'linked', provider: 'dropbox' });
    // rpm only reads linked storage, and the tags of those tracks are not edited in rpm.
    expect(tagsEditable([linked])).toBe(false);
    expect(tagsEditable([own, linked])).toBe(false);
  });
});
