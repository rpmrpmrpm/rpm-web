import { afterEach, describe, expect, it, vi } from 'vitest';

import type { Api } from '../../src/api/http';
import { CloudClient } from '../../src/api/cloud';
import type { FinishOutcome } from '../../src/api/session';
import { readLinked, type DriveFolder, type LinkAccess, type LinkedList, type LinkedSourceEntry } from '../../src/api/wire';
import { cardFor, entryFor, linkFailure, PROVIDERS, replacePrompt, rowsFor, unlinkPrompt, type Sentence } from '../../src/linked/card';
import { FolderChoice, flatten, foldersView, MAX_FOLDERS, question, saveFolders, shortlist } from '../../src/linked/folders';
import { announce, answerReturns, readReturn, type LinkReturn } from '../../src/linked/hand-back';
import { LinkedStorage, type LinkedServices, type Tab } from '../../src/linked/linking.svelte';

const say = (key: string, ...args: Sentence['args']): Sentence => ({ key, args });

const entry = (over: Partial<LinkedSourceEntry> = {}): LinkedSourceEntry => ({
  provider: 'dropbox',
  state: 'linked',
  accountName: 'Ann',
  canWrite: false,
  folders: [{ id: 'id:1', path: '/Music' }],
  trackCount: 12,
  missingCount: 0,
  scanning: false,
  lastScanAt: 0,
  lastScanResult: null,
  ...over,
});

const channels: BroadcastChannel[] = [];
let names = 0;
// Two ends of one channel, as two tabs have them. Each test has its own name, so messages do not cross tests.
function pair(): [BroadcastChannel, BroadcastChannel] {
  const name = `linked-test-${++names}`;
  const ends: [BroadcastChannel, BroadcastChannel] = [new BroadcastChannel(name), new BroadcastChannel(name)];
  channels.push(...ends);
  return ends;
}
afterEach(() => {
  for (const channel of channels.splice(0)) channel.close();
});

const delivered = () => new Promise((done) => setTimeout(done, 20));

describe('the address the consent comes back to', () => {
  it('readReturn reads a code and an error', () => {
    expect(readReturn('?link=dropbox&linkState=s1&linkCode=c%2F1')).toEqual({ provider: 'dropbox', state: 's1', code: 'c/1' });
    expect(readReturn('?linkError=onedrive')).toEqual({ provider: 'onedrive', error: true });
  });

  it('is not a return without a state, a code, or a provider that can be linked', () => {
    expect(readReturn('')).toBeNull();
    expect(readReturn('?discogs=1')).toBeNull();
    expect(readReturn('?link=dropbox&linkState=s1')).toBeNull();
    expect(readReturn('?link=dropbox&linkCode=c1')).toBeNull();
    expect(readReturn('?link=googledrive&linkState=s1&linkCode=c1')).toBeNull();
    expect(readReturn('?linkError=box')).toBeNull();
  });
});

describe('handing the return to the tab that started the link', () => {
  const back: LinkReturn = { provider: 'dropbox', state: 's1', code: 'c1' };

  it('announce is taken when a tab answers', async () => {
    const [starting, returning] = pair();
    const taken: LinkReturn[] = [];
    answerReturns(starting, { take: (ret) => (taken.push(ret), true), finished: () => {} });

    expect(await announce(back, returning, 2000)).toBe('taken');
    expect(taken).toEqual([back]);
  });

  it('announce is alone after the wait', async () => {
    const [, returning] = pair();
    expect(await announce(back, returning, 20)).toBe('alone');
  });

  it('is alone when the tabs that hear it are not waiting for that provider', async () => {
    const [other, returning] = pair();
    answerReturns(other, { take: () => false, finished: () => {} });
    expect(await announce(back, returning, 50)).toBe('alone');
  });
});

