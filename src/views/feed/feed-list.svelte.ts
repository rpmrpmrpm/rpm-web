// A list of feed cards, read a page at a time: everyone's feed, or one person's. It follows the pages as the
// column scrolls and sends votes.
//
// What arrives on its own schedule, and what keeps each pair safe. Every continuation runs on the one thread, so
// two of these never run at the same time; only their order varies.
// - A read and an older read: each read takes a ticket (newest). An answer whose ticket is not the newest is
//   dropped.
// - A further page and a read: the page keeps the ticket it started under and is dropped if a read started
//   since. Two further pages never run together (readingMore).
// - A vote answer and a read: the answer is applied by key to whatever entry holds that key now. A fresh read
//   that brought the same entry back is given the server's newer counts, which is correct.
// - Two votes on one entry: only the answer to the latest vote sent for that key is applied (votesSent), so a
//   slow first answer cannot overwrite the second.
// - A review read in full and a vote: the reader page shows the same entry, so a vote from either redraws both.
// - A post written here and a read on its way: the read may have been answered before the post existed. A post
//   written after the read was asked is put back at the top when the answer does not have it (written).

import type { Community, FeedItem, FeedPage, Post } from '../../api/community';

// How many empty pages in a row are read before stopping. A page is empty when everything on it was by a person
// the reader blocked; the server still gives the next page.
const EMPTY_PAGES_IN_A_ROW = 5;

// A post or a recommendation by its id; a review by its author and album, because two people's reviews of one record
// stand side by side.
export const keyOf = (item: FeedItem): string => (item.kind === 'review' ? `review:${item.review.userId}:${item.review.albumId}` : `post:${item.post.postId}`);

// The entry for a post this reader just wrote: a recommendation when it carries one.
export const itemOf = (post: Post): FeedItem => ({ kind: post.recommend ? 'recommendation' : 'post', createdAt: post.createdAt, post });

export class FeedEntry {
  item = $state.raw<FeedItem>(null!);

  constructor(
    readonly key: string,
    item: FeedItem,
  ) {
    this.item = item;
  }
}

// How a list reads and draws its entries.
export interface FeedListSettings {
  read: (before: number | null) => Promise<FeedPage | null>;
  // Everyone's feed: reviews carry their author's line, and names open the person's page. On a person's own page
  // every entry is theirs, so neither is drawn.
  everyone: boolean;
  // What the list says when it holds nothing, and when its first page could not be read: the connection, or for a
  // profile tab a server that does not have the tab yet.
  emptyKey: string;
  failedKey: string;
  // Give every post the key in its corner that opens its menu (delete or report), as a person's page does.
  postMenus: boolean;
  votes: Pick<Community, 'votePost' | 'voteReview'>;
  // The kinds of entry the list shows: a written post joins only a list that shows its kind.
  takes: (item: FeedItem) => boolean;
}

export class FeedList {
  entries = $state.raw<FeedEntry[]>([]);
  // The string key of the line that says the list is empty or could not be read; null for none.
  quiet = $state<string | null>(null);
  // When the first page was last asked for. 0 asks again the next time the list is shown.
  readAt = 0;

  private newest = 0;
  private readingMore = false;
  private next: number | null = null;
  private readonly votesSent = new Map<string, number>();
  // The posts written here, with when, until a read asked after them has answered.
  private written: { item: FeedItem; at: number }[] = [];

  readonly everyone: boolean;
  readonly postMenus: boolean;
  private readonly read: FeedListSettings['read'];
  private readonly emptyKey: string;
  private readonly failedKey: string;
  private readonly votes: FeedListSettings['votes'];
  private readonly takes: FeedListSettings['takes'];

  constructor(settings: FeedListSettings) {
    this.read = settings.read;
    this.everyone = settings.everyone;
    this.emptyKey = settings.emptyKey;
    this.failedKey = settings.failedKey;
    this.postMenus = settings.postMenus;
    this.votes = settings.votes;
    this.takes = settings.takes;
  }

  // Whether the first page was asked for: while it is on its way, and once it was read. A read that failed is not
  // counted, so the next show asks again.
  get asked(): boolean {
    return this.readAt > 0;
  }

  get count(): number {
    return this.entries.length;
  }

  get hasMore(): boolean {
    return this.next !== null;
  }

