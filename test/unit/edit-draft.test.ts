import { describe, expect, it, vi } from 'vitest';

import { readPerson } from '../../src/api/community';
import type { NameAvailability } from '../../src/social/names';
import { EditDraft, type DraftServices } from '../../src/views/feed/edit-draft.svelte';

const DAY = 86_400_000;
const NOW = 1_800_000_000_000;

function services(over: { profiles?: Partial<DraftServices['profiles']>; community?: Partial<DraftServices['community']> } = {}) {
  const order: string[] = [];
  const note = <T>(name: string, answer: T) => vi.fn(async (..._: unknown[]) => (order.push(name), answer));
  const made: DraftServices = {
    profiles: {
      rename: note('rename', { kind: 'saved' as const }),
      setUsername: note('username', 'saved' as const),
      usernameAvailable: vi.fn(async (): Promise<NameAvailability | null> => ({ available: true, reason: null })),
      setBio: vi.fn(async (bio: string) => (order.push('bio'), { kind: 'saved' as const, bio: bio.trim() })),
      setAvatar: note('avatar', null as never),
      clearAvatar: note('clearAvatar', null as never),
      ...over.profiles,
    },
    community: {
      setBanner: note('banner', undefined),
      clearBanner: note('clearBanner', undefined),
      setBannerSource: note('bannerSource', undefined),
      setPageGround: note('ground', undefined),
      setBadges: note('badges', undefined),
      ...over.community,
    },
    clock: () => NOW,
    wait: () => Promise.resolve(),
  };
  return { made, order };
}

const person = (over: Record<string, unknown> = {}) => readPerson({ userId: 'me', displayName: 'Ann', ...over });

const settle = () => new Promise((done) => setTimeout(done, 0));

describe('the username on the edit page', () => {
  it('keeps only what a username can hold, and says it is free once the server answers', async () => {
    const { made } = services();
    const draft = new EditDraft(person(), [], made);
    draft.typeUsername('@Ann Lee!');
    expect(draft.username).toBe('annlee');
    expect(draft.usernameCheck).toBe('checking');
    await settle();
    expect(made.profiles.usernameAvailable).toHaveBeenCalledWith('annlee');
    expect(draft.usernameCheck).toBe('free');
    expect(draft.canSave).toBe(true);
  });

  it('does not ask about a name that is not a username, and may not be saved with it', async () => {
    const { made } = services();
    const draft = new EditDraft(person(), [], made);
    draft.typeUsername('ab');
    await settle();
    expect(made.profiles.usernameAvailable).not.toHaveBeenCalled();
    expect(draft.usernameCheck).toBe('invalid');
    expect(draft.canSave).toBe(false);
  });

  it('drops the answer about a name typed before the one in the field', async () => {
    let answer!: (said: NameAvailability | null) => void;
    const first = new Promise<NameAvailability | null>((done) => (answer = done));
    const usernameAvailable = vi.fn().mockReturnValueOnce(first).mockResolvedValueOnce({ available: false, reason: 'taken' });
    const { made } = services({ profiles: { usernameAvailable } });
    const draft = new EditDraft(person(), [], made);
    draft.typeUsername('anne');
    await settle();
    draft.typeUsername('annet');
    await settle();
    answer({ available: true, reason: null });
    await settle();
    expect(draft.usernameCheck).toBe('taken');
    expect(draft.canSave).toBe(false);
  });

  it('lets the save decide when the server could not be asked', async () => {
    const { made } = services({ profiles: { usernameAvailable: vi.fn().mockResolvedValue(null) } });
    const draft = new EditDraft(person(), [], made);
    draft.typeUsername('anne');
    await settle();
    expect(draft.usernameCheck).toBe('unknown');
    expect(draft.canSave).toBe(true);
  });

  it('is locked once chosen, and is not sent again', async () => {
    const { made, order } = services();
    const draft = new EditDraft(person({ username: 'ann' }), [], made);
    expect(draft.usernameChosen).toBe('ann');
    draft.name = 'Ann B';
    await draft.save();
    expect(order).toEqual(['rename']);
  });
});