describe('the card', () => {
  it('lists Dropbox, OneDrive, then Google Drive', () => {
    expect(PROVIDERS).toEqual(['dropbox', 'onedrive', 'googledrive']);
  });

  it('rowsFor lists every provider for an allowed account', () => {
    const rows = rowsFor([entry()], 'allowed');
    expect(rows.map((row) => row.provider)).toEqual(['dropbox', 'onedrive', 'googledrive']);
    expect(rows[0]).toEqual(cardFor(entry(), 'dropbox'));
    expect(rows[1]).toEqual(cardFor(null, 'onedrive'));
  });

  it.each(['linked', 'needs-signin', 'unavailable'])('rowsFor lists only the accounts already linked for an unknown answer (%s)', (state) => {
    const rows = rowsFor([entry({ state }), entry({ provider: 'onedrive', state: 'removing' })], 'unknown');
    expect(rows).toEqual([cardFor(entry({ state }), 'dropbox')]);
    expect(rowsFor([], 'unknown')).toEqual([]);
  });

  it.each(['linked', 'needs-signin'])('rowsFor lists only providers with an account, with only unlink, for a refused account (%s)', (state) => {
    const rows = rowsFor([entry({ state })], 'refused');
    expect(rows.map((row) => row.provider)).toEqual(['dropbox']);
    expect(rows[0]?.status).toEqual(say('Linked_LinkedAs', 'Ann'));
    const row = rows[0]!;
    expect([row.canLink, row.canSignIn, row.canChooseFolders, row.canUnlink, row.canRetry, row.canRefresh]).toEqual([false, false, false, true, false, false]);
  });

  it('rowsFor does not ask a refused account to sign in again, as it has no Sign in button', () => {
    const [row] = rowsFor([entry({ state: 'needs-signin' })], 'refused');
    expect(row?.canSignIn).toBe(false);
    expect(row?.warning).toBeNull();
  });

  it('rowsFor lists nothing for a refused account with nothing linked', () => {
    expect(rowsFor([], 'refused')).toEqual([]);
    expect(rowsFor([entry({ state: 'removing' })], 'refused')).toEqual([]);
  });

  it('shows Link when not linked', () => {
    const row = cardFor(null, 'dropbox');
    expect(row.name).toBe('Dropbox');
    expect(row.status).toEqual(say('Linked_NotLinked'));
    expect([row.canLink, row.canSignIn, row.canChooseFolders, row.canUnlink]).toEqual([true, false, false, false]);
    expect(row.mark).toBe('off');
    expect(row.count).toBeNull();
  });

  it('shows the account, the count and a running scan', () => {
    const row = cardFor(entry({ scanning: true }), 'dropbox');
    expect(row.status).toEqual(say('Linked_LinkedAs', 'Ann'));
    expect(row.count).toEqual(say('Linked_Scanning', say('Linked_TrackCount', 12)));
    expect([row.canLink, row.canSignIn, row.canChooseFolders, row.canUnlink]).toEqual([false, false, true, true]);
    expect(row.mark).toBe('linked');
    expect(row.warning).toBeNull();
    expect(cardFor(entry(), 'dropbox').count).toEqual(say('Linked_TrackCount', 12));
  });

  it('offers Refresh for a linked account with folders while no scan runs', () => {
    expect(cardFor(entry(), 'dropbox').canRefresh).toBe(true);
    expect(cardFor(entry({ scanning: true }), 'dropbox').canRefresh).toBe(false);
    expect(cardFor(entry({ folders: [] }), 'dropbox').canRefresh).toBe(false);
  });

  it('offers Refresh only for an account rpm can read', () => {
    expect(cardFor(entry({ state: 'needs-signin' }), 'dropbox').canRefresh).toBe(false);
    expect(cardFor(entry({ state: 'unavailable' }), 'dropbox').canRefresh).toBe(false);
    expect(cardFor(null, 'dropbox').canRefresh).toBe(false);
    expect(cardFor(entry({ provider: 'googledrive' }), 'googledrive').canRefresh).toBe(false);
  });

  it('uses the singular for one track', () => {
    expect(cardFor(entry({ trackCount: 1 }), 'dropbox').count).toEqual(say('Linked_TrackCountOne'));
  });

  it('asks to sign in again, and keeps the count', () => {
    const row = cardFor(entry({ provider: 'onedrive', state: 'needs-signin' }), 'onedrive');
    expect(row.warning).toEqual(say('Linked_SignInAgain', 'OneDrive'));
    expect([row.canLink, row.canSignIn, row.canChooseFolders, row.canUnlink]).toEqual([false, true, false, true]);
    expect(row.mark).toBe('warning');
    expect(row.count).toEqual(say('Linked_TrackCount', 12));
  });

  it.each(['folder-gone', 'folder-empty'])('says a %s scan removed nothing', (reason) => {
    const row = cardFor(entry({ lastScanResult: reason }), 'dropbox');
    expect(row.warning).toEqual(say('Linked_FolderUnreadable'));
    expect(row.canChooseFolders).toBe(true);
  });

  it('lists Google Drive as coming later', () => {
    const row = cardFor(null, 'googledrive');
    expect(row.name).toBe('Google Drive');
    expect(row.status).toEqual(say('Linked_ComingLater'));
    expect(row.canLink || row.canSignIn || row.canChooseFolders || row.canUnlink || row.canRetry).toBe(false);
  });

  it('shows an account rpm could not ask about as an error, not as not linked', () => {
    const row = cardFor(entry({ state: 'unavailable' }), 'dropbox');
    expect(row.status).toEqual(say('Linked_LoadFailed'));
    expect(row.canRetry).toBe(true);
    expect(row.canLink).toBe(false);
  });

  it('shows the live account before one being removed', () => {
    const removing = entry({ state: 'removing', accountName: 'Old' });
    const live = entry({ accountName: 'New' });
    expect(entryFor([removing, live], 'dropbox')).toBe(live);
    expect(cardFor(entryFor([removing], 'dropbox'), 'dropbox').status).toEqual(say('Linked_NotLinked'));
  });

  it('asks before unlinking, with the track count and the provider', () => {
    expect(unlinkPrompt(entry({ provider: 'onedrive', trackCount: 40 }))).toEqual({
      title: say('Linked_UnlinkTitle', 'OneDrive'),
      body: say('Linked_UnlinkBody', 40, 'OneDrive'),
    });
  });

  it('asks to replace the linked account by its name, and by the provider when it has none', () => {
    expect(replacePrompt({ provider: 'onedrive', account: 'Bob' })).toEqual({ title: say('Linked_ReplaceTitle', 'Bob'), body: say('Linked_ReplaceBody', 'OneDrive') });
    expect(replacePrompt({ provider: 'onedrive', account: null }).title).toEqual(say('Linked_ReplaceTitle', 'OneDrive'));
  });

  it('says why a link did not finish', () => {
    expect(linkFailure('linked', 'dropbox')).toBeNull();
    expect(linkFailure('other-account', 'dropbox')).toBeNull();
    expect(linkFailure('expired', 'dropbox')).toEqual(say('Linked_LinkExpired'));
    expect(linkFailure('refused', 'onedrive')).toEqual(say('Linked_LinkFailed', 'OneDrive'));
    expect(linkFailure('failed', 'onedrive')).toEqual(say('Linked_LinkFailed', 'OneDrive'));
    expect(linkFailure('no-drive', 'onedrive')).toEqual(say('Linked_NoDrive', 'OneDrive'));
  });
});

