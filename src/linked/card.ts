// The words and buttons of the linked storage card in Settings, as data, so they are read and tested
// without the page. They are the same as the desktop's card.

import type { FinishOutcome } from '../api/session';
import type { LinkAccess, LinkedSourceEntry } from '../api/wire';
import { providerName } from '../library/linked';
import { text } from '../strings/loc';

// A sentence from the string table: its key, and what fills its placeholders. An argument can itself be a
// sentence, which is put in as its own text.
export interface Sentence {
  key: string;
  args: (string | number | Sentence)[];
}

export const sentence = (key: string, ...args: Sentence['args']): Sentence => ({ key, args });

// The sentence in the app's language.
export const say = (said: Sentence): string => text(said.key, ...said.args.map((arg) => (typeof arg === 'object' ? say(arg) : arg)));

// The mark beside a provider's name. warning: linked, and the person needs to do something (sign in
// again, or select folders), or a folder could not be read.
export type LinkedMark = 'off' | 'linked' | 'warning';

// What the card shows for one provider. canRetry: the account could not be asked about, so the card offers
// to try again and never to link. canRefresh: the account is read and has folders, and no scan runs, so the
// card offers to scan its folders now.
export interface LinkedRow {
  provider: string;
  name: string;
  status: Sentence;
  count: Sentence | null;
  warning: Sentence | null;
  mark: LinkedMark;
  canLink: boolean;
  canSignIn: boolean;
  canChooseFolders: boolean;
  canUnlink: boolean;
  canRetry: boolean;
  canRefresh: boolean;
}

// The rows of the card, in order. Google Drive is listed as coming later.
export const PROVIDERS = ['dropbox', 'onedrive', 'googledrive'] as const;

export const canBeLinked = (provider: string): boolean => provider === 'dropbox' || provider === 'onedrive';

// The entry the row for a provider shows. After a replace, the account being removed can be listed beside
// the new one, and the new one is shown.
export function entryFor(sources: readonly LinkedSourceEntry[], provider: string): LinkedSourceEntry | null {
  const own = sources.filter((source) => source.provider === provider);
  return own.find((source) => source.state !== 'removing') ?? own[0] ?? null;
}

const nothing = { canLink: false, canSignIn: false, canChooseFolders: false, canUnlink: false, canRetry: false, canRefresh: false };

// The rows to draw, in order. An account that may link gets every provider. An account that may not link gets
// only the providers it has linked, with only Unlink, so it can still take rpm's access away. When the server
// could not say ('unknown'), only the providers the account has linked are drawn, with their usual buttons:
// an account with a link was allowed to make it, and an account without one must not see the card. No rows
// means the card is not shown.
export function rowsFor(sources: readonly LinkedSourceEntry[], access: LinkAccess): LinkedRow[] {
  if (access === 'allowed') return PROVIDERS.map((provider) => cardFor(entryFor(sources, provider), provider));
  return PROVIDERS.flatMap((provider) => {
    const entry = entryFor(sources, provider);
    if (access === 'unknown') {
      const linked = entry?.state === 'linked' || entry?.state === 'needs-signin' || entry?.state === 'unavailable';
      return linked ? [cardFor(entry, provider)] : [];
    }
    if (entry?.state !== 'linked' && entry?.state !== 'needs-signin') return [];
    const row = cardFor(entry, provider);
    // The account cannot sign in again, so it is not asked to.
    const warning = entry.state === 'needs-signin' ? null : row.warning;
    // A scan is refused to an account that may no longer link, as a link is.
    return [{ ...row, warning, canLink: false, canSignIn: false, canChooseFolders: false, canRetry: false, canRefresh: false }];
  });
}

export function cardFor(entry: LinkedSourceEntry | null, provider: string): LinkedRow {
  const name = providerName(provider);
  const row = { provider, name, count: null, warning: null, mark: 'off' as LinkedMark };

  if (!canBeLinked(provider)) return { ...row, ...nothing, status: sentence('Linked_ComingLater') };

  switch (entry?.state) {
    // rpm could not ask the accounts service. The tracks are still in the library.
    case 'unavailable':
      return { ...row, ...nothing, status: sentence('Linked_LoadFailed'), canRetry: true };

    case 'linked':
    case 'needs-signin': {
      const signIn = entry.state === 'needs-signin';
      const count = trackCount(entry.trackCount);
      // An account with no folders adds no music, which the count alone does not say. A scan result is about
      // folders that were chosen, so it is not said once there are none.
      const warning = signIn
        ? sentence('Linked_SignInAgain', name)
        : entry.folders.length === 0
          ? sentence('Linked_NoFolders', name)
          : entry.lastScanResult === 'folder-gone' || entry.lastScanResult === 'folder-empty'
            ? sentence('Linked_FolderUnreadable')
            : null;
      return {
        ...row,
        ...nothing,
        status: sentence('Linked_LinkedAs', entry.accountName ?? ''),
        count: entry.scanning ? sentence('Linked_Scanning', count) : count,
        warning,
        mark: warning ? 'warning' : 'linked',
        canSignIn: signIn,
        // The folders are read with the account's sign-in, so they wait until it works again.
        canChooseFolders: !signIn,
        canUnlink: true,
        // A scan reads only the chosen folders. While one runs, the card already reads the list again.
        canRefresh: !signIn && !entry.scanning && entry.folders.length > 0,
      };
    }

    // Not linked, or only an old account whose tracks are being removed.
    default:
      return { ...row, ...nothing, status: sentence('Linked_NotLinked'), canLink: true };
  }
}

// "12 tracks", or "1 track".
export const trackCount = (count: number): Sentence => (count === 1 ? sentence('Linked_TrackCountOne') : sentence('Linked_TrackCount', count));

// What Unlink asks first.
export function unlinkPrompt(entry: LinkedSourceEntry): { title: Sentence; body: Sentence } {
  const name = providerName(entry.provider);
  return { title: sentence('Linked_UnlinkTitle', name), body: sentence('Linked_UnlinkBody', entry.trackCount, name) };
}

// What the card asks before a link replaces the account linked now. account is that account's name, or null
// when the provider gave none, and then the question names the provider.
export function replacePrompt(asking: { provider: string; account: string | null }): { title: Sentence; body: Sentence } {
  const name = providerName(asking.provider);
  return { title: sentence('Linked_ReplaceTitle', asking.account ?? name), body: sentence('Linked_ReplaceBody', name) };
}

// How a link ended: as the accounts service answered, or refused when the person said no at the provider.
export type LinkEnd = FinishOutcome['kind'] | 'refused';

// The line the card shows after a link that did not finish, or null for nothing to say. other-account is
// asked about, not reported.
export function linkFailure(end: LinkEnd, provider: string): Sentence | null {
  switch (end) {
    case 'linked':
    case 'other-account':
      return null;
    case 'expired':
      return sentence('Linked_LinkExpired');
    case 'no-drive':
      return sentence('Linked_NoDrive', providerName(provider));
    default:
      return sentence('Linked_LinkFailed', providerName(provider));
  }
}
