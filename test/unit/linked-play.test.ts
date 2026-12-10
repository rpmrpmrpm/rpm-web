import { describe, expect, it } from 'vitest';

import { ApiError } from '../../src/api/http';
import { refusalMessage, refusalOf } from '../../src/audio/linked';

const said = (status: number, body: unknown) => new ApiError(status, 'refused', null, body);

describe('a linked track the cloud will not play', () => {
  it('refusalOf reads missing, unlinked and needs-signin', () => {
    expect(refusalOf(said(404, { reason: 'missing' }))).toBe('missing');
    expect(refusalOf(said(404, { reason: 'unlinked' }))).toBe('unlinked');
    // The stream route answers a sign-in the provider refused with 409.
    expect(refusalOf(said(409, { reason: 'needs-signin' }))).toBe('needs-signin');
  });

  it('reads anything else as a failure to try again, not a refusal', () => {
    expect(refusalOf(said(404, null))).toBeNull();
    expect(refusalOf(said(404, { reason: 'other' }))).toBeNull();
    expect(refusalOf(new ApiError(503, 'busy'))).toBeNull();
    expect(refusalOf(new Error('offline'))).toBeNull();
  });

  it('says why with the name of the provider', () => {
    expect(refusalMessage('needs-signin', 'dropbox')).toEqual({ key: 'Linked_PlayNeedsSignin', args: ['Dropbox'] });
    expect(refusalMessage('missing', 'onedrive')).toEqual({ key: 'Linked_PlayMissing', args: ['OneDrive'] });
    expect(refusalMessage('unlinked', 'onedrive')).toEqual({ key: 'Linked_PlayMissing', args: ['OneDrive'] });
  });
});
