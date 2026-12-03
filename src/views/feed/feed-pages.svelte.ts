// What the Feed's pages hold, outside the components that draw them, so a page keeps its state while the pane is
// put away and brought back: a post with its replies, and the notifications. A person's page is PersonView, the edit
// page EditDraft.

import { LONGEST_PERSON_FEED_PAGE, type Notice, type Post, type Reply } from '../../api/community';
import { community } from '../../app';
import type { Sent } from '../../social/checked';

// A post with its replies, as the phones open it.
//
// Out of order: replies are read again after a send or a delete, and an answer that arrives after a newer read
// started is dropped (reads). A vote answer is applied only when it answers the latest vote on that reply
// (votesSent), or on the post (postVotes).
export class ThreadView {
  post = $state.raw<Post | null>(null);
  replies = $state.raw<Reply[]>([]);
  // The reply whose Reply key is open, with a box under it.
  answering = $state<string | null>(null);
  // The replies on the last shown level whose deeper answers were opened.
  opened = $state.raw<ReadonlySet<string>>(new Set());
  quiet = $state<string | null>(null);
  loaded = $state(false);

  private reads = 0;
  private postVotes = 0;
  private readonly votesSent = new Map<string, number>();

  constructor(
    readonly ownerId: string,
    readonly postId: string,
    post: Post | null,
    // The post changed here (a vote, a new reply). The lists that show it draw it again.
    private readonly onPostChanged: (post: Post) => void,
    // Sends a reply with the check for words that may offend, and asks the writer when the server holds it back.
    // Null when the writer chose to change the text.
    private readonly checked: <T>(send: (check: boolean) => Promise<T>) => Promise<T | null>,
  ) {
    this.post = post;
  }

  async load() {
    if (!this.post) this.post = await this.findPost();
    await this.readReplies();
  }

  // The post, when the thread was opened from a notification that carries only its ids: looked for on the first
  // page of its owner's feed, which holds their newest posts.
  private async findPost(): Promise<Post | null> {
    try {
      const page = await community.personFeed(this.ownerId, null, LONGEST_PERSON_FEED_PAGE, 'all');
      for (const item of page?.items ?? []) if (item.kind !== 'review' && item.post.postId === this.postId) return item.post;
      return null;
    } catch {
      return null;
    }
  }

  async readReplies() {
    const read = ++this.reads;
    let replies: Reply[];
    try {
      replies = await community.replies(this.ownerId, this.postId);
    } catch {
      if (read === this.reads) {
        this.quiet = 'Rpm_Profile_Offline';
        this.loaded = true;
      }
      return;
    }
    if (read !== this.reads) return;
    this.quiet = null;
    this.replies = replies;
    this.loaded = true;
  }

  async votePost(value: number) {
    const post = this.post;
    if (!post) return;
    const sent = ++this.postVotes;
    try {
      const answer = await community.votePost(post.ownerId, post.postId, value);
      if (answer && sent === this.postVotes) {
        this.post = answer;
        this.onPostChanged(answer);
      }
    } catch {
      // Signed out, offline or refused: the counts stay.
    }
  }

  // Sends a reply to the post (parentId null) or to a reply. 'kept' when the writer chose to change the text.
  async send(parentId: string | null, body: string): Promise<Sent> {
    try {
      const reply = await this.checked((check) => community.reply(this.ownerId, this.postId, parentId, body, check));
      if (!reply) return 'kept';
      this.replies = [...this.replies, reply];
      this.answering = null;
      if (this.post) {
        this.post = { ...this.post, replyCount: this.post.replyCount + 1 };
        this.onPostChanged(this.post);
      }
      return 'sent';
    } catch {
      return 'failed';
    }
  }

  async remove(reply: Reply) {
    try {
      await community.deleteReply(this.ownerId, this.postId, reply.replyId);
    } catch {
      this.quiet = 'Rpm_Profile_SendFailed';
      return;
    }
    // Read again: a reply with replies under it stays as a deleted one.
    await this.readReplies();
  }

  async voteReply(replyId: string, value: number) {
    const sent = (this.votesSent.get(replyId) ?? 0) + 1;
    this.votesSent.set(replyId, sent);
    try {
      const answer = await community.voteReply(this.ownerId, this.postId, replyId, value);
      if (!answer || this.votesSent.get(replyId) !== sent) return;
      this.replies = this.replies.map((reply) => (reply.replyId === replyId ? answer : reply));
    } catch {
      // The counts stay.
    }
  }

  toggleAnswer(replyId: string) {
    this.answering = this.answering === replyId ? null : replyId;
  }

  openBranch(replyId: string) {
    this.opened = new Set([...this.opened, replyId]);
  }
}

// The reader's notifications, newest first. Opening the page marks everything on its first page as read.
//
// Out of order: a further page is dropped when a read started since (reads), and two further pages never run
// together (readingMore).
export class NoticesView {
  items = $state.raw<Notice[]>([]);
  quiet = $state<string | null>(null);
  // The friend requests answered here, whose keys are taken away; and the ones being sent.
  answered = $state.raw<ReadonlySet<string>>(new Set());
  sending = $state.raw<ReadonlySet<string>>(new Set());

  private next: string | null = null;
  private reads = 0;
  private readingMore = false;

  constructor(private readonly onAllRead: () => void) {}

  get hasMore(): boolean {
    return this.next !== null;
  }

  async load() {
    const read = ++this.reads;
    let page;
    try {
      page = await community.notices(null);
    } catch {
      if (read === this.reads) this.quiet = 'Rpm_Profile_Offline';
      return;
    }
    if (read !== this.reads) return;
    this.items = page.items;
    this.next = page.next;
    this.quiet = page.items.length === 0 ? 'Rpm_Notify_Empty' : null;

    if (page.unread > 0 && page.newest) {
      try {
        await community.markRead(page.newest);
        this.onAllRead();
      } catch {
        // They stay unread, and are marked the next time the page opens.
      }
    }
  }

  async more() {
    if (this.readingMore || this.next === null) return;
    this.readingMore = true;
    const read = this.reads;
    try {
      const page = await community.notices(this.next);
      if (read !== this.reads) return;
      this.items = [...this.items, ...page.items];
      this.next = page.next;
    } catch {
      // The list ends here until the page is opened again.
      this.next = null;
    } finally {
      this.readingMore = false;
    }
  }

  // Sends an answer to a friend request and takes the keys away once it is sent.
  async answer(notice: Notice, accept: boolean) {
    this.sending = new Set([...this.sending, notice.id]);
    try {
      await (accept ? community.acceptFriend(notice.fromUserId) : community.removeFriend(notice.fromUserId));
      this.answered = new Set([...this.answered, notice.id]);
    } catch {
      // The keys stay, to try again.
    } finally {
      this.sending = new Set([...this.sending].filter((id) => id !== notice.id));
    }
  }
}