  async readFirst() {
    const ticket = ++this.newest;
    const askedAt = (this.readAt = Date.now());
    let page: FeedPage | null;
    try {
      page = await this.read(null);
    } catch {
      page = null;
    }
    if (ticket !== this.newest) return;

    if (!page) {
      // Read again on the next show: there is nothing on screen to keep.
      this.readAt = 0;
      if (this.entries.length === 0) this.quiet = this.failedKey;
      return;
    }

    this.votesSent.clear();
    this.next = page.next;
    this.written = this.written.filter((post) => post.at >= askedAt);
    const answered = new Set(page.items.map(keyOf));
    const missing = this.written.filter((post) => !answered.has(keyOf(post.item))).map((post) => post.item);
    this.entries = [...missing, ...page.items].map((item) => new FeedEntry(keyOf(item), item));
    this.quiet = this.entries.length === 0 && this.next === null ? this.emptyKey : null;
    if (this.entries.length === 0 && this.next !== null) await this.more();
  }

  // Reads the next page, and the ones after it while they come back empty.
  async more() {
    if (this.readingMore || this.next === null) return;
    this.readingMore = true;
    try {
      const ticket = this.newest;
      for (let empty = 0; this.next !== null && empty < EMPTY_PAGES_IN_A_ROW; empty++) {
        let page: FeedPage | null;
        try {
          page = await this.read(this.next);
        } catch {
          return;
        }
        if (ticket !== this.newest || !page) return;

        this.next = page.next;
        const known = new Set(this.entries.map((entry) => entry.key));
        const added = page.items.filter((item) => !known.has(keyOf(item))).map((item) => new FeedEntry(keyOf(item), item));
        this.entries = [...this.entries, ...added];
        if (added.length) break;
      }
      if (this.entries.length === 0 && this.next === null) this.quiet = this.emptyKey;
    } finally {
      this.readingMore = false;
    }
  }

  // A post changed somewhere else (its thread): its card is drawn again in its place.
  update(post: Post) {
    const entry = this.entries.find((held) => held.item.kind !== 'review' && held.item.post.postId === post.postId);
    if (entry && entry.item.kind !== 'review') entry.item = { kind: entry.item.kind, createdAt: entry.item.createdAt, post };
  }

  // A post just written, at the top of the list, when the list shows its kind and has been read. A list not read
  // yet reads it with the rest.
  prepend(post: Post) {
    const item = itemOf(post);
    if (!this.takes(item) || this.readAt === 0) return;
    this.written.push({ item, at: Date.now() });
    if (this.entries.some((entry) => entry.key === keyOf(item))) return;
    this.entries = [new FeedEntry(keyOf(item), item), ...this.entries];
    this.quiet = null;
  }

  // A post deleted elsewhere leaves the list.
  removePost(postId: string) {
    const entry = this.entries.find((held) => held.item.kind !== 'review' && held.item.post.postId === postId);
    if (entry) this.remove(entry);
  }

  // A post deleted here leaves the list.
  remove(entry: FeedEntry) {
    this.entries = this.entries.filter((held) => held !== entry);
    this.written = this.written.filter((post) => keyOf(post.item) !== entry.key);
    if (this.entries.length === 0 && this.next === null) this.quiet = this.emptyKey;
  }

  // 1 up, -1 down, 0 to take the vote back. A failure leaves the counts as they were, as on the phones.
  async vote(key: string, value: number) {
    const entry = this.entries.find((held) => held.key === key);
    if (!entry) return;
    const sent = (this.votesSent.get(key) ?? 0) + 1;
    this.votesSent.set(key, sent);

    let changed: FeedItem | null = null;
    try {
      const item = entry.item;
      if (item.kind !== 'review') {
        const answer = await this.votes.votePost(item.post.ownerId, item.post.postId, value);
        if (answer) changed = { ...item, post: answer };
      } else {
        const answer = await this.votes.voteReview(item.review.albumId, item.review.userId, value);
        if (answer) changed = { ...item, review: { ...item.review, ...answer } };
      }
    } catch {
      return;
    }

    if (!changed || this.votesSent.get(key) !== sent) return;
    const now = this.entries.find((held) => held.key === key);
    if (now) now.item = changed;
  }
}
