import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { ApiError } from '../../src/api/http';
import { durationSeconds, isExplicit, isLinked, readPage, readQuota, readStream, readTrack } from '../../src/api/wire';

const fixture = (name: string) => JSON.parse(readFileSync(new URL(`../fixtures/${name}`, import.meta.url), 'utf8'));

describe('the wire shapes', () => {
  it('reads a page of the real list', () => {
    const page = readPage(fixture('cloud-list.json'));
    expect(page.tracks.length).toBeGreaterThan(0);
    const track = page.tracks[0]!;
    expect(track.rpmId).toBe('072008a6-107f-4773-9de7-eec47e22c83f');
    expect(track.title).toBe('Aniron (I Desire)');
    expect(track.tags?.trackNumber).toBe(2);
    expect(durationSeconds(track)).toBeCloseTo(163.39, 1);
  });

  it('reads a row with nothing but an id, as an old row is', () => {
    const track = readTrack({ rpmId: 'abc' });
    expect(track).toMatchObject({ sha256: '', title: null, tags: null, addedAt: 0, updatedAt: 0 });
    expect(durationSeconds(track)).toBe(0);
  });

  it('reads a linked row', () => {
    const track = readTrack({ rpmId: 'l1', sha256: null, source: 'linked', provider: 'dropbox', state: 'needs-signin' });
    expect(track).toMatchObject({ sha256: '', source: 'linked', provider: 'dropbox', state: 'needs-signin' });
    expect(isLinked(track)).toBe(true);
    expect(readTrack({ rpmId: 'l2', source: 'linked', provider: 'onedrive', state: 'missing' }).state).toBe('missing');
  });

  it('an old row reads as blob and available', () => {
    const track = readTrack({ rpmId: 'abc' });
    expect(track).toMatchObject({ source: 'blob', provider: null, state: 'available' });
    expect(isLinked(track)).toBe(false);
    // A value this app does not know is read as the plain case, so the row stays on the wall.
    expect(readTrack({ rpmId: 'x', source: 'tape', state: 'resting' })).toMatchObject({ source: 'blob', state: 'available' });
  });

  it('stream keeps expiresInSeconds', () => {
    expect(readStream({ url: 'https://content.example/f', kilobits: 0, expiresInSeconds: 14400 }).expiresInSeconds).toBe(14400);
    expect(readStream({ url: 'https://x' }).expiresInSeconds).toBe(0);
  });

  it('stream keeps the file size of a linked track, and null when the API does not say', () => {
    expect(readStream({ url: 'https://content.example/f', sizeBytes: 14286405 }).sizeBytes).toBe(14286405);
    expect(readStream({ url: 'https://x', sizeBytes: null }).sizeBytes).toBeNull();
    expect(readStream({ url: 'https://x' }).sizeBytes).toBeNull();
    expect(readStream({ url: 'https://x', sizeBytes: 0 }).sizeBytes).toBeNull();
  });

  it('refuses a row with no id, because a row with no id cannot be played or listed', () => {
    expect(() => readTrack({ title: 'x' })).toThrow(ApiError);
  });

  it('does not read a broken answer as an empty library', () => {
    expect(() => readPage({ message: 'oops' })).toThrow(ApiError);
    expect(() => readQuota({})).toThrow(ApiError);
    expect(() => readStream({})).toThrow(ApiError);
  });

  it('reads the quota, free and tester', () => {
    expect(readQuota(fixture('cloud-quota.json'))).toMatchObject({ fileCount: 4210, tester: false });
    expect(readQuota(fixture('cloud-quota-tester.json')).quotaBytes).toBeGreaterThan(0);
  });

  it('shows the E only for explicit, not for a record stated to be clean', () => {
    const track = (advisory: number) => readTrack({ rpmId: 'a', tags: { advisory } });
    expect(isExplicit(track(0))).toBe(false);
    expect(isExplicit(track(1))).toBe(true);
    expect(isExplicit(track(2))).toBe(false);
  });
});