describe('the folders that are ticked', () => {
  const rock: DriveFolder = { id: 'id:2', path: '/Archive/Rock', name: 'Rock' };
  const jazz: DriveFolder = { id: 'id:3', path: '/Jazz', name: 'Jazz' };

  it('keeps the order they were ticked in, and each folder once', () => {
    const choice = new FolderChoice([{ id: 'id:1', path: '/Music' }]);
    choice.set(rock, true);
    choice.set(jazz, true);
    choice.set(rock, true);
    choice.set({ id: 'id:1', path: '/Music', name: 'Music' }, false);
    expect(choice.ticked).toEqual([
      { id: 'id:3', path: '/Jazz' },
      { id: 'id:2', path: '/Archive/Rock' },
    ]);
    expect(choice.isTicked('id:3')).toBe(true);
    expect(choice.isTicked('id:1')).toBe(false);
    expect(choice.removed([{ id: 'id:1', path: '/Music' }, { id: 'id:3', path: '/Jazz' }])).toEqual([{ id: 'id:1', path: '/Music' }]);
  });

  it('ticks no folder past the limit of the cloud', () => {
    // The cloud refuses more than 50 folders.
    expect(MAX_FOLDERS).toBe(50);
    const choice = new FolderChoice(Array.from({ length: 50 }, (_, i) => ({ id: `id:${i}`, path: `/F${i}` })));
    const more: DriveFolder = { id: 'id:new', path: '/New', name: 'New' };

    expect(choice.set(more, true)).toBe(false);
    expect(choice.isTicked(more.id)).toBe(false);
    expect(choice.ticked).toHaveLength(50);

    // A folder already ticked can be ticked again, and one can be unticked to make room.
    expect(choice.set({ id: 'id:0', path: '/F0', name: 'F0' }, true)).toBe(true);
    expect(choice.set({ id: 'id:1', path: '/F1', name: 'F1' }, false)).toBe(true);
    expect(choice.set(more, true)).toBe(true);
    expect(choice.ticked).toHaveLength(50);
  });

  it('lists the ticked folders first and each folder once', () => {
    expect(shortlist([{ id: 'id:2', path: '/Archive/Rock' }], [jazz, rock])).toEqual([rock, jazz]);
  });

  it('says a failed read once, at the top, and leaves out a section that has nothing to show', () => {
    const reading = { failedReads: 0, suggestFailed: false, rootFailed: false, suggested: null, shortlisted: 0 };
    expect(foldersView(reading)).toEqual({ failed: false, suggested: 'looking', tree: true });

    // Neither list could be read: one message, and no empty sections under it.
    expect(foldersView({ ...reading, failedReads: 2, suggestFailed: true, rootFailed: true })).toEqual({ failed: true, suggested: 'hidden', tree: false });

    // The suggestions failed, but the folders rpm reads now are still listed under their heading.
    expect(foldersView({ ...reading, failedReads: 1, suggestFailed: true, shortlisted: 1 })).toEqual({ failed: true, suggested: 'list', tree: true });

    // A folder deep in the tree that could not be opened is said at the top too; the tree stays.
    expect(foldersView({ ...reading, failedReads: 1, suggested: [], shortlisted: 0 })).toEqual({ failed: true, suggested: 'none', tree: true });
    expect(foldersView({ ...reading, suggested: [jazz], shortlisted: 1 })).toEqual({ failed: false, suggested: 'list', tree: true });
  });

  it('asks before removing tracks, and only then', () => {
    const music = { id: 'id:1', path: '/Music' };
    expect(question([], [], 30, 'Dropbox')).toEqual(say('Linked_RemoveAllBody', 30, 'Dropbox'));
    expect(question([], [], 0, 'Dropbox')).toBeNull();
    expect(question([music], [{ folder: { id: 'id:2', path: '/Rock' }, tracks: 0 }], 30, 'Dropbox')).toBeNull();
    expect(
      question(
        [music],
        [
          { folder: { id: 'id:2', path: '/Rock' }, tracks: 4 },
          { folder: { id: 'id:3', path: '/Jazz' }, tracks: 0 },
          { folder: { id: 'id:4', path: '/Pop' }, tracks: 3 },
        ],
        30,
        'Dropbox',
      ),
    ).toEqual(say('Linked_RemoveFolderBody', 7, '/Rock, /Pop'));
  });

  it('shows the folders of an open folder under it', () => {
    const levels = new Map<string | null, DriveFolder[]>([
      [null, [{ id: 'a', path: '/A', name: 'A' }, { id: 'b', path: '/B', name: 'B' }]],
      ['a', [{ id: 'a1', path: '/A/1', name: '1' }]],
      ['b', [{ id: 'b1', path: '/B/1', name: '1' }]],
    ]);
    const rows = flatten(levels, new Set(['a']));
    expect(rows.map((row) => [row.folder.id, row.depth, row.open])).toEqual([
      ['a', 0, true],
      ['a1', 1, false],
      ['b', 0, false],
    ]);
  });

  it('shows a folder that is listed twice, or inside itself, once', () => {
    const a = { id: 'a', path: '/A', name: 'A' };
    const levels = new Map<string | null, DriveFolder[]>([
      [null, [a, a]],
      ['a', [a, { id: 'a1', path: '/A/1', name: '1' }]],
    ]);
    expect(flatten(levels, new Set(['a'])).map((row) => row.folder.id)).toEqual(['a', 'a1']);
  });
});

