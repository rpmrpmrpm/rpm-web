// The folders selected in the folder picker of a linked storage account, and what Save asks before it sends
// them. The desktop has the same rules (LinkedFolderChoice in LinkedCardText.cs); change both.

import type { CloudClient } from '../api/cloud';
import type { DriveFolder, LinkedFolder, LinkedSourceEntry } from '../api/wire';
import { providerName } from '../library/linked';
import { sentence, type Sentence } from './card';
import { isInside, limiter } from './picker';

// The most folders the cloud reads, and leaves out, in one account. It refuses longer lists.
export const MAX_FOLDERS = 50;
export const MAX_LEFT_OUT = 200;

// How much of a folder is selected. partial: a folder inside it is selected, or it is selected and a folder
// inside it is left out. full: selected with everything in it.
export type Selection = 'none' | 'partial' | 'full';

// A selected folder includes every folder inside it, except the ones that are left out. The folder closest to
// a file decides, so a folder inside a left-out one can be selected again. The two lists hold only what
// changes the answer: no folder is in ticked when the folder around it is read anyway, and none is in leftOut
// when the folder around it is not.
export class FolderChoice {
  private chosen: LinkedFolder[] = [];
  private without: LinkedFolder[] = [];
  private readonly leftOutBefore: ReadonlySet<string>;
  // Whether the server can leave a folder out of a selected one.
  readonly canLeaveOut: boolean;

  // chosen: the folders rpm reads now. leftOut: the folders inside them it leaves out now, or null when the
  // server cannot leave a folder out.
  constructor(chosen: readonly LinkedFolder[], leftOut: readonly LinkedFolder[] | null) {
    this.canLeaveOut = leftOut !== null;
    this.leftOutBefore = new Set((leftOut ?? []).map((folder) => folder.id));

    // Outer folders first, so each folder is checked against the ones around it.
    const all = [...chosen.map((folder) => ({ folder, out: false })), ...(leftOut ?? []).map((folder) => ({ folder, out: true }))];
    all.sort((a, b) => a.folder.path.length - b.folder.path.length);
    for (const { folder, out } of all) if (this.isRead(folder) === out) (out ? this.without : this.chosen).push(folder);

    this.chosen.sort((a, b) => chosen.indexOf(a) - chosen.indexOf(b));
  }

  // The selected folders to send, in the order they were selected.
  get ticked(): readonly LinkedFolder[] {
    return this.chosen;
  }

  // The folders inside the selected ones that are left out.
  get leftOut(): readonly LinkedFolder[] {
    return this.without;
  }

  isTicked(id: string): boolean {
    return this.chosen.some((folder) => folder.id === id);
  }

  of(folder: LinkedFolder): Selection {
    const read = this.isRead(folder);
    if ((read ? this.without : this.chosen).some((other) => isInside(other.path, folder.path))) return 'partial';
    return read ? 'full' : 'none';
  }

  // The selected folder that includes folder from around it, or null. A folder is not around itself.
  around(folder: LinkedFolder): LinkedFolder | null {
    const closest = this.closest(folder.path);
    return closest && !closest.out ? closest.folder : null;
  }

  // Selects folder with everything in it. false, with nothing changed, when it would be a folder past
  // MAX_FOLDERS.
  select(folder: LinkedFolder): boolean {
    const add = !this.isTicked(folder.id) && !this.around(folder);
    if (add && this.chosen.filter((other) => !isInside(other.path, folder.path)).length >= MAX_FOLDERS) return false;
    this.forgetInside(folder);
    if (add) this.chosen.push({ id: folder.id, path: folder.path });
    else this.without = this.without.filter((other) => other.id !== folder.id);
    return true;
  }

  // Deselects folder with everything in it. Inside a selected folder, it is left out of that one. false, with
  // nothing changed, when the server cannot leave it out or it would be a folder past MAX_LEFT_OUT.
  deselect(folder: LinkedFolder): boolean {
    const leave = this.around(folder) !== null;
    const others = this.without.filter((other) => other.id !== folder.id && !isInside(other.path, folder.path));
    if (leave && (!this.canLeaveOut || others.length >= MAX_LEFT_OUT)) return false;
    this.forgetInside(folder);
    this.chosen = this.chosen.filter((other) => other.id !== folder.id);
    if (leave) this.without = [...others, { id: folder.id, path: folder.path }];
    return true;
  }

  // The folders that are read now and will not be: the ones in before that are no longer selected, and the
  // ones newly left out. Part of one can still be selected (within).
  removed(before: readonly LinkedFolder[]): LinkedFolder[] {
    const gone = new Map<string, LinkedFolder>();
    for (const folder of [...before, ...this.without.filter((other) => !this.leftOutBefore.has(other.id))])
      if (!this.isRead(folder) && !gone.has(folder.id)) gone.set(folder.id, folder);
    // A folder inside another one that is gone is counted by it, unless it is in a part that stays.
    const all = [...gone.values()];
    return all.filter(
      (folder) => !all.some((outer) => isInside(folder.path, outer.path) && !this.within(outer).some((kept) => isInside(folder.path, kept.path))),
    );
  }

  // The selected folders inside outer, without the ones inside another of them. Their tracks stay when outer
  // is removed.
  within(outer: LinkedFolder): LinkedFolder[] {
    const inside = this.chosen.filter((folder) => isInside(folder.path, outer.path));
    return inside.filter((folder) => !inside.some((other) => isInside(folder.path, other.path)));
  }

