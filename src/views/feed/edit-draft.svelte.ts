// The reader's edit page, as on the phones and the desktop: the @username (chosen once), the display name (changed at
// most once every 14 days), the description, the photo, the banner, what the page is drawn on, and the badge with its
// colour. Nothing is sent until Save.
//
// Out of order: the username field asks the server whether a name is free after a short pause. An answer about a
// name that is no longer the one in the field is dropped (asks).

import { refused, type Community, type Person } from '../../api/community';
import type { Profiles } from '../../api/profile';
import { BADGE_COLOURS, BADGES } from '../../social/badges';
import { groundWire, readGround, STANDARD, type Ground } from '../../social/ground';
import { bio, displayName, username, type UsernameCheck } from '../../social/names';
import { BANNER, PHOTO, preparedPicture } from '../../social/pictures';

// How long the username field waits after a key before it asks the server.
export const USERNAME_PAUSE_MS = 450;

export interface DraftServices {
  profiles: Pick<Profiles, 'rename' | 'setUsername' | 'usernameAvailable' | 'setBio' | 'setAvatar' | 'clearAvatar'>;
  community: Pick<Community, 'setBanner' | 'clearBanner' | 'setBannerSource' | 'setPageGround' | 'setBadges'>;
  clock: () => number;
  wait: (ms: number) => Promise<void>;
}

interface PickedPicture {
  bytes: Uint8Array;
  url: string;
}

export class EditDraft {
  // The username typed, as the field keeps it. Ignored once usernameChosen is set.
  username = $state('');
  usernameCheck = $state<UsernameCheck>('unchecked');
  // The username the reader has: from the profile, or saved here. Empty until chosen.
  usernameChosen = $state('');
  name = $state('');
  bio = $state('');
  newPhoto = $state.raw<PickedPicture | null>(null);
  removePhoto = $state(false);
  newBanner = $state.raw<PickedPicture | null>(null);
  removeBanner = $state(false);
  bannerFollows = $state(false);
  badge = $state('');
  // #RRGGBB, or empty for the default colour.
  colour = $state('');
  ground = $state.raw<Ground>(STANDARD);
  saving = $state(false);
  // The string key of what went wrong, shown under Save.
  trouble = $state<string | null>(null);

  // Every badge the reader holds: the server's, and the ones this collection unlocks that it may not have sent
  // yet. Save sends them all, so a badge unlocked here can be chosen at once.
  readonly held: string[];
  // The display name may not be changed before nameNextChangeAt (Unix ms).
  readonly nameLocked: boolean;
  readonly nameNextChangeAt: number;

  // The name and the description as the server holds them; they move when a save sends them.
  private savedName: string;
  private savedBio: string;
  private asks = 0;

  constructor(
    readonly person: Person,
    unlockedHere: readonly string[],
    private readonly services: DraftServices,
  ) {
    const held = new Set([...person.badges, ...unlockedHere]);
    this.held = BADGES.map((badge) => badge.id).filter((id) => held.has(id));
    this.usernameChosen = person.username;
    this.name = this.savedName = person.displayName;
    this.bio = this.savedBio = person.bio;
    this.nameLocked = displayName.locked(person.displayNameChangedAt, services.clock());
    this.nameNextChangeAt = displayName.nextChangeAt(person.displayNameChangedAt);
    this.bannerFollows = person.bannerFollowsListening;
    this.badge = person.badge;
    this.colour = /^#[0-9a-fA-F]{6}$/.test(person.badgeColour) ? person.badgeColour : '';
    this.ground = readGround(person.pageGround);
  }

  private get usernameNormal(): string {
    return username.normal(this.username);
  }

  // A username typed and not chosen yet: Save sends it.
  private get usernameNew(): boolean {
    return !this.usernameChosen && this.usernameNormal.length > 0;
  }

  private get bioNew(): boolean {
    return bio.differs(this.bio, this.savedBio);
  }

  get changed(): boolean {
    const person = this.person;
    return (
      this.usernameNew ||
      this.name.trim() !== this.savedName ||
      this.bioNew ||
      this.newPhoto !== null ||
      this.removePhoto ||
      this.newBanner !== null ||
      this.removeBanner ||
      this.bannerFollows !== person.bannerFollowsListening ||
      this.badge !== person.badge ||
      this.colour !== person.badgeColour ||
      groundWire(this.ground) !== groundWire(readGround(person.pageGround))
    );
  }

  get canSave(): boolean {
    return (
      !this.saving &&
      this.changed &&
      displayName.isValid(this.name.trim()) &&
      username.maySave(this.usernameChosen, this.usernameNormal, this.usernameCheck)
    );
  }

