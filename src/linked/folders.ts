// The folders ticked in the folder picker of a linked storage account, and what Save asks before it sends
// them. They are the same as the desktop's picker.

import type { CloudClient } from '../api/cloud';
import type { DriveFolder, LinkedFolder, LinkedSourceEntry } from '../api/wire';
import { providerName } from '../library/linked';
import { sentence, type Sentence } from './card';

// The most folders the cloud reads in one account. It refuses a longer list.
export const MAX_FOLDERS = 50;

export class FolderChoice {
  private chosen: LinkedFolder[];

  // chosen: the folders rpm reads now.
  constructor(chosen: readonly LinkedFolder[]) {
    this.chosen = [...chosen];
  }

  // The folders to send, in the order they were ticked.
  get ticked(): readonly LinkedFolder[] {
    return this.chosen;
  }

  isTicked(id: string): boolean {
    return this.chosen.some((folder) => folder.id === id);
  }

  // Ticks or unticks folder. false, with nothing changed, when it would be a folder past MAX_FOLDERS.
  set(folder: DriveFolder, ticked: boolean): boolean {
    if (ticked && !this.isTicked(folder.id) && this.chosen.length >= MAX_FOLDERS) return false;
    this.chosen = this.chosen.filter((chosen) => chosen.id !== folder.id);
    if (ticked) this.chosen.push({ id: folder.id, path: folder.path });
    return true;
  }

  // The folders in before that are no longer ticked.
  removed(before: readonly LinkedFolder[]): LinkedFolder[] {
    return before.filter((folder) => !this.isTicked(folder.id));
  }
}

// The last part of a path: "Vinyl rips" for "/Archive/Vinyl rips".
function nameOf(path: string): string {
  const trimmed = path.replace(/\/+$/, '');
  return trimmed ? trimmed.slice(trimmed.lastIndexOf('/') + 1) : path;
}

// The folders the picker lists first: the ticked ones, so a ticked folder deep in the drive can be
// unticked without opening the tree, then the suggested ones.
export function shortlist(ticked: readonly LinkedFolder[], suggested: readonly DriveFolder[]): DriveFolder[] {
  const listed: DriveFolder[] = ticked.map((folder) => ({ id: folder.id, path: folder.path, name: nameOf(folder.path) }));
  for (const folder of suggested) if (!listed.some((shown) => shown.id === folder.id)) listed.push(folder);
  return listed;
}

// A folder that is no longer ticked, with how many tracks the library holds from it.
// What the folders window shows about its reads. failed: the one line at the top that says a read failed,
// with Try again for every read that failed. suggested: what goes under the suggestions heading; 'hidden'
// leaves the heading out, when the suggestions could not be read and no folder is ticked. tree: the whole
// drive, left out when its top level could not be read.
export interface FoldersView {
  failed: boolean;
  suggested: 'hidden' | 'looking' | 'none' | 'list';
  tree: boolean;
}

export function foldersView(reads: {
  failedReads: number;
  suggestFailed: boolean;
  rootFailed: boolean;
  suggested: readonly DriveFolder[] | null;
  shortlisted: number;
}): FoldersView {
  const suggested = reads.suggestFailed
    ? reads.shortlisted > 0
      ? 'list'
      : 'hidden'
    : reads.suggested === null
      ? 'looking'
      : reads.suggested.length === 0
        ? 'none'
        : 'list';
  return { failed: reads.failedReads > 0, suggested, tree: !reads.rootFailed };
}

export interface RemovedFolder {
  folder: LinkedFolder;
  tracks: number;
}

// What Save asks before it sends, or null to send at once. allTracks: how many tracks the library holds
// from the account. Nothing ticked reads the whole account, so it asks about all of its tracks.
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

export type FolderSaves = Pick<CloudClient, 'folderCount' | 'setFolders'>;

// Saves the ticked folders of entry. When the change removes tracks from the library, it asks first, with
// the number from the cloud. saved: sent. kept: the person said no. failed: a count or the save could not
// be sent. A count that could not be read is not zero, so nothing is saved without it.
export async function saveFolders(
  entry: LinkedSourceEntry,
  choice: FolderChoice,
  cloud: FolderSaves,
  ask: (question: Sentence) => Promise<boolean>,
): Promise<'saved' | 'kept' | 'failed'> {
  const ticked = [...choice.ticked];
  try {
    // Nothing ticked asks about the whole account, so no folder needs counting.
    const removed: RemovedFolder[] = [];
    if (ticked.length > 0) for (const folder of choice.removed(entry.folders)) removed.push({ folder, tracks: await cloud.folderCount(entry.provider, folder.path) });

    const asked = question(ticked, removed, entry.trackCount, providerName(entry.provider));
    if (asked && !(await ask(asked))) return 'kept';

    await cloud.setFolders(entry.provider, ticked);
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
