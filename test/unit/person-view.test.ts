import { describe, expect, it, vi } from 'vitest';

import type { FeedPage, Post, Recommend } from '../../src/api/community';
import { PersonView, PROFILE_TABS, type PersonReads } from '../../src/views/feed/person-view.svelte';
import { loadStrings, text } from '../../src/strings/loc';

const post = (postId: string, recommend: Recommend | null = null): Post => ({
  ownerId: 'u',
  postId,
  authorName: 'U',
  hasAvatar: false,
  body: postId,
  song: null,
  createdAt: 1,
  ups: 0,
  downs: 0,
  score: 0,
  myVote: 0,
  replyCount: 0,
  authorDeleted: false,
  authorSupporter: false,
  authorDeveloper: false,
  recommend,
});

const recommend: Recommend = { kind: 'song', song: { artist: 'A', title: 'T', album: 'R' } };
const feed = (...posts: Post[]): FeedPage => ({ items: posts.map((held) => ({ kind: held.recommend ? 'recommendation' : 'post', createdAt: 1, post: held })), next: null });

function reads(over: Partial<PersonReads> = {}): PersonReads {
  return {
    person: vi.fn().mockResolvedValue(null),
    personFeed: vi.fn().mockResolvedValue(feed()),
    personReplies: vi.fn().mockResolvedValue({ items: [], next: null }),
    personFavorites: vi.fn().mockResolvedValue({ shown: true, songs: { items: [], next: null }, albums: { items: [], next: null }, stations: { items: [], next: null } }),
    favoriteSongs: vi.fn(),
    favoriteAlbums: vi.fn(),
    favoriteStations: vi.fn(),
    setSharesFavorites: vi.fn(),
    votePost: vi.fn(),
    voteReview: vi.fn(),
    voteReply: vi.fn(),
    ...over,
  };
}

const page = (community: PersonReads, own = true) => new PersonView('u', own, community, vi.fn());

describe('a person\'s page', () => {
  it('has the five tabs, All posts first', () => {
    expect(PROFILE_TABS.map((tab) => tab.id)).toEqual(['all', 'reviews', 'favorites', 'replies', 'recommendations']);
  });

  it('reads a tab the first time it is shown, and not again when it is shown again', async () => {
    const community = reads();
    const person = page(community);
    await person.readShown();
    expect(community.personFeed).toHaveBeenCalledWith('u', null, 20, 'all');
    await person.pick('reviews');
    expect(community.personFeed).toHaveBeenLastCalledWith('u', null, 20, 'reviews');
    await person.pick('favorites');
    await person.pick('replies');
    await person.pick('recommendations');
    expect(community.personFeed).toHaveBeenLastCalledWith('u', null, 20, 'recommendations');
    await person.pick('all');
    await person.pick('reviews');
    expect(community.personFeed).toHaveBeenCalledTimes(3);
    expect(community.personFavorites).toHaveBeenCalledTimes(1);
    expect(community.personReplies).toHaveBeenCalledTimes(1);
  });

  it('says a tab the server does not have yet is not ready, and All posts that it is offline', async () => {
    const community = reads({ personFeed: vi.fn().mockResolvedValue(null) });
    const person = page(community);
    await person.readShown();
    expect(person.all.quiet).toBe('Rpm_Profile_Offline');
    await person.pick('reviews');
    expect(person.reviews.quiet).toBe('Rpm_Profile_TabNotReady');
    await person.pick('recommendations');
    expect(person.recommendations.quiet).toBe('Rpm_Profile_TabNotReady');
  });

  it('says empty tabs in the owner\'s words on their own page', async () => {
    const mine = page(reads());
    await mine.readShown();
    await mine.pick('reviews');
    await mine.pick('replies');
    await mine.pick('recommendations');
    expect([mine.all.quiet, mine.reviews.quiet, mine.replies.quiet, mine.recommendations.quiet]).toEqual([
      'Rpm_Profile_FeedEmptyOwn',
      'Rpm_Profile_ReviewsEmptyOwn',
      'Rpm_Profile_RepliesEmptyOwn',
      'Rpm_Profile_RecommendationsEmptyOwn',
    ]);
    const theirs = page(reads(), false);
    await theirs.readShown();
    await theirs.pick('reviews');
    expect([theirs.all.quiet, theirs.reviews.quiet]).toEqual(['Rpm_Profile_FeedEmpty', 'Rpm_Profile_ReviewsEmpty']);
  });

  it('puts a recommendation written here on All posts and Recommendations, and a plain post on All posts only', async () => {
    const person = page(reads());
    await person.readShown();
    await person.pick('recommendations');
    person.prepend(post('plain'));
    person.prepend(post('rec', recommend));
    expect(person.all.entries.map((entry) => entry.key)).toEqual(['post:rec', 'post:plain']);
    expect(person.recommendations.entries.map((entry) => entry.key)).toEqual(['post:rec']);
  });

  it('takes a deleted post off every tab that shows it', async () => {
    const rec = post('rec', recommend);
    const community = reads({ personFeed: vi.fn().mockImplementation(async (_u, _b, _l, show) => (show === 'reviews' ? feed() : feed(rec))) });
    const person = page(community);
    await person.readShown();
    await person.pick('recommendations');
    person.removePost('rec');
    expect(person.all.entries).toEqual([]);
    expect(person.recommendations.entries).toEqual([]);
  });

  it('pages the shown tab only, and Favourites not at all', async () => {
    const person = page(reads());
    expect(person.pager).toBe(person.all);
    await person.pick('replies');
    expect(person.pager).toBe(person.replies);
    await person.pick('favorites');
    expect(person.pager).toBeNull();
  });

  it('forgets every tab, so each is read again when it is next shown', async () => {
    const community = reads();
    const person = page(community);
    await person.readShown();
    await person.pick('favorites');
    person.forget();
    expect(person.favorites.asked).toBe(false);
    await person.readShown();
    expect(community.personFavorites).toHaveBeenCalledTimes(2);
    await person.pick('all');
    expect(community.personFeed).toHaveBeenCalledTimes(2);
  });
});

describe('the words on an empty tab', () => {
  // The web table holds only the keys the code names in full, so a key built at run time is missing from it and shows
  // as its own name. Each key is checked against the real English table.
  it('come from the table on the reader own page and on somebody else page, for every tab', async () => {
    await loadStrings('en');
    for (const own of [true, false]) {
      const person = page(reads(), own);
      const shown: string[] = [];
      for (const tab of PROFILE_TABS) {
        await person.pick(tab.id);
        const quiet = { all: person.all, reviews: person.reviews, recommendations: person.recommendations, replies: person.replies, favorites: person.favorites }[tab.id].quiet;
        expect(quiet, `${tab.id}, own ${own}`).not.toBeNull();
        shown.push(quiet!);
      }
      for (const key of shown) expect(text(key), key).not.toBe(key);
      expect(shown.every((key) => key.endsWith('Own')), `own ${own}`).toBe(own);
    }
  });
});