  // Keeps what a username can hold, then asks the server about it after a pause.
  typeUsername(typed: string) {
    const kept = username.filter(typed);
    this.username = kept;
    const normal = username.normal(kept);
    const ask = ++this.asks;
    this.usernameCheck = username.before(normal);
    if (this.usernameCheck !== 'checking') return;
    void this.askAbout(normal, ask);
  }

  private async askAbout(normal: string, ask: number) {
    await this.services.wait(USERNAME_PAUSE_MS);
    if (ask !== this.asks) return;
    const said = await this.services.profiles.usernameAvailable(normal);
    if (ask !== this.asks) return;
    this.usernameCheck = username.of(said);
  }

  // Keeps the first 4 lines and 160 characters.
  typeBio(typed: string) {
    this.bio = bio.fit(typed);
  }

  // The default colour is stored as empty.
  pickColour(colour: string) {
    this.colour = colour === BADGE_COLOURS[0] ? '' : colour;
  }

  async pick(file: File, banner: boolean) {
    const bytes = await preparedPicture(file, banner ? BANNER : PHOTO);
    if (!bytes) {
      this.trouble = 'Rpm_Profile_PictureFailed';
      return;
    }
    const picked = { bytes, url: URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'image/jpeg' })) };
    if (banner) {
      this.newBanner = picked;
      this.removeBanner = false;
    } else {
      this.newPhoto = picked;
      this.removePhoto = false;
    }
    this.trouble = null;
  }

  dropPhoto() {
    this.newPhoto = null;
    this.removePhoto = true;
  }

  dropBanner() {
    this.newBanner = null;
    this.removeBanner = true;
  }

  // Sends what changed, one call at a time: the username first, then the display name, then the description, then
  // the rest. Answers whether all of it was saved. A username that was saved stays saved, and is shown locked, when
  // something after it fails.
  async save(): Promise<boolean> {
    if (this.saving) return false;
    this.saving = true;
    this.trouble = null;
    const { profiles, community } = this.services;
    const person = this.person;
    try {
      if (this.usernameNew) {
        const outcome = await profiles.setUsername(this.usernameNormal);
        if (outcome !== 'saved') return this.failed(USERNAME_TROUBLE[outcome]);
        this.usernameChosen = this.usernameNormal;
      }
      const name = this.name.trim();
      if (name !== this.savedName) {
        const outcome = await profiles.rename(name);
        if (outcome.kind !== 'saved') return this.failed(NAME_TROUBLE[outcome.kind]);
        this.savedName = name;
      }
      if (this.bioNew) {
        const outcome = await profiles.setBio(this.bio);
        if (outcome.kind !== 'saved') return this.failed(outcome.kind === 'failed' ? 'Rpm_Profile_SaveFailed' : 'Profile_NameNotAllowed');
        this.savedBio = outcome.bio;
      }
      if (this.newPhoto) await profiles.setAvatar(this.newPhoto.bytes);
      else if (this.removePhoto && person.hasAvatar) await profiles.clearAvatar();
      if (this.newBanner) await community.setBanner(this.newBanner.bytes);
      else if (this.removeBanner && person.hasBanner) await community.clearBanner();
      if (this.bannerFollows !== person.bannerFollowsListening) await community.setBannerSource(this.bannerFollows);
      if (groundWire(this.ground) !== groundWire(readGround(person.pageGround))) await community.setPageGround(groundWire(this.ground));
      if (this.badge !== person.badge || this.colour !== person.badgeColour) await community.setBadges(this.held, this.badge, this.colour);
    } catch (error) {
      return this.failed(refused(error) ? 'Rpm_Profile_PictureFailed' : 'Rpm_Profile_SaveFailed');
    }
    this.saving = false;
    return true;
  }

  private failed(key: string): boolean {
    this.saving = false;
    this.trouble = key;
    return false;
  }
}

// A 409 is "taken" for a username (somebody has it, or the reader has one already); anything else the server refused
// is a name it does not allow.
const USERNAME_TROUBLE = {
  taken: 'Profile_NameTaken',
  locked: 'Profile_NameTaken',
  offensive: 'Profile_NameNotAllowed',
  invalid: 'Profile_NameNotAllowed',
  failed: 'Rpm_Profile_SaveFailed',
} as const;

const NAME_TROUBLE = {
  tooSoon: 'Profile_NameTooSoon',
  notAllowed: 'Profile_NameNotAllowed',
  invalid: 'Profile_NameInvalid',
  failed: 'Rpm_Profile_SaveFailed',
} as const;