  private forgetInside(folder: LinkedFolder) {
    this.chosen = this.chosen.filter((other) => !isInside(other.path, folder.path));
    this.without = this.without.filter((other) => !isInside(other.path, folder.path));
  }

  // Whether the files directly in folder are read.
  private isRead(folder: LinkedFolder): boolean {
    if (this.isTicked(folder.id)) return true;
    return !this.without.some((other) => other.id === folder.id) && this.around(folder) !== null;
  }

  // The closest folder around path in either list, and whether it is left out.
  private closest(path: string): { folder: LinkedFolder; out: boolean } | null {
    let found: { folder: LinkedFolder; out: boolean } | null = null;
    const look = (folders: readonly LinkedFolder[], out: boolean) => {
      for (const folder of folders)
        if (isInside(path, folder.path) && (!found || folder.path.length > found.folder.path.length)) found = { folder, out };
    };
    look(this.chosen, false);
    look(this.without, true);
    return found;
  }
}

// What the folders window shows about its reads. failed: the one line at the top that says a read failed,
// with Try again for every read that failed. tree: the whole drive, left out when its top level could not be
// read.
export interface FoldersView {
  failed: boolean;
  tree: boolean;
}

export const foldersView = (failedReads: number, rootFailed: boolean): FoldersView => ({ failed: failedReads > 0, tree: !rootFailed });

// A folder that is no longer read, with how many tracks leave the library with it.
export interface RemovedFolder {
  folder: LinkedFolder;
  tracks: number;
}

// What Save asks before it sends, or null to send at once. allTracks: how many tracks the library holds
// from the account. With nothing ticked rpm reads nothing, so it asks about all of its tracks.
export function question(ticked: readonly LinkedFolder[], removed: readonly RemovedFolder[], allTracks: number, name: string): Sentence | null {
  if (ticked.length === 0) return allTracks > 0 ? sentence('Linked_RemoveAllBody', allTracks, name) : null;
  const taking = removed.filter((folder) => folder.tracks > 0);
  if (taking.length === 0) return null;
  return sentence(
    'Linked_RemoveFolderBody',
    taking.reduce((sum, folder) => sum + folder.tracks, 0),
    taking.map((folder) => folder.folder.path).join(', '),
  );
}

// Whether Save may send the choice. saved: the folders saved for the account when the picker opened. With
// nothing ticked and nothing saved, Save would send the same empty choice and add no music, so it waits for a
// ticked folder. With folders saved, nothing ticked is how a person removes all of them, and Save asks first
// (see question). The same rule is in the desktop's LinkedFolderChoice.CanSave; change both.
export const canSave = (ticked: readonly LinkedFolder[], saved: readonly LinkedFolder[]): boolean => ticked.length > 0 || saved.length > 0;

export type FolderSaves = Pick<CloudClient, 'folderCount' | 'setFolders'>;

// Saves the choice of folders of entry. When the change removes tracks from the library, it asks first, with
// the number from the cloud. saved: sent. kept: the person said no, or there is nothing to save (canSave).
// failed: a count or the save could not be sent. A count that could not be read is not zero, so nothing is
// saved without it.
export async function saveFolders(
  entry: LinkedSourceEntry,
  choice: FolderChoice,
  cloud: FolderSaves,
  ask: (question: Sentence) => Promise<boolean>,
): Promise<'saved' | 'kept' | 'failed'> {
  const ticked = [...choice.ticked];
  const leftOut = [...choice.leftOut];
  if (!canSave(ticked, entry.folders)) return 'kept';
  // A few counts at a time, so the cloud does not refuse some of them.
  const asking = limiter(4);
  const count = (folder: LinkedFolder) => asking(() => cloud.folderCount(entry.provider, folder.path));
  try {
    // Nothing ticked asks about the whole account, so no folder needs counting.
    const gone = ticked.length > 0 ? choice.removed(entry.folders) : [];
    const removed = await Promise.all(
      gone.map(async (folder): Promise<RemovedFolder> => {
        // The folders inside it that are still selected keep their tracks.
        const [all = 0, ...kept] = await Promise.all([folder, ...choice.within(folder)].map(count));
        return { folder, tracks: Math.max(0, all - kept.reduce((sum, tracks) => sum + tracks, 0)) };
      }),
    );

    const asked = question(ticked, removed, entry.trackCount, providerName(entry.provider));
    if (asked && !(await ask(asked))) return 'kept';

    await cloud.setFolders(entry.provider, ticked, leftOut);
    return 'saved';
  } catch {
    return 'failed';
  }
}

// A folder in the tree as the picker draws it: its depth, and whether it is open.
export interface FolderRow {
  folder: DriveFolder;
  depth: number;
  open: boolean;
}

// The tree as rows, with the folders of each open folder under it. levels holds the folders of each folder
// read so far, by its id, and the root under null. An open folder whose level is not read yet has no rows
// under it.
export function flatten(levels: ReadonlyMap<string | null, readonly DriveFolder[]>, open: ReadonlySet<string>): FolderRow[] {
  const rows: FolderRow[] = [];
  // A folder that is listed twice, or inside itself, is shown once: the rows are keyed by folder id.
  const seen = new Set<string>();
  const walk = (parent: string | null, depth: number) => {
    for (const folder of levels.get(parent) ?? []) {
      if (seen.has(folder.id)) continue;
      seen.add(folder.id);
      const opened = open.has(folder.id);
      rows.push({ folder, depth, open: opened });
      if (opened) walk(folder.id, depth + 1);
    }
  };
  walk(null, 0);
  return rows;
}