describe('the display name on the edit page', () => {
  it('is locked for 14 days after a change, and says until when', () => {
    const { made } = services();
    const changed = NOW - 3 * DAY;
    const draft = new EditDraft(person({ displayNameChangedAt: changed }), [], made);
    expect(draft.nameLocked).toBe(true);
    expect(draft.nameNextChangeAt).toBe(changed + 14 * DAY);
    const free = new EditDraft(person({ displayNameChangedAt: NOW - 15 * DAY }), [], made);
    expect(free.nameLocked).toBe(false);
  });

  it.each([
    [{ kind: 'tooSoon', nextChangeAt: 1 }, 'Profile_NameTooSoon'],
    [{ kind: 'notAllowed' }, 'Profile_NameNotAllowed'],
    [{ kind: 'invalid' }, 'Profile_NameInvalid'],
    [{ kind: 'failed' }, 'Rpm_Profile_SaveFailed'],
  ])('says why a new name was refused: %j', async (outcome, key) => {
    const { made } = services({ profiles: { rename: vi.fn().mockResolvedValue(outcome) } });
    const draft = new EditDraft(person(), [], made);
    draft.name = 'Bea';
    expect(await draft.save()).toBe(false);
    expect(draft.trouble).toBe(key);
    expect(draft.saving).toBe(false);
  });
});

describe('the description on the edit page', () => {
  it('keeps four lines and 160 characters, and counts as a change only when it differs once cleaned', () => {
    const { made } = services();
    const draft = new EditDraft(person({ bio: 'Hello' }), [], made);
    draft.typeBio('Hello ');
    expect(draft.changed).toBe(false);
    draft.typeBio('a\nb\nc\nd\ne');
    expect(draft.bio).toBe('a\nb\nc\nd');
    expect(draft.changed).toBe(true);
  });

  it('says words that are not allowed were refused', async () => {
    const { made } = services({ profiles: { setBio: vi.fn().mockResolvedValue({ kind: 'notAllowed' }) } });
    const draft = new EditDraft(person(), [], made);
    draft.typeBio('Rude');
    expect(await draft.save()).toBe(false);
    expect(draft.trouble).toBe('Profile_NameNotAllowed');
  });
});

describe('saving the edit page', () => {
  it('sends the username, then the name, then the description, then the rest', async () => {
    const { made, order } = services();
    const draft = new EditDraft(person({ badges: ['early'] }), [], made);
    draft.typeUsername('anne');
    await settle();
    draft.name = 'Anne';
    draft.typeBio('Hi');
    draft.bannerFollows = true;
    expect(await draft.save()).toBe(true);
    expect(order).toEqual(['username', 'rename', 'bio', 'bannerSource']);
  });

  it('keeps a username that was saved when something after it fails, and shows it locked', async () => {
    const { made, order } = services({ profiles: { rename: vi.fn().mockResolvedValue({ kind: 'tooSoon', nextChangeAt: 0 }) } });
    const draft = new EditDraft(person(), [], made);
    draft.typeUsername('anne');
    await settle();
    draft.name = 'Anne';
    expect(await draft.save()).toBe(false);
    expect(draft.usernameChosen).toBe('anne');
    order.length = 0;
    await draft.save();
    expect(order).not.toContain('username');
  });

  it.each([
    ['taken', 'Profile_NameTaken'],
    ['locked', 'Profile_NameTaken'],
    ['offensive', 'Profile_NameNotAllowed'],
    ['invalid', 'Profile_NameNotAllowed'],
    ['failed', 'Rpm_Profile_SaveFailed'],
  ] as const)('says why a username was refused: %s', async (outcome, key) => {
    const { made } = services({ profiles: { setUsername: vi.fn().mockResolvedValue(outcome) } });
    const draft = new EditDraft(person(), [], made);
    draft.typeUsername('anne');
    await settle();
    expect(await draft.save()).toBe(false);
    expect(draft.trouble).toBe(key);
    expect(draft.usernameChosen).toBe('');
  });
});
