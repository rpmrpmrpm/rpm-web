// What the folder picker of a linked storage account says about the folders it shows: the total of the
// ticked folders at the foot, the count on a ticked row, the line under the chosen folder's name, and which
// folder the right pane shows. The same rules are in the desktop's LinkedPickerText; change both.

import type { DriveContents, DriveFolder, LinkedFolder, LinkedSourceEntry } from '../api/wire';
import { currentLanguage } from '../strings/loc';
import { sentence, type Sentence } from './card';

// The count of one ticked folder, as the picker knows it. A count that stopped early is not complete, and
// its numbers are the least there are.
export type Tally = 'counting' | 'failed' | { tracks: number; bytes: number; complete: boolean };

// What the foot of the window says. all: nothing is ticked, so rpm reads every folder.
export type Total =
  | { kind: 'all' }
  | { kind: 'counting'; folders: number }
  | { kind: 'failed' }
  | { kind: 'sum'; tracks: number; atLeast: boolean; folders: number; bytes: number };

// Whether path is inside the folder at outer.
const isInside = (path: string, outer: string): boolean => path.toLowerCase().startsWith(outer.toLowerCase().replace(/\/+$/, '') + '/');

// The total of the ticked folders. A folder inside another ticked folder is counted by that folder, so it
// adds to the number of folders only. One count that failed makes the total unknown: a smaller number
// would look exact and be wrong.
export function footerTotal(ticked: readonly LinkedFolder[], tallies: ReadonlyMap<string, Tally>): Total {
  if (ticked.length === 0) return { kind: 'all' };
  const outer = ticked.filter((folder) => !ticked.some((other) => other !== folder && isInside(folder.path, other.path)));
  const counts = outer.map((folder) => tallies.get(folder.id));
  if (counts.includes('failed')) return { kind: 'failed' };
  let tracks = 0;
  let bytes = 0;
  let atLeast = false;
  for (const count of counts) {
    if (count === undefined || count === 'counting' || count === 'failed') return { kind: 'counting', folders: ticked.length };
    tracks += count.tracks;
    bytes += count.bytes;
    atLeast ||= !count.complete;
  }
  return { kind: 'sum', tracks, atLeast, folders: ticked.length, bytes };
}

const tracksText = (tracks: number, atLeast: boolean): Sentence =>
  atLeast ? sentence('Linked_TrackCountAtLeast', tracks) : tracks === 1 ? sentence('Linked_TrackCountOne') : sentence('Linked_TrackCount', tracks);

const foldersText = (folders: number): Sentence => (folders === 1 ? sentence('Linked_FolderCountOne') : sentence('Linked_FolderCount', folders));

// The total in words, one piece per fact, to be joined with a middle dot.
export function totalText(total: Total): Sentence[] {
  switch (total.kind) {
    case 'all':
      return [sentence('Linked_ReadsAll')];
    case 'counting':
      return [sentence('Linked_Counting'), foldersText(total.folders)];
    case 'failed':
      return [sentence('Linked_CountFailed')];
    case 'sum':
      return [tracksText(total.tracks, total.atLeast), foldersText(total.folders), ...(total.bytes > 0 ? [bytesText(total.bytes)] : [])];
  }
}

// The count on the row of a ticked folder, or null while it is not known.
export function rowCount(tally: Tally | undefined): Sentence | null {
  return tally === undefined || tally === 'counting' || tally === 'failed' ? null : tracksText(tally.tracks, !tally.complete);
}

const number = (value: number, digits: number): string =>
  new Intl.NumberFormat(currentLanguage(), { maximumFractionDigits: digits, useGrouping: false }).format(value);

// A size in the unit that keeps the number small, as the desktop's track lists write it.
export function bytesText(bytes: number): Sentence {
  if (bytes >= 1024 ** 3) return sentence('Unit_GB', number(bytes / 1024 ** 3, 2));
  if (bytes >= 1024 ** 2) return sentence('Unit_MB', number(bytes / 1024 ** 2, 1));
  if (bytes >= 1024) return sentence('Unit_KB', number(bytes / 1024, 0));
  return sentence('Unit_Bytes', number(bytes, 0));
}

// The last part of a path: "OutKast" for "/Music/OutKast".
export function nameOf(path: string): string {
  const trimmed = path.replace(/\/+$/, '');
  return trimmed.slice(trimmed.lastIndexOf('/') + 1) || path;
}

// The folder the right pane shows: the one the person chose, else the first folder saved for the account,
// else the first suggested one. null is the root of the drive. It is worked out each time from what is
// known, so it does not matter which read arrives first. It takes the saved folders from the account, which
// do not change while the window is open, and not the ticks: ticking a folder in the pane must not move the
// pane into it.
export function chosenFolder(picked: DriveFolder | null, account: LinkedSourceEntry, suggested: readonly DriveFolder[] | null): DriveFolder | null {
  if (picked) return picked;
  const first = account.folders[0];
  if (first) return { id: first.id, path: first.path, name: nameOf(first.path) };
  return suggested?.[0] ?? null;
}

// The line under the chosen folder's name: the folder it is in, how many folders and tracks it holds, their
// formats and their size. Each piece is left out when there is nothing to say. A string is shown as it is.
export function summaryLine(contents: DriveContents, parentName: string | null): (string | Sentence)[] {
  const pieces: (string | Sentence)[] = [];
  if (parentName) pieces.push(parentName);
  if (contents.folders.length > 0) pieces.push(foldersText(contents.folders.length));
  if (contents.files.length > 0) {
    pieces.push(tracksText(contents.files.length, false));
    pieces.push([...new Set(contents.files.map((file) => file.format).filter(Boolean))].join(', '));
    const bytes = contents.files.reduce((sum, file) => sum + file.size, 0);
    if (bytes > 0) pieces.push(bytesText(bytes));
  }
  return pieces;
}

// Runs at most size of the tasks it is given at once; the others wait their turn in the order they came.
// The picker counts every ticked folder, and up to MAX_FOLDERS at once would make the provider refuse
// some of them.
export function limiter(size: number): <T>(task: () => Promise<T>) => Promise<T> {
  let running = 0;
  const waiting: (() => void)[] = [];
  return async <T>(task: () => Promise<T>): Promise<T> => {
    if (running >= size) await new Promise<void>((turn) => waiting.push(turn));
    else running++;
    try {
      return await task();
    } finally {
      // The place passes to the next task in line, or is given back.
      const next = waiting.shift();
      if (next) next();
      else running--;
    }
  };
}
