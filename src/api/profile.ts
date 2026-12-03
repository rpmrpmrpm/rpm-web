// The listener's public profile: the name and the picture shown beside their reviews and on shared shelves.
// The same profile the desktop's Settings edits.

import { username as usernames, type NameAvailability } from '../social/names';
import { ApiError, type Api } from './http';

export interface Profile {
  userId: string;
  displayName: string;
  hasAvatar: boolean;
  // Changes when the picture does, so a picture cached under the old stamp is not shown again.
  avatarUpdatedAt: number;
  // The @username, lower case, without the "@". Empty until it is chosen; it never changes after that.
  username: string;
  // When the display name last changed, Unix ms; 0 when it never did. See displayName in social/names.
  displayNameChangedAt: number;
  // One of rpm's developers.
  developer: boolean;
  // The description under the badge on the profile page. Empty when there is none.
  bio: string;
}

// What a new display name came to. A name changes at most once every 14 days: tooSoon says when it may change
// again. notAllowed is a name rpm does not allow; invalid is a name that is not 2 to 40 characters.
export type NameOutcome = { kind: 'saved' } | { kind: 'tooSoon'; nextChangeAt: number } | { kind: 'notAllowed' } | { kind: 'invalid' } | { kind: 'failed' };

// What a new username came to. taken: somebody has it. locked: the reader has a username already.
export type UsernameOutcome = 'saved' | 'taken' | 'locked' | 'offensive' | 'invalid' | 'failed';

// What a new description came to, with the text as the server keeps it when saved.
export type BioOutcome = { kind: 'saved'; bio: string } | { kind: 'notAllowed' } | { kind: 'invalid' } | { kind: 'failed' };

// Whose @username this is.
export interface PersonByUsername {
  userId: string;
  username: string;
  displayName: string;
  hasAvatar: boolean;
}

type Said = { reason?: unknown; nextChangeAt?: unknown };

// What a refusal's body says, or nothing.
const saidOf = (error: unknown): Said => (error instanceof ApiError && typeof error.said === 'object' && error.said !== null ? (error.said as Said) : {});
const statusOf = (error: unknown): number => (error instanceof ApiError ? error.status : 0);

// The store refuses a picture over 512 KB. A photo from a phone is far larger, so it is made smaller here.
const AVATAR_EDGE = 512;
const AVATAR_QUALITY = 0.86;

function readProfile(raw: unknown): Profile {
  const row = raw as Partial<Profile> | null;
  if (!row || typeof row.userId !== 'string') throw new ApiError(200, 'The profile has no id.');
  return {
    userId: row.userId,
    displayName: row.displayName ?? '',
    hasAvatar: row.hasAvatar === true,
    avatarUpdatedAt: row.avatarUpdatedAt ?? 0,
    username: typeof row.username === 'string' ? row.username : '',
    displayNameChangedAt: typeof row.displayNameChangedAt === 'number' ? row.displayNameChangedAt : 0,
    developer: row.developer === true,
    bio: typeof row.bio === 'string' ? row.bio : '',
  };
}

// The picture as a square JPEG no larger than the store takes, cut from the middle of the one chosen.
export async function avatarBytes(file: Blob): Promise<Uint8Array> {
  const picture = await createImageBitmap(file);
  const side = Math.min(picture.width, picture.height);
  const edge = Math.min(AVATAR_EDGE, side);
  const canvas = new OffscreenCanvas(edge, edge);
  canvas.getContext('2d')!.drawImage(picture, (picture.width - side) / 2, (picture.height - side) / 2, side, side, 0, 0, edge, edge);
  picture.close();
  const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: AVATAR_QUALITY });
  return new Uint8Array(await blob.arrayBuffer());
}

export class Profiles {
  private readonly pictures = new Map<string, Promise<string | null>>();

  constructor(private readonly api: Pick<Api, 'json' | 'call'>) {}

  mine(): Promise<Profile> {
    return this.api.json('profile', readProfile);
  }

