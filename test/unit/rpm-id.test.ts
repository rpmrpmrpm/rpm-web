import { describe, expect, it } from 'vitest';
import { rpmIdOf } from '../../src/import/rpm-id';

const ID = '0f8fad5b-d9cb-469f-a165-70867728950e';
const bytes = (text: string) => new TextEncoder().encode(text);

describe('rpmIdOf', () => {
  it('reads the id the desktop app writes in each tag format', () => {
    expect(rpmIdOf({ 'ID3v2.3': [{ id: 'UFID', value: { owner_identifier: 'com.rpm.id', identifier: bytes(ID) } }] })).toBe(ID);
    expect(rpmIdOf({ iTunes: [{ id: '----:com.rpm.id:id', value: ID }] })).toBe(ID);
    expect(rpmIdOf({ vorbis: [{ id: 'RPM_ID', value: ID }] })).toBe(ID);
    expect(rpmIdOf({ APEv2: [{ id: 'RPM_ID', value: ID }] })).toBe(ID);
    expect(rpmIdOf({ asf: [{ id: 'RPM_ID', value: ID }] })).toBe(ID);
  });

  it('reads the id from a user text frame', () => {
    expect(rpmIdOf({ 'ID3v2.4': [{ id: 'TXXX:RPM_ID', value: ID }] })).toBe(ID);
  });

  it('leaves out a unique file id of another owner', () => {
    expect(rpmIdOf({ 'ID3v2.3': [{ id: 'UFID', value: { owner_identifier: 'http://musicbrainz.org', identifier: bytes(ID) } }] })).toBeNull();
  });

  it('is null for a file with no id', () => {
    expect(rpmIdOf({ 'ID3v2.3': [{ id: 'TIT2', value: 'Title' }] })).toBeNull();
    expect(rpmIdOf({})).toBeNull();
  });
});
