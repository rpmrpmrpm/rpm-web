import { afterEach, describe, expect, it, vi } from 'vitest';

import type { Api } from '../../src/api/http';
import { CloudClient } from '../../src/api/cloud';
import type { FinishOutcome } from '../../src/api/session';
import { readLinked, type DriveFolder, type LinkAccess, type LinkedList, type LinkedSourceEntry } from '../../src/api/wire';
import { cardFor, entryFor, linkFailure, PROVIDERS, replacePrompt, rowsFor, unlinkPrompt, type Sentence } from '../../src/linked/card';
import { canSave, FolderChoice, flatten, foldersView, MAX_FOLDERS, MAX_LEFT_OUT, question, saveFolders } from '../../src/linked/folders';
import { announce, answerReturns, readReturn, type LinkReturn } from '../../src/linked/hand-back';
import { LinkedStorage, type LinkedServices, type Tab } from '../../src/linked/linking.svelte';

const say = (key: string, ...args: Sentence['args']): Sentence => ({ key, args });

const entry = (over: Partial<LinkedSourceEntry> = {}): LinkedSourceEntry => ({
  provider: 'dropbox',
  state: 'linked',
  accountName: 'Ann',
  canWrite: false,
  folders: [{ id: 'id:1', path: '/Music' }],
  excluded: [],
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

  it('says that an account with no folders adds no music, and offers its folders', () => {
    const row = cardFor(entry({ folders: [], trackCount: 0 }), 'dropbox');
    expect(row.status).toEqual(say('Linked_LinkedAs', 'Ann'));
    expect(row.count).toEqual(say('Linked_TrackCount', 0));
    expect(row.warning).toEqual(say('Linked_NoFolders', 'Dropbox'));
    expect(row.mark).toBe('warning');
    expect([row.canChooseFolders, row.canUnlink, row.canRefresh]).toEqual([true, true, false]);
    expect(cardFor(entry({ provider: 'onedrive', folders: [] }), 'onedrive').warning).toEqual(say('Linked_NoFolders', 'OneDrive'));
  });

  it('says no folders while the tracks of the last ones are removed, and not an old scan result', () => {
    expect(cardFor(entry({ folders: [], scanning: true }), 'dropbox').warning).toEqual(say('Linked_NoFolders', 'Dropbox'));
    expect(cardFor(entry({ folders: [], lastScanResult: 'folder-gone' }), 'dropbox').warning).toEqual(say('Linked_NoFolders', 'Dropbox'));
  });

  it('asks to sign in again before it says there are no folders, which wait for the sign-in', () => {
    const row = cardFor(entry({ state: 'needs-signin', folders: [] }), 'dropbox');
    expect(row.warning).toEqual(say('Linked_SignInAgain', 'Dropbox'));
    expect(row.canChooseFolders).toBe(false);
  });

  it('says no folders to an account that may no longer link, which has only Unlink', () => {
    const [row] = rowsFor([entry({ folders: [] })], 'refused');
    expect(row?.warning).toEqual(say('Linked_NoFolders', 'Dropbox'));
    expect(row?.canChooseFolders).toBe(false);
  });

  it('has no warning for an account with folders', () => {
    expect(cardFor(entry(), 'dropbox').warning).toBeNull();
    expect(cardFor(entry(), 'dropbox').mark).toBe('linked');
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

describe('the folders that are selected', () => {
  const at = (path: string) => ({ id: `id:${path}`, path });
  const music = at('/Music');
  const live = at('/Live sets');

  it('includes the folders inside a selected folder', () => {
    const choice = new FolderChoice([], []);
    expect(choice.select(at('/Music/Blur'))).toBe(true);
    expect(choice.of(music)).toBe('partial');
    expect(choice.of(at('/Music/Blur'))).toBe('full');
    expect(choice.of(at('/Music/Blur/13'))).toBe('full');
    expect(choice.of(at('/Music/Abba'))).toBe('none');
    // A name that only starts the same is another folder.
    expect(choice.of(at('/Music/Blurred'))).toBe('none');
    expect(choice.around(at('/Music/Blur/13'))).toEqual(at('/Music/Blur'));
    expect(choice.around(at('/Music/Blur'))).toBeNull();
  });

  it('takes the folders inside a folder out of the list when that folder is selected', () => {
    const saved = [at('/Music/Blur'), live, at('/Music/Cher')];
    const choice = new FolderChoice(saved, []);
    expect(choice.select(music)).toBe(true);
    expect(choice.ticked).toEqual([live, music]);
    // Nothing left the library: both are still read as part of /Music.
    expect(choice.removed(saved)).toEqual([]);
  });

  it('keeps the outer one of a saved list with a folder and one inside it', () => {
    const saved = [at('/Music/Blur'), music];
    const choice = new FolderChoice(saved, []);
    expect(choice.ticked).toEqual([music]);
    choice.deselect(music);
    expect(choice.removed(saved)).toEqual([music]);
  });

  it('leaves a folder out when it is deselected inside a selected one', () => {
    const saved = [music, live];
    const choice = new FolderChoice(saved, []);
    expect(choice.deselect(at('/Music/Blur/13'))).toBe(true);
    expect(choice.ticked).toEqual(saved);
    expect(choice.leftOut).toEqual([at('/Music/Blur/13')]);
    expect(['/Music', '/Music/Blur', '/Music/Blur/13', '/Music/Blur/13/Disc 1', '/Music/Abba'].map((path) => choice.of(at(path)))).toEqual([
      'partial',
      'partial',
      'none',
      'none',
      'full',
    ]);
    expect(choice.removed(saved)).toEqual([at('/Music/Blur/13')]);

    // The folder around it takes its place, and selecting a folder around it leaves nothing out.
    choice.select(at('/Music/Blur'));
    expect(choice.leftOut).toEqual([]);
    choice.deselect(at('/Music/Blur'));
    expect(choice.leftOut).toEqual([at('/Music/Blur')]);
    choice.select(music);
    expect(choice.leftOut).toEqual([]);
    expect(choice.ticked).toEqual(saved);
    expect(choice.removed(saved)).toEqual([]);
  });

  it('can select a folder inside a left-out one', () => {
    const saved = [music];
    const choice = new FolderChoice(saved, []);
    choice.deselect(at('/Music/Talk'));
    expect(choice.select(at('/Music/Talk/Songs'))).toBe(true);
    expect(choice.ticked).toEqual([music, at('/Music/Talk/Songs')]);
    expect(choice.leftOut).toEqual([at('/Music/Talk')]);
    expect(choice.of(at('/Music/Talk'))).toBe('partial');
    expect(choice.of(at('/Music/Talk/Songs/A'))).toBe('full');
    expect(choice.removed(saved)).toEqual([at('/Music/Talk')]);
    expect(choice.within(at('/Music/Talk'))).toEqual([at('/Music/Talk/Songs')]);

    choice.deselect(music);
    expect([choice.ticked, choice.leftOut]).toEqual([[], []]);
  });

  it('opens a saved choice as it was', () => {
    const saved = [music, at('/Music/Talk/Songs')];
    const choice = new FolderChoice(saved, [at('/Music/Talk'), at('/Music/Talk/Old'), at('/Elsewhere')]);
    expect(choice.ticked).toEqual(saved);
    expect(choice.leftOut).toEqual([at('/Music/Talk')]);
    expect(choice.removed(saved)).toEqual([]);
  });

  it('keeps a folder selected that cannot be left out', () => {
    // A server that does not know left-out folders.
    const old = new FolderChoice([music], null);
    expect(old.canLeaveOut).toBe(false);
    expect(old.deselect(at('/Music/0'))).toBe(false);
    expect(old.of(at('/Music/0'))).toBe('full');
    expect(old.deselect(music)).toBe(true);

    // The cloud refuses more than 200.
    expect(MAX_LEFT_OUT).toBe(200);
    const full = new FolderChoice([music], Array.from({ length: 200 }, (_, i) => at(`/Music/A/${i}`)));
    expect(full.deselect(at('/Music/B'))).toBe(false);
    // One folder in place of many makes room.
    expect(full.deselect(at('/Music/A'))).toBe(true);
    expect(full.leftOut).toEqual([at('/Music/A')]);
  });

  it('selects no folder past the limit of the cloud', () => {
    // The cloud refuses more than 50 folders.
    expect(MAX_FOLDERS).toBe(50);
    const choice = new FolderChoice(Array.from({ length: 50 }, (_, i) => at(`/F${i}`)), []);
    expect(choice.select(at('/New'))).toBe(false);
    expect(choice.isTicked('id:/New')).toBe(false);
    expect(choice.ticked).toHaveLength(50);

    // A selected folder can be selected again, and one can be deselected to make room.
    expect(choice.select(at('/F0'))).toBe(true);
    expect(choice.deselect(at('/F1'))).toBe(true);
    expect(choice.select(at('/New'))).toBe(true);
    expect(choice.ticked).toHaveLength(50);
  });

  it('says a failed read once, at the top, and leaves out a tree that could not be read', () => {
    expect(foldersView(0, false)).toEqual({ failed: false, tree: true });
    expect(foldersView(1, true)).toEqual({ failed: true, tree: false });
    expect(foldersView(2, false)).toEqual({ failed: true, tree: true });
  });

  it('saves nothing ticked only for an account that has folders saved', () => {
    const music = { id: 'id:1', path: '/Music' };
    expect(canSave([], [])).toBe(false);
    expect(canSave([music], [])).toBe(true);
    expect(canSave([], [music])).toBe(true);
    expect(canSave([music], [music])).toBe(true);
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
    const choice = new FolderChoice([music, rock], []);
    choice.deselect(rock);
    const ask = vi.fn(async () => true);

    expect(await saveFolders(entry({ folders: [music, rock] }), choice, cloud, ask)).toBe('saved');
    expect(ask).toHaveBeenCalledWith(say('Linked_RemoveFolderBody', 5, '/Rock'));
    expect(cloud.setFolders).toHaveBeenCalledWith('dropbox', [music], []);
  });

  it('asks only about what leaves the library when part of a folder is left out', async () => {
    const tracks: Record<string, number> = { '/Music/Talk': 9, '/Music/Talk/Songs': 2 };
    const cloud = reads(async (path) => tracks[path] ?? 0);
    const choice = new FolderChoice([music], []);
    const talk = { id: 'id:t', path: '/Music/Talk' };
    const songs = { id: 'id:s', path: '/Music/Talk/Songs' };
    choice.deselect(talk);
    choice.select(songs);
    const ask = vi.fn(async () => true);

    expect(await saveFolders(entry(), choice, cloud, ask)).toBe('saved');
    expect(ask).toHaveBeenCalledWith(say('Linked_RemoveFolderBody', 7, '/Music/Talk'));
    expect(cloud.setFolders).toHaveBeenCalledWith('dropbox', [music, songs], [talk]);
  });

  it('sends nothing ticked for a new link: it would add no music', async () => {
    const cloud = reads(async () => 0);
    const ask = vi.fn(async () => true);

    expect(await saveFolders(entry({ folders: [], trackCount: 0 }), new FolderChoice([], []), cloud, ask)).toBe('kept');
    expect(ask).not.toHaveBeenCalled();
    expect(cloud.folderCount).not.toHaveBeenCalled();
    expect(cloud.setFolders).not.toHaveBeenCalled();
  });

  it('sends a ticked folder for a new link without asking', async () => {
    const cloud = reads(async () => 0);
    const choice = new FolderChoice([], []);
    choice.select(music);
    const ask = vi.fn(async () => true);

    expect(await saveFolders(entry({ folders: [], trackCount: 0 }), choice, cloud, ask)).toBe('saved');
    expect(ask).not.toHaveBeenCalled();
    expect(cloud.setFolders).toHaveBeenCalledWith('dropbox', [music], []);
  });

  it('sends nothing ticked for an account with folders saved, after asking to remove all its tracks', async () => {
    const cloud = reads(async () => 12);
    const choice = new FolderChoice([music], []);
    choice.deselect(music);
    const ask = vi.fn(async () => true);

    expect(await saveFolders(entry(), choice, cloud, ask)).toBe('saved');
    expect(ask).toHaveBeenCalledWith(say('Linked_RemoveAllBody', 12, 'Dropbox'));
    expect(cloud.setFolders).toHaveBeenCalledWith('dropbox', [], []);
  });

  it('saves nothing when the person does not agree', async () => {
    const cloud = reads(async () => 5);
    const choice = new FolderChoice([music, rock], []);
    choice.deselect(rock);

    expect(await saveFolders(entry({ folders: [music, rock] }), choice, cloud, async () => false)).toBe('kept');
    expect(cloud.setFolders).not.toHaveBeenCalled();
  });

  it('saves nothing when a count cannot be read: a count not read is not zero', async () => {
    const cloud = reads(async () => {
      throw new Error('offline');
    });
    const choice = new FolderChoice([music, rock], []);
    choice.deselect(rock);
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

    expect(calls.map((call) => call.path)).toEqual([
      'cloud/linked/onedrive/folders/contents?parent=id%3A1%2F2%263',
      'cloud/linked/onedrive/folders/contents',
    ]);
  });

  it('counts a folder by its id and its path', async () => {
    const { cloud, calls } = recording({ tracks: 2, bytes: 9, complete: true });
    expect(await cloud.folderTally('dropbox', { id: 'id:1', path: '/Rock & Roll' })).toEqual({ tracks: 2, bytes: 9, complete: true });

    expect(calls[0]?.path).toBe('cloud/linked/dropbox/folders/tally?id=id%3A1&path=%2FRock%20%26%20Roll');
  });

  it('saves the folders whole, and unlinks', async () => {
    const { cloud, calls } = recording();
    await cloud.setFolders('dropbox', [{ id: 'id:1', path: '/Music' }], [{ id: 'id:2', path: '/Music/Talk' }]);
    await cloud.unlink('onedrive');

    expect(calls).toEqual([
      { path: 'cloud/linked/dropbox/folders', options: { method: 'PUT', body: { folders: [{ id: 'id:1', path: '/Music' }], excluded: [{ id: 'id:2', path: '/Music/Talk' }] } } },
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
      // No excluded list: the server does not know excluded folders.
      entry({ accountName: null, trackCount: 3, excluded: null }),
    ]);
    const excluded = [{ id: 'id:2', path: '/Music/Talk' }];
    expect(readLinked({ sources: [{ provider: 'dropbox', excluded }] }).sources[0]?.excluded).toEqual(excluded);
  });
});

describe('linking from the card', () => {
  const back = (state: string, provider = 'dropbox'): LinkReturn => ({ provider, state, code: `code-${state}` });

  function make(options: { lists?: (LinkedSourceEntry[] | Error)[]; access?: LinkAccess; finishes?: FinishOutcome[]; tab?: boolean; start?: string | null; shownBefore?: LinkAccess } = {}) {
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
      shownBefore: (): LinkAccess | null => options.shownBefore ?? null,
      keepShown: vi.fn<(access: LinkAccess | null) => void>(),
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

  it('a card that was shown before says that it loads, and fails in its place', async () => {
    const { card, services } = make({ lists: [new Error('offline'), [entry()]], shownBefore: 'allowed' });
    expect([card.loading, card.visible]).toEqual([true, false]);
    await card.load();
    expect([card.loading, card.visible]).toEqual([false, true]);
    expect(card.view).toEqual({ kind: 'failed' });
    expect(services.keepShown).not.toHaveBeenCalled();
    await card.load();
    expect(services.keepShown).toHaveBeenCalledWith('allowed');

    expect(make().card.loading).toBe(false);
    const hidden = make({ lists: [[]], access: 'refused', shownBefore: 'allowed' });
    await hidden.card.load();
    expect(hidden.card.visible).toBe(false);
    expect(hidden.services.keepShown).toHaveBeenCalledWith(null);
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
