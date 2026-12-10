// What the player does when the cloud will not give a link to a linked track.

import { ApiError } from '../api/http';
import { providerName } from '../library/linked';

// Why the stream route refused: the file is gone from the provider, the storage is unlinked, or the
// provider refused rpm's sign-in.
export type Refusal = 'missing' | 'unlinked' | 'needs-signin';

// What went wrong with a track, as a strings.json key and what fills its placeholders.
export interface Trouble {
  key: string;
  args: string[];
}

// The reason the stream route gave, or null for any other failure. The route answers 404 for a missing
// file or unlinked storage and 409 for a sign-in. These are answers about the file or the account, so
// asking again gives the same answer, and the player does not retry.
export function refusalOf(error: unknown): Refusal | null {
  if (!(error instanceof ApiError) || (error.status !== 404 && error.status !== 409)) return null;
  const reason = (error.said as { reason?: unknown } | null)?.reason;
  return reason === 'missing' || reason === 'unlinked' || reason === 'needs-signin' ? reason : null;
}

// What the player says about a refused track.
export function refusalMessage(refusal: Refusal, provider: string | null): Trouble {
  return { key: refusal === 'needs-signin' ? 'Linked_PlayNeedsSignin' : 'Linked_PlayMissing', args: [providerName(provider)] };
}