describe('saving the folders', () => {
  const music = { id: 'id:1', path: '/Music' };
  const rock = { id: 'id:2', path: '/Rock' };

  function reads(count: (path: string) => Promise<number>) {
    return { folderCount: vi.fn((_provider: string, path: string) => count(path)), setFolders: vi.fn(async () => {}) };
  }

  it('asks with the number of tracks a removed folder takes, and saves when the person agrees', async () => {
    const cloud = reads(async (path) => (path === '/Rock' ? 5 : 0));
    const choice = new FolderChoice([music, rock]);
    choice.set({ ...rock, name: 'Rock' }, false);
    const ask = vi.fn(async () => true);

    expect(await saveFolders(entry({ folders: [music, rock] }), choice, cloud, ask)).toBe('saved');
    expect(ask).toHaveBeenCalledWith(say('Linked_RemoveFolderBody', 5, '/Rock'));
    expect(cloud.setFolders).toHaveBeenCalledWith('dropbox', [music]);
  });

  it('saves nothing when the person does not agree', async () => {
    const cloud = reads(async () => 5);
    const choice = new FolderChoice([music, rock]);
    choice.set({ ...rock, name: 'Rock' }, false);

    expect(await saveFolders(entry({ folders: [music, rock] }), choice, cloud, async () => false)).toBe('kept');
    expect(cloud.setFolders).not.toHaveBeenCalled();
  });

  it('saves nothing when a count cannot be read: a count not read is not zero', async () => {
    const cloud = reads(async () => {
      throw new Error('offline');
    });
    const choice = new FolderChoice([music, rock]);
    choice.set({ ...rock, name: 'Rock' }, false);
    const ask = vi.fn(async () => true);

    expect(await saveFolders(entry({ folders: [music, rock] }), choice, cloud, ask)).toBe('failed');
    expect(ask).not.toHaveBeenCalled();
    expect(cloud.setFolders).not.toHaveBeenCalled();
  });
});

