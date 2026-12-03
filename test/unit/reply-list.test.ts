import { describe, expect, it, vi } from 'vitest';

import type { AuthoredReply, AuthoredReplyPage, Post, Reply } from '../../src/api/community';
import { ReplyList } from '../../src/views/feed/reply-list.svelte';

const post: Post = {
  ownerId: 'o',
  postId: 'p',
  authorName: 'O',
  hasAvatar: false,
  body: 'Hi',
  song: null,
  createdAt: 0,
  ups: 0,
  downs: 0,
  score: 0,
  myVote: 0,
  replyCount: 1,
  authorDeleted: false,
  authorSupporter: false,
  authorDeveloper: false,
  recommend: null,
};

const reply = (replyId: string, over: Partial<Reply> = {}): Reply => ({
  postId: 'p',
  replyId,
  parentId: 'p',
  userId: 'u',
  authorName: 'U',
  hasAvatar: false,
  body: replyId,
  createdAt: 0,
  ups: 0,
  downs: 0,
  score: 0,
  myVote: 0,
  authorDeleted: false,
  deleted: false,
  authorSupporter: false,
  authorDeveloper: false,
  ...over,
});

const item = (replyId: string): AuthoredReply => ({ reply: reply(replyId), ownerId: 'o', post, parent: null });
const page = (ids: string[], next: number | null = null): AuthoredReplyPage => ({ items: ids.map(item), next });

function later<T>() {
  let settle!: (value: T) => void;
  const promise = new Promise<T>((done) => (settle = done));
  return { promise, settle };
}

const noVotes = { voteReply: vi.fn() };

describe('the replies a person wrote', () => {
  it('drops the answer to a read that a newer read overtook', async () => {
    const first = later<AuthoredReplyPage | null>();
    const read = vi.fn().mockReturnValueOnce(first.promise).mockResolvedValueOnce(page(['new']));
    const list = new ReplyList(read, noVotes, 'Rpm_Profile_RepliesEmpty');
    const reading = list.readFirst();
    await list.readFirst();
    first.settle(page(['old']));
    await reading;
    expect(list.items.map((one) => one.reply.replyId)).toEqual(['new']);
  });

  it('says the tab is not ready when the server has no such route, and asks again on the next show', async () => {
    const read = vi.fn().mockResolvedValueOnce(null).mockRejectedValueOnce(new Error('offline'));
    const list = new ReplyList(read, noVotes, 'Rpm_Profile_RepliesEmpty');
    await list.readFirst();
    expect(list.quiet).toBe('Rpm_Profile_TabNotReady');
    expect(list.asked).toBe(false);
    await list.readFirst();
    expect(list.quiet).toBe('Rpm_Profile_Offline');
  });

  it('reads on past empty pages, and says it is empty at the end', async () => {
    const read = vi.fn().mockResolvedValueOnce(page([], 5)).mockResolvedValueOnce(page([], 4)).mockResolvedValueOnce(page(['a'], 3)).mockResolvedValueOnce(page([], null));
    const list = new ReplyList(read, noVotes, 'Rpm_Profile_RepliesEmpty');
    await list.readFirst();
    expect(list.items.map((one) => one.reply.replyId)).toEqual(['a']);
    expect(list.hasMore).toBe(true);
    await list.more();
    expect(list.hasMore).toBe(false);
    expect(list.quiet).toBeNull();
    const empty = new ReplyList(async () => page([]), noVotes, 'Rpm_Profile_RepliesEmptyOwn');
    await empty.readFirst();
    expect(empty.quiet).toBe('Rpm_Profile_RepliesEmptyOwn');
  });

  it('applies only the answer to the latest vote on a reply', async () => {
    const first = later<Reply | null>();
    const votes = { voteReply: vi.fn().mockReturnValueOnce(first.promise).mockResolvedValueOnce(reply('a', { ups: 2, myVote: 1 })) };
    const list = new ReplyList(async () => page(['a']), votes, 'Rpm_Profile_RepliesEmpty');
    await list.readFirst();
    const slow = list.vote('a', -1);
    await list.vote('a', 1);
    first.settle(reply('a', { downs: 1, myVote: -1 }));
    await slow;
    expect(list.items[0]?.reply.myVote).toBe(1);
    expect(votes.voteReply).toHaveBeenCalledWith('o', 'p', 'a', 1);
  });
});
