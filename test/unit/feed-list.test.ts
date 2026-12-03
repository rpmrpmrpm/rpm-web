import { describe, expect, it, vi } from 'vitest';

import type { FeedItem, FeedPage, Post } from '../../src/api/community';
import { FeedList } from '../../src/views/feed/feed-list.svelte';

const post = (postId: string, over: Partial<Post> = {}): Post => ({
  ownerId: 'o',
  postId,
  authorName: 'O',
  hasAvatar: false,
  body: postId,
  song: null,
  createdAt: 0,
  ups: 0,
  downs: 0,
  score: 0,
  myVote: 0,
  replyCount: 0,
  authorDeleted: false,
  authorSupporter: false,
  authorDeveloper: false,
  recommend: null,
  ...over,
});

const everything = () => true;

const item = (postId: string): FeedItem => ({ kind: 'post', createdAt: 0, post: post(postId) });
const page = (ids: string[], next: number | null = null): FeedPage => ({ items: ids.map(item), next });

function later<T>() {
  let settle!: (value: T) => void;
  const promise = new Promise<T>((done) => (settle = done));
  return { promise, settle };
}

const noVotes = { votePost: vi.fn(), voteReview: vi.fn() };

describe('a feed list', () => {
  it('drops the answer to a read that a newer read overtook', async () => {
    const first = later<FeedPage | null>();
    const second = later<FeedPage | null>();
    const read = vi.fn().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const list = new FeedList({ read: read, everyone: true, emptyKey: 'Rpm_Feed_Empty', failedKey: 'Rpm_Profile_Offline', postMenus: false, votes: noVotes, takes: everything });
    const one = list.readFirst();
    const two = list.readFirst();
    second.settle(page(['new']));
    await two;
    first.settle(page(['old']));
    await one;
    expect(list.entries.map((entry) => entry.key)).toEqual(['post:new']);
  });

  it('follows empty pages to the first one with something on it', async () => {
    const read = vi.fn().mockResolvedValueOnce(page([], 3)).mockResolvedValueOnce(page([], 2)).mockResolvedValueOnce(page(['a'], 1));
    const list = new FeedList({ read: read, everyone: true, emptyKey: 'Rpm_Feed_Empty', failedKey: 'Rpm_Profile_Offline', postMenus: false, votes: noVotes, takes: everything });
    await list.readFirst();
    expect(list.entries.map((entry) => entry.key)).toEqual(['post:a']);
    expect(read.mock.calls.map(([before]) => before)).toEqual([null, 3, 2]);
    expect(list.quiet).toBeNull();
  });

  it('says it is empty only at the end, and that it could not be read when nothing came', async () => {
    const empty = new FeedList({ read: async () => page([]), everyone: true, emptyKey: 'Rpm_Feed_Empty', failedKey: 'Rpm_Profile_Offline', postMenus: false, votes: noVotes, takes: everything });
    await empty.readFirst();
    expect(empty.quiet).toBe('Rpm_Feed_Empty');

    const offline = new FeedList({ read: async () => Promise.reject(new Error('offline')), everyone: true, emptyKey: 'Rpm_Feed_Empty', failedKey: 'Rpm_Profile_Offline', postMenus: false, votes: noVotes, takes: everything });
    await offline.readFirst();
    expect(offline.quiet).toBe('Rpm_Profile_Offline');
    expect(offline.readAt).toBe(0);
  });

  it('adds a further page without the entries it already holds', async () => {
    const read = vi.fn().mockResolvedValueOnce(page(['a', 'b'], 5)).mockResolvedValueOnce(page(['b', 'c']));
    const list = new FeedList({ read: read, everyone: true, emptyKey: 'Rpm_Feed_Empty', failedKey: 'Rpm_Profile_Offline', postMenus: false, votes: noVotes, takes: everything });
    await list.readFirst();
    await list.more();
    expect(list.entries.map((entry) => entry.key)).toEqual(['post:a', 'post:b', 'post:c']);
    expect(list.hasMore).toBe(false);
  });

  it('applies only the answer to the latest vote on an entry', async () => {
    const first = later<Post | null>();
    const second = later<Post | null>();
    const votes = { votePost: vi.fn().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise), voteReview: vi.fn() };
    const list = new FeedList({ read: async () => page(['a']), everyone: true, emptyKey: 'Rpm_Feed_Empty', failedKey: 'Rpm_Profile_Offline', postMenus: false, votes: votes, takes: everything });
    await list.readFirst();
    const up = list.vote('post:a', 1);
    const back = list.vote('post:a', 0);
    second.settle(post('a', { ups: 0, myVote: 0 }));
    await back;
    first.settle(post('a', { ups: 1, myVote: 1 }));
    await up;
    const shown = list.entries[0]!.item;
    expect(shown.kind === 'post' && shown.post.myVote).toBe(0);
  });

  it('puts a new post at the top, and says it is empty when the last one is deleted', async () => {
    const list = new FeedList({ read: async () => page([]), everyone: false, emptyKey: 'Rpm_Profile_FeedEmptyOwn', failedKey: 'Rpm_Profile_Offline', postMenus: true, votes: noVotes, takes: everything });
    await list.readFirst();
    list.prepend(post('mine'));
    expect(list.quiet).toBeNull();
    list.remove(list.entries[0]!);
    expect(list.quiet).toBe('Rpm_Profile_FeedEmptyOwn');
  });

  it('keeps a post written while a read was on its way, when the answer does not have it yet', async () => {
    const answer = later<FeedPage | null>();
    const read = vi.fn().mockResolvedValueOnce(page(['old'])).mockReturnValueOnce(answer.promise);
    const list = new FeedList({ read: read, everyone: true, emptyKey: 'Rpm_Feed_Empty', failedKey: 'Rpm_Profile_Offline', postMenus: false, votes: noVotes, takes: everything });
    await list.readFirst();
    const reading = list.readFirst();
    list.prepend(post('mine'));
    answer.settle(page(['old']));
    await reading;
    expect(list.entries.map((entry) => entry.key)).toEqual(['post:mine', 'post:old']);
  });

  it('takes a written post only when it shows its kind, and only once it has been read', async () => {
    const recommendations = new FeedList({ read: async () => page([]), everyone: false, emptyKey: 'Rpm_Profile_RecommendationsEmptyOwn', failedKey: 'Rpm_Profile_Offline', postMenus: true, votes: noVotes, takes: (shown) => shown.kind === 'recommendation' });
    recommendations.prepend(post('early', { recommend: { kind: 'song', song: { artist: 'A', title: 'S', album: '' } } }));
    expect(recommendations.entries).toEqual([]);
    await recommendations.readFirst();
    recommendations.prepend(post('plain'));
    recommendations.prepend(post('tip', { recommend: { kind: 'song', song: { artist: 'A', title: 'S', album: '' } } }));
    expect(recommendations.entries.map((entry) => entry.item.kind)).toEqual(['recommendation']);
  });

  it('takes a deleted post out by its id', async () => {
    const list = new FeedList({ read: async () => page(['a', 'b']), everyone: false, emptyKey: 'Rpm_Profile_FeedEmpty', failedKey: 'Rpm_Profile_Offline', postMenus: true, votes: noVotes, takes: everything });
    await list.readFirst();
    list.removePost('a');
    expect(list.entries.map((entry) => entry.key)).toEqual(['post:b']);
  });
});