describe('the linked storage routes', () => {
  function recording(answer: unknown = { folders: [] }) {
    const calls: { path: string; options: unknown }[] = [];
    const api = {
      json: async (path: string, read: (raw: unknown) => unknown, options: unknown = {}) => (calls.push({ path, options }), read(answer)),
      call: async (path: string, options: unknown = {}) => void calls.push({ path, options }),
    } as unknown as Api;
    return { cloud: new CloudClient(api), calls };
  }

  it('folder queries escape the path', async () => {
    const { cloud, calls } = recording({ tracks: 4 });
    expect(await cloud.folderCount('dropbox', '/Rock & Roll/A?b#c')).toBe(4);

    expect(calls[0]?.path).toBe('cloud/linked/dropbox/folders/count?path=%2FRock%20%26%20Roll%2FA%3Fb%23c');
  });

  it('opens a folder by its id, and the root with none', async () => {
    const { cloud, calls } = recording({ folders: [{ id: 'a', path: '/A', name: 'A' }], files: [], cover: null });
    expect((await cloud.folderContents('onedrive', 'id:1/2&3')).folders).toEqual([{ id: 'a', path: '/A', name: 'A' }]);
    await cloud.folderContents('onedrive', null);
    await cloud.suggestFolders('dropbox');

    expect(calls.map((call) => call.path)).toEqual([
      'cloud/linked/onedrive/folders/contents?parent=id%3A1%2F2%263',
      'cloud/linked/onedrive/folders/contents',
      'cloud/linked/dropbox/suggest',
    ]);
  });

  it('counts a folder by its id and its path', async () => {
    const { cloud, calls } = recording({ tracks: 2, bytes: 9, complete: true });
    expect(await cloud.folderTally('dropbox', { id: 'id:1', path: '/Rock & Roll' })).toEqual({ tracks: 2, bytes: 9, complete: true });

    expect(calls[0]?.path).toBe('cloud/linked/dropbox/folders/tally?id=id%3A1&path=%2FRock%20%26%20Roll');
  });

  it('saves the folders whole, and unlinks', async () => {
    const { cloud, calls } = recording();
    await cloud.setFolders('dropbox', [{ id: 'id:1', path: '/Music' }]);
    await cloud.unlink('onedrive');

    expect(calls).toEqual([
      { path: 'cloud/linked/dropbox/folders', options: { method: 'PUT', body: { folders: [{ id: 'id:1', path: '/Music' }] } } },
      { path: 'cloud/linked/onedrive', options: { method: 'DELETE' } },
    ]);
  });

  it('asks for a scan of an account', async () => {
    const { cloud, calls } = recording();
    await cloud.scan('onedrive');

    expect(calls).toEqual([{ path: 'cloud/linked/onedrive/scan', options: { method: 'POST' } }]);
  });

  it('an answer without the list is an error, not an empty list', () => {
    expect(() => readLinked({})).toThrow();
    expect(() => readLinked({ sources: null })).toThrow();
    expect(readLinked({ sources: [] })).toEqual({ sources: [], access: 'unknown' });
  });

  it('readLinked reads access and treats a missing or unknown one as unknown', () => {
    expect(readLinked({ sources: [], access: 'allowed' }).access).toBe('allowed');
    expect(readLinked({ sources: [], access: 'refused' }).access).toBe('refused');
    expect(readLinked({ sources: [], access: 'unknown' }).access).toBe('unknown');
    expect(readLinked({ sources: [], access: 'later' }).access).toBe('unknown');
    expect(readLinked({ sources: [], access: true }).access).toBe('unknown');
    expect(readLinked({ sources: [] }).access).toBe('unknown');
  });

  it('reads an entry, and an unknown field as empty', () => {
    expect(readLinked({ sources: [{ provider: 'dropbox', state: 'linked', folders: [{ id: 'id:1', path: '/Music' }], trackCount: 3 }] }).sources).toEqual([
      entry({ accountName: null, trackCount: 3 }),
    ]);
  });
});

