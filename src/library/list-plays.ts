// How often this browser has started each of the account's lists. The totals go to the store (cloud/list-plays),
// where the desktop and the phones take them in, so their Quick selection ranks a list played here too. The
// desktop (ListPlayKeys, ListPlayCounter) and the phones (ListPlays) count and send the same way.
//
// A start is a start of the whole list: its Play key, Shuffle, Play in its menu, or a song pressed on the list's own
// page. Opening the page, adding to Now playing, or a song moving on is not a start.
//
// What travels is this browser's own total for each list, never a count to add on, so a lost answer or a retry
// writes the same number twice. This page shows nothing ranked by list plays, so the other devices' totals are not
// read.

import type { GeneratedList } from './playlists';

// The longest key the store takes, in UTF-16 units, which is how a JavaScript string counts its length.
const LONGEST_KEY = 300;

// Rows per request, the store's own limit. It refuses a larger report whole.
export const LIST_PLAYS_PER_PASS = 200;

// The marked songs, which this page works out itself. They are not one of the desktop's lists.
const MARKED_SONGS = 'favorites';

// A list the desktop cut, or a list somebody made, by its id in the store.
export type CountedList = { generated: Pick<GeneratedList, 'kind' | 'genre' | 'decade'> } | { playlistId: string };

// The key a list is counted under, the same on every app: `generated:<kind>|<genre>|<decade>` (the genre empty for
// every genre, the decade 0 for every decade), or `playlist:<id>`. Null for a list that is not counted.
export function listPlayKey(list: CountedList): string | null {
  let key: string;
  if ('generated' in list) {
    const { kind, genre, decade } = list.generated;
    if (!kind || kind === MARKED_SONGS) return null;
    key = `generated:${kind}|${genre ?? ''}|${decade ?? 0}`;
  } else {
    if (!list.playlistId.trim()) return null;
    key = `playlist:${list.playlistId}`;
  }
  return key.length <= LONGEST_KEY ? key : null;
}

export interface ListPlaysEntry {
  key: string;
  plays: number;
  lastPlayedAt: number;
}

export interface ListPlaysClient {
  sendListPlays(deviceId: string, lists: ListPlaysEntry[]): Promise<void>;
}

interface Own {
  plays: number;
  lastPlayedAt: number;
  // The total the store has taken.
  sent: number;
}

type KeyValue = Pick<Storage, 'getItem' | 'setItem'>;

const storeKey = (userId: string) => `rpm.listPlays.${userId}`;

export class ListPlays {
  private own: Record<string, Own> = {};
  private userId = '';
  // Moved on when the account changes. A pass that began before that marks nothing, or it would mark one account's
  // totals as sent in the next account's.
  private era = 0;

  constructor(private readonly store: KeyValue | null) {}

  open(userId: string) {
    this.era++;
    this.userId = userId;
    this.own = read(this.store, userId);
  }

  close() {
    this.era++;
    this.userId = '';
    this.own = {};
  }

  // Counts one start. at: unix milliseconds. Saved at once, because a tab can be closed without warning.
  note(key: string, at: number) {
    if (!this.userId || !key) return;
    const mine = (this.own[key] ??= { plays: 0, lastPlayedAt: 0, sent: 0 });
    mine.plays += 1;
    mine.lastPlayedAt = Math.max(mine.lastPlayedAt, at);
    this.save();
  }

  // Sends the totals the store does not have yet, one pass's worth. Nothing retries: a pass that fails leaves the
  // totals unsent, and the next pass sends them again.
  async sync(client: ListPlaysClient, mine: string): Promise<void> {
    const era = this.era;
    const due = Object.entries(this.own)
      .filter(([, row]) => row.plays > row.sent)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .slice(0, LIST_PLAYS_PER_PASS)
      .map(([key, row]) => ({ key, plays: row.plays, lastPlayedAt: row.lastPlayedAt }));
    if (!due.length) return;
    try {
      await client.sendListPlays(mine, due);
    } catch {
      return;
    }
    if (era !== this.era) return;
    // Marked with the totals that were sent. A start counted since is still unsent, and goes next time.
    for (const row of due) {
      const held = this.own[row.key];
      if (held) held.sent = row.plays;
    }
    this.save();
  }

  private save() {
    try {
      this.store?.setItem(storeKey(this.userId), JSON.stringify(this.own));
    } catch {
      // A private window may refuse to store. The totals stay for this visit.
    }
  }
}

function read(store: KeyValue | null, userId: string): Record<string, Own> {
  try {
    const raw: unknown = JSON.parse(store?.getItem(storeKey(userId)) ?? '{}');
    if (!raw || typeof raw !== 'object') return {};
    const own: Record<string, Own> = {};
    for (const [key, row] of Object.entries(raw as Record<string, Partial<Own>>)) {
      if (Number.isInteger(row?.plays) && Number.isInteger(row?.lastPlayedAt) && Number.isInteger(row?.sent)) own[key] = row as Own;
    }
    return own;
  } catch {
    return {};
  }
}