  // Display names are not unique: anybody may share one.
  async rename(name: string): Promise<NameOutcome> {
    try {
      await this.api.call('profile', { method: 'PUT', body: { displayName: name.trim() } });
      return { kind: 'saved' };
    } catch (error) {
      const said = saidOf(error);
      if (statusOf(error) === 409) return { kind: 'tooSoon', nextChangeAt: typeof said.nextChangeAt === 'number' ? said.nextChangeAt : 0 };
      if (statusOf(error) === 400) return { kind: said.reason === 'offensive' ? 'notAllowed' : 'invalid' };
      return { kind: 'failed' };
    }
  }

  // Sets the reader's @username, once and for good. Send it as username.normal gives it.
  async setUsername(name: string): Promise<UsernameOutcome> {
    try {
      await this.api.call('profile/username', { method: 'PUT', body: { username: name } });
      return 'saved';
    } catch (error) {
      const reason = saidOf(error).reason;
      if (statusOf(error) === 409) return reason === 'locked' ? 'locked' : 'taken';
      if (statusOf(error) === 400) return reason === 'offensive' ? 'offensive' : 'invalid';
      return 'failed';
    }
  }

  // Whether the reader could take a username now. Nothing is claimed: setUsername still decides. Null when it
  // could not be asked (offline, or a server without the route): the field then lets the save decide.
  async usernameAvailable(name: string): Promise<NameAvailability | null> {
    try {
      return await this.api.json(`profile/username-available?username=${encodeURIComponent(name)}`, (raw) => {
        const row = (raw ?? {}) as { available?: unknown; reason?: unknown };
        return { available: row.available === true, reason: typeof row.reason === 'string' ? row.reason : null };
      });
    } catch {
      return null;
    }
  }

  // Whose @username this is, for a pressed mention. Null when nobody has it or it is not a username.
  async byUsername(typed: string): Promise<PersonByUsername | null> {
    const normal = usernames.normal(typed);
    if (!usernames.isValid(normal)) return null;
    try {
      return await this.api.json(`people/by-username/${encodeURIComponent(normal)}`, (raw) => {
        const row = (raw ?? {}) as Partial<PersonByUsername>;
        if (typeof row.userId !== 'string' || !row.userId) throw new ApiError(200, 'The person has no id.');
        return { userId: row.userId, username: row.username ?? normal, displayName: row.displayName ?? '', hasAvatar: row.hasAvatar === true };
      });
    } catch (error) {
      if (statusOf(error) === 404) return null;
      throw error;
    }
  }

  // Sets the reader's description; empty removes it.
  async setBio(text: string): Promise<BioOutcome> {
    try {
      const bio = await this.api.json('profile/bio', (raw) => {
        const row = (raw ?? {}) as { bio?: unknown };
        return typeof row.bio === 'string' ? row.bio : '';
      }, { method: 'PUT', body: { bio: text } });
      return { kind: 'saved', bio };
    } catch (error) {
      if (statusOf(error) === 400) return { kind: saidOf(error).reason === 'offensive' ? 'notAllowed' : 'invalid' };
      return { kind: 'failed' };
    }
  }

  setAvatar(bytes: Uint8Array): Promise<Profile> {
    return this.api.json('profile/avatar', readProfile, { method: 'POST', raw: { bytes, type: 'image/jpeg' } });
  }

  clearAvatar(): Promise<Profile> {
    return this.api.json('profile/avatar', readProfile, { method: 'DELETE' });
  }

  // A blob address for the profile's picture, or null when it has none. Kept per stamp, so a new picture is
  // asked for once and an old one is never shown in its place.
  picture(profile: Profile): Promise<string | null> {
    if (!profile.hasAvatar) return Promise.resolve(null);
    const key = `${profile.userId}/${profile.avatarUpdatedAt}`;
    let held = this.pictures.get(key);
    if (!held) {
      held = this.api
        .call(`profiles/${encodeURIComponent(profile.userId)}/avatar?v=${profile.avatarUpdatedAt}`)
        .then(async (answer) => URL.createObjectURL(await answer.blob()))
        .catch(() => {
          this.pictures.delete(key);
          return null;
        });
      this.pictures.set(key, held);
    }
    return held;
  }
}
