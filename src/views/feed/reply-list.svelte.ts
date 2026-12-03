// The Replies tab of a person's page: the replies they wrote, newest first, each with the post it is under. Each
// says who it answered, quotes the post, and draws the reply with its votes, which work in place. A press on it
// opens the post's thread on its owner's page.
//
// What arrives on its own schedule follows FeedList, and the same rules keep each pair safe:
// - A read and an older read: each read takes a ticket (newest); an answer whose ticket is not the newest is
//   dropped.
// - A further page and a read: the page keeps the ticket it started under, and two further pages never run
//   together (readingMore).
// - Two votes on one reply: only the answer to the latest vote sent for that reply is applied (votesSent).

import type { AuthoredReply, AuthoredReplyPage, Community } from '../../api/community';

// How many empty pages in a row are read before stopping. Deleted replies and replies on hidden pages are left out
// after the server's read, so a page can come back empty while there is a next one.
const EMPTY_PAGES_IN_A_ROW = 5;

export class ReplyList {
  items = $state.raw<AuthoredReply[]>([]);
  // The string key of the line that says the list is empty or could not be read; null for none.
  quiet = $state<string | null>(null);

  private readAt = 0;
  private newest = 0;
  private readingMore = false;
  private next: number | null = null;
  private readonly votesSent = new Map<string, number>();

  constructor(
    private readonly read: (before: number | null) => Promise<AuthoredReplyPage | null>,
    private readonly votes: Pick<Community, 'voteReply'>,
    private readonly emptyKey: string,
  ) {}

  // Whether the first page was asked for: while it is on its way, and once it was read. A failed read is not
  // counted, so the next show asks again.
  get asked(): boolean {
    return this.readAt > 0;
  }

  get hasMore(): boolean {
    return this.next !== null;
  }

  get count(): number {
    return this.items.length;
  }

  async readFirst() {
    const ticket = ++this.newest;
    this.readAt = Date.now();
    let page: AuthoredReplyPage | null;
    let failed = false;
    try {
      page = await this.read(null);
    } catch {
      page = null;
      failed = true;
    }
    if (ticket !== this.newest) return;

    if (!page) {
      // A server older than the tabs has no such route: it answers 404, which reads as null.
      this.readAt = 0;
      if (this.items.length === 0) this.quiet = failed ? 'Rpm_Profile_Offline' : 'Rpm_Profile_TabNotReady';
      return;
    }

    this.votesSent.clear();
    this.next = page.next;
    this.items = page.items;
    this.quiet = this.items.length === 0 && this.next === null ? this.emptyKey : null;
    if (this.items.length === 0 && this.next !== null) await this.more();
  }

  // Reads the next page, and the ones after it while they come back empty.
  async more() {
    if (this.readingMore || this.next === null) return;
    this.readingMore = true;
    try {
      const ticket = this.newest;
      for (let empty = 0; this.next !== null && empty < EMPTY_PAGES_IN_A_ROW; empty++) {
        let page: AuthoredReplyPage | null;
        try {
          page = await this.read(this.next);
        } catch {
          return;
        }
        if (ticket !== this.newest || !page) return;

        this.next = page.next;
        const known = new Set(this.items.map((item) => item.reply.replyId));
        const added = page.items.filter((item) => !known.has(item.reply.replyId));
        this.items = [...this.items, ...added];
        if (added.length) break;
      }
      if (this.items.length === 0 && this.next === null) this.quiet = this.emptyKey;
    } finally {
      this.readingMore = false;
    }
  }

  // 1 up, -1 down, 0 to take the vote back. A failure leaves the counts as they were.
  async vote(replyId: string, value: number) {
    const item = this.items.find((held) => held.reply.replyId === replyId);
    if (!item) return;
    const sent = (this.votesSent.get(replyId) ?? 0) + 1;
    this.votesSent.set(replyId, sent);
    let answer;
    try {
      answer = await this.votes.voteReply(item.ownerId, item.post.postId, replyId, value);
    } catch {
      return;
    }
    if (!answer || this.votesSent.get(replyId) !== sent) return;
    this.items = this.items.map((held) => (held.reply.replyId === replyId ? { ...held, reply: answer } : held));
  }
}