describe('linking from the card', () => {
  const back = (state: string, provider = 'dropbox'): LinkReturn => ({ provider, state, code: `code-${state}` });

  function make(options: { lists?: (LinkedSourceEntry[] | Error)[]; access?: LinkAccess; finishes?: FinishOutcome[]; tab?: boolean; start?: string | null } = {}) {
    const lists = [...(options.lists ?? [[]])];
    const finishes = [...(options.finishes ?? [{ kind: 'linked' }])];
    const tab = { location: { href: '' }, close: vi.fn<() => void>() };
    const services = {
      signedIn: (): boolean => true,
      list: vi.fn(async (): Promise<LinkedList> => {
        const next = lists.length > 1 ? lists.shift()! : lists[0]!;
        if (next instanceof Error) throw next;
        return { sources: next, access: options.access ?? 'allowed' };
      }),
      unlink: vi.fn(async () => {}),
      scan: vi.fn(async () => {}),
      start: vi.fn(async () => (options.start === undefined ? 'https://www.dropbox.com/oauth2/authorize' : options.start)),
      finish: vi.fn(async (): Promise<FinishOutcome> => (finishes.length > 1 ? finishes.shift()! : finishes[0]!)),
      openTab: vi.fn((): Tab | null => (options.tab === false ? null : tab)),
      go: vi.fn(),
    } satisfies LinkedServices;
    const [here, elsewhere] = pair();
    const card = new LinkedStorage(services, here);
    return { card, services, tab, elsewhere };
  }

  it('a failed list is an error, not "not linked"', async () => {
    const { card } = make({ lists: [new Error('offline')] });
    await card.load();

    expect(card.view).toEqual({ kind: 'failed' });
    expect(card.rows).toEqual([]);
  });

  it('the card is visible when it has rows, and hidden while loading, signed out, or with no rows', async () => {
    const loading = make();
    expect(loading.card.visible).toBe(false);

    const allowed = make({ lists: [[]], access: 'allowed' });
    await allowed.card.load();
    expect(allowed.card.visible).toBe(true);

    const refused = make({ lists: [[]], access: 'refused' });
    await refused.card.load();
    expect(refused.card.visible).toBe(false);

    const refusedWithLink = make({ lists: [[entry()]], access: 'refused' });
    await refusedWithLink.card.load();
    expect(refusedWithLink.card.visible).toBe(true);
    expect(refusedWithLink.card.rows.map((row) => row.provider)).toEqual(['dropbox']);

    const signedOut = make();
    signedOut.services.signedIn = () => false;
    await signedOut.card.load();
    expect(signedOut.card.visible).toBe(false);
  });

  it('a card that was not shown stays hidden when the server cannot answer', async () => {
    const failed = make({ lists: [new Error('offline')] });
    await failed.card.load();
    expect(failed.card.visible).toBe(false);

    const unknown = make({ lists: [[]], access: 'unknown' });
    await unknown.card.load();
    expect(unknown.card.visible).toBe(false);
    expect(unknown.card.rows).toEqual([]);
  });

  it('an unknown answer shows the accounts already linked', async () => {
    const { card } = make({ lists: [[entry()]], access: 'unknown' });
    await card.load();

    expect(card.visible).toBe(true);
    expect(card.rows.map((row) => row.provider)).toEqual(['dropbox']);
  });

  it('a card that was shown keeps its access when the server cannot answer', async () => {
    const { card, services } = make({ lists: [[]], access: 'allowed' });
    await card.load();

    services.list.mockRejectedValueOnce(new Error('offline'));
    await card.load();
    expect(card.view).toEqual({ kind: 'failed' });
    expect(card.visible).toBe(true);

    services.list.mockResolvedValueOnce({ sources: [], access: 'unknown' });
    await card.load();
    expect(card.visible).toBe(true);
    expect(card.rows.map((row) => row.provider)).toEqual(['dropbox', 'onedrive', 'googledrive']);
  });

  it('shows a row for each provider once the list is read', async () => {
    const { card } = make({ lists: [[entry()]] });
    await card.load();

    expect(card.rows.map((row) => row.status)).toEqual([say('Linked_LinkedAs', 'Ann'), say('Linked_NotLinked'), say('Linked_ComingLater')]);
  });

  it('asks nothing when signed out', async () => {
    const { card, services } = make();
    services.signedIn = () => false;
    await card.load();

    expect(card.view).toEqual({ kind: 'signed-out' });
    expect(services.list).not.toHaveBeenCalled();
  });

  it('draws only the newest read', async () => {
    const { card, services } = make();
    let first!: (list: LinkedList) => void;
    services.list.mockImplementationOnce(() => new Promise((done) => (first = done)));
    const older = card.load();
    await card.load();
    first({ sources: [entry()], access: 'allowed' });
    await older;

    expect(card.rows[0]?.status).toEqual(say('Linked_NotLinked'));
  });

  it('opens the consent in the tab it opened first, and finishes with the code that comes back', async () => {
    const { card, services, tab } = make({ lists: [[], [entry()]] });
    await card.load();
    await card.link('dropbox');

    expect(services.start).toHaveBeenCalledWith('dropbox');
    expect(tab.location.href).toBe('https://www.dropbox.com/oauth2/authorize');
    const taken = card.take(back('s1'));
    expect(taken).not.toBeNull();
    await taken;

    expect(services.finish).toHaveBeenCalledWith('dropbox', 's1', 'code-s1', false);
    expect(card.rows[0]?.status).toEqual(say('Linked_LinkedAs', 'Ann'));
    expect(card.note).toBeNull();
  });

  it('does not take a return for a provider it is not linking', async () => {
    const { card } = make();
    await card.load();
    expect(card.take(back('s1'))).toBeNull();
    await card.link('dropbox');
    expect(card.take(back('s2', 'onedrive'))).toBeNull();
  });

  it('a cancelled link leaves the card as it was', async () => {
    const { card, services } = make({ lists: [[entry({ provider: 'onedrive' })]] });
    await card.load();
    const before = card.rows;
    await card.link('dropbox');

    // The person closes the consent tab, and nothing comes back.
    expect(card.rows).toEqual(before);
    expect(card.note).toBeNull();
    expect(card.busy).toBe(false);
    expect(services.finish).not.toHaveBeenCalled();
  });

  it('says the link failed when the person refuses at the provider', async () => {
    const { card, services } = make();
    await card.load();
    await card.link('onedrive');
    await card.take({ provider: 'onedrive', error: true });

    expect(card.note).toEqual({ provider: 'onedrive', said: say('Linked_LinkFailed', 'OneDrive') });
    expect(services.finish).not.toHaveBeenCalled();
  });

  it('closes the tab and says so when the link cannot start', async () => {
    const { card, tab } = make({ start: null });
    await card.load();
    await card.link('dropbox');

    expect(tab.close).toHaveBeenCalled();
    expect(card.note).toEqual({ provider: 'dropbox', said: say('Linked_LinkFailed', 'Dropbox') });
  });

  it('reads the list again when the link cannot start, so a card drawn before the mark was taken away changes', async () => {
    const { card, services } = make({ start: null });
    await card.load();
    services.list.mockResolvedValueOnce({ sources: [], access: 'refused' });
    await card.link('dropbox');

    await vi.waitFor(() => expect(card.visible).toBe(false));
  });

  it('reads the list again when the folders window closes without saving', async () => {
    const { card, services } = make({ lists: [[entry()]] });
    await card.load();
    services.list.mockResolvedValueOnce({ sources: [entry()], access: 'refused' });
    card.foldersClosed();

    await vi.waitFor(() => expect(card.rows[0]?.canChooseFolders).toBe(false));
  });

  it('opens the consent in this tab when no tab can be opened', async () => {
    const { card, services } = make({ tab: false });
    await card.load();
    await card.link('dropbox');

    expect(services.go).toHaveBeenCalledWith('https://www.dropbox.com/oauth2/authorize');
  });

  it('a second finish after success is not an error', async () => {
    const { card } = make({ lists: [[], [entry()]], finishes: [{ kind: 'linked' }, { kind: 'expired' }] });
    await card.load();
    await card.link('dropbox');
    await card.take(back('s1'));
    await card.receive(back('s1'));

    expect(card.rows[0]?.status).toEqual(say('Linked_LinkedAs', 'Ann'));
    expect(card.note).toBeNull();
  });

  it('a link finished by another tab is not an error here', async () => {
    const { card, elsewhere } = make({ lists: [[], [entry()]], finishes: [{ kind: 'expired' }] });
    await card.load();
    await card.link('dropbox');
    elsewhere.postMessage({ kind: 'linked', state: 's1' });
    await delivered();
    await card.take(back('s1'));

    expect(card.note).toBeNull();
  });

  it('says a link that took too long has expired', async () => {
    const { card } = make({ finishes: [{ kind: 'expired' }] });
    await card.load();
    await card.link('dropbox');
    await card.take(back('s1'));

    expect(card.note).toEqual({ provider: 'dropbox', said: say('Linked_LinkExpired') });
  });

  it('takes back "expired" when another tab says it linked the same return', async () => {
    const { card, elsewhere } = make({ lists: [[], [entry()]], finishes: [{ kind: 'expired' }] });
    await card.load();
    await card.link('dropbox');
    await card.take(back('s1'));
    expect(card.note).toEqual({ provider: 'dropbox', said: say('Linked_LinkExpired') });

    elsewhere.postMessage({ kind: 'linked', state: 'other' });
    await delivered();
    expect(card.note).toEqual({ provider: 'dropbox', said: say('Linked_LinkExpired') });

    elsewhere.postMessage({ kind: 'linked', state: 's1' });
    await delivered();
    expect(card.note).toBeNull();
  });

  it('asks before replacing another account, and links again with replace', async () => {
    const { card, services } = make({ lists: [[entry()]], finishes: [{ kind: 'other-account', linkedAccount: 'Bob' }, { kind: 'linked' }] });
    await card.load();
    await card.link('dropbox');
    await card.take(back('s1'));

    expect(card.asking).toEqual({ kind: 'replace', provider: 'dropbox', account: 'Bob' });
    await card.answer(true);
    expect(card.asking).toBeNull();
    expect(services.start).toHaveBeenCalledTimes(2);
    await card.take(back('s2'));

    expect(services.finish).toHaveBeenLastCalledWith('dropbox', 's2', 'code-s2', true);
  });

  it('keeps the account when the person does not replace it', async () => {
    const { card, services } = make({ lists: [[entry()]], finishes: [{ kind: 'other-account', linkedAccount: 'Bob' }] });
    await card.load();
    await card.link('dropbox');
    await card.take(back('s1'));
    await card.answer(false);

    expect(card.asking).toBeNull();
    expect(card.note).toBeNull();
    expect(services.start).toHaveBeenCalledTimes(1);
  });

  it('opens the folders after a link with no folders chosen', async () => {
    const fresh = entry({ folders: [], trackCount: 0 });
    const { card } = make({ lists: [[], [fresh]] });
    await card.load();
    await card.link('dropbox');
    await card.take(back('s1'));

    expect(card.choosing).toEqual(fresh);
  });

  it('asks before unlinking, and reads the list again after', async () => {
    const { card, services } = make({ lists: [[entry()], []] });
    await card.load();
    card.askUnlink(entry());

    expect(card.asking).toEqual({ kind: 'unlink', entry: entry() });
    await card.answer(true);

    expect(services.unlink).toHaveBeenCalledWith('dropbox');
    expect(card.rows[0]?.status).toEqual(say('Linked_NotLinked'));
  });

  it('says an unlink that failed', async () => {
    const { card, services } = make({ lists: [[entry()]] });
    services.unlink.mockRejectedValueOnce(new Error('offline'));
    await card.load();
    card.askUnlink(entry());
    await card.answer(true);

    expect(card.note).toEqual({ provider: 'dropbox', said: say('Linked_UnlinkFailed', 'Dropbox') });
    expect(card.rows[0]?.status).toEqual(say('Linked_LinkedAs', 'Ann'));
  });

  it('refreshes an account, and reads the list again, which shows the scan', async () => {
    const { card, services } = make({ lists: [[entry()], [entry({ scanning: true })]] });
    await card.load();
    await card.refresh('dropbox');

    expect(services.scan).toHaveBeenCalledWith('dropbox');
    expect(card.rows[0]?.count).toEqual(say('Linked_Scanning', say('Linked_TrackCount', 12)));
    expect(card.rows[0]?.canRefresh).toBe(false);
    card.close();
  });

  it('keeps the buttons off until the list after a refresh is read, so one click asks once', async () => {
    const { card, services } = make({ lists: [[entry()]] });
    await card.load();
    let answer!: (list: LinkedList) => void;
    services.list.mockImplementationOnce(() => new Promise((done) => (answer = done)));
    const refreshing = card.refresh('dropbox');
    await vi.waitFor(() => expect(services.list).toHaveBeenCalledTimes(2));

    expect(card.busy).toBe(true);
    answer({ sources: [entry({ scanning: true })], access: 'allowed' });
    await refreshing;
    expect(card.busy).toBe(false);
    card.close();
  });

  it('says a refresh that failed, and reads the list again', async () => {
    const { card, services } = make({ lists: [[entry()]] });
    services.scan.mockRejectedValueOnce(new Error('offline'));
    await card.load();
    await card.refresh('dropbox');

    expect(card.note).toEqual({ provider: 'dropbox', said: say('Linked_RefreshFailed', 'Dropbox') });
    expect(services.list).toHaveBeenCalledTimes(2);
  });

  it('finishes a return this tab was handed when it opened', async () => {
    const { card, services } = make({ lists: [[], [entry()]] });
    await card.load();
    await card.receive(back('s1'));

    expect(services.finish).toHaveBeenCalledWith('dropbox', 's1', 'code-s1', false);
    expect(card.rows[0]?.status).toEqual(say('Linked_LinkedAs', 'Ann'));
  });
});
