// A person's page: their profile as last read, and its five tabs: All posts, Reviews, Favourites, Replies and
// Recommendations. A tab is read the first time it is shown and kept after that; only the shown tab follows the column
// as it scrolls. The same tabs as the desktop's PersonTabs.
//
// What arrives on its own schedule: each tab follows its own rules (FeedList, ReplyList, FavoritesView). forget()
// replaces every tab, so an answer to a read made before it lands on a tab nobody draws.

import { LONGEST_PERSON_FEED_PAGE, type Community, type Person, type Post } from '../../api/community';
import { icons } from '../../design/icons';
import type { Tab } from '../edit/form';
import { FavoritesView, type FavoritesReads } from './favorites-view.svelte';
import { FeedList } from './feed-list.svelte';
import { ReplyList } from './reply-list.svelte';

export type ProfileTab = 'all' | 'reviews' | 'favorites' | 'replies' | 'recommendations';

export const PROFILE_TABS: readonly (Tab & { id: ProfileTab })[] = [
  { id: 'all', label: 'Rpm_Profile_TabAll', glyph: icons.feed },
  { id: 'reviews', label: 'Rpm_Profile_TabReviews', glyph: icons.star },
  { id: 'favorites', label: 'Rpm_Profile_TabFavorites', glyph: icons.heart },
  { id: 'replies', label: 'Rpm_Profile_TabReplies', glyph: icons.reply },
  { id: 'recommendations', label: 'Rpm_Profile_TabRecommendations', glyph: icons.bullhorn },
];

export type PersonReads = FavoritesReads & Pick<Community, 'person' | 'personFeed' | 'personReplies' | 'votePost' | 'voteReview' | 'voteReply'>;

// A list the column reads further into as it nears the foot.
export interface Pager {
  readonly hasMore: boolean;
  readonly count: number;
  more(): Promise<void>;
}

interface Tabs {
  all: FeedList;
  reviews: FeedList;
  recommendations: FeedList;
  replies: ReplyList;
  favorites: FavoritesView;
}

export class PersonView {
  profile = $state.raw<Person | null>(null);
  // The profile has been asked for once, so the page can say what it found.
  loaded = $state(false);
  tab = $state<ProfileTab>('all');
  private tabs = $state.raw<Tabs>(null!);

  constructor(
    readonly userId: string,
    readonly own: boolean,
    private readonly community: PersonReads,
    // The reader changed their own Favourites switch and the server took it.
    private readonly published: (own: Person) => Promise<void>,
  ) {
    this.tabs = this.newTabs();
  }

  get all(): FeedList {
    return this.tabs.all;
  }

  get reviews(): FeedList {
    return this.tabs.reviews;
  }

  get recommendations(): FeedList {
    return this.tabs.recommendations;
  }

  get replies(): ReplyList {
    return this.tabs.replies;
  }

  get favorites(): FavoritesView {
    return this.tabs.favorites;
  }

  private newTabs(): Tabs {
    const { community, userId, own } = this;
    const feedOf = (show: 'all' | 'reviews' | 'recommendations') => (before: number | null) => community.personFeed(userId, before, LONGEST_PERSON_FEED_PAGE, show);
    // Each key is written in full: the web table holds only the keys the code names, so a key built at run time is
    // missing from it.
    const words = (mine: string, theirs: string) => (own ? mine : theirs);
    return {
      all: new FeedList({
        read: feedOf('all'),
        everyone: false,
        emptyKey: words('Rpm_Profile_FeedEmptyOwn', 'Rpm_Profile_FeedEmpty'),
        failedKey: 'Rpm_Profile_Offline',
        postMenus: true,
        votes: community,
        takes: () => true,
      }),
      reviews: new FeedList({
        read: feedOf('reviews'),
        everyone: false,
        emptyKey: words('Rpm_Profile_ReviewsEmptyOwn', 'Rpm_Profile_ReviewsEmpty'),
        failedKey: 'Rpm_Profile_TabNotReady',
        postMenus: false,
        votes: community,
        takes: (item) => item.kind === 'review',
      }),
      recommendations: new FeedList({
        read: feedOf('recommendations'),
        everyone: false,
        emptyKey: words('Rpm_Profile_RecommendationsEmptyOwn', 'Rpm_Profile_RecommendationsEmpty'),
        failedKey: 'Rpm_Profile_TabNotReady',
        postMenus: true,
        votes: community,
        takes: (item) => item.kind === 'recommendation',
      }),
      replies: new ReplyList((before) => community.personReplies(userId, before), community, words('Rpm_Profile_RepliesEmptyOwn', 'Rpm_Profile_RepliesEmpty')),
      favorites: new FavoritesView(community, userId, own, this.published),
    };
  }

  // Forgets every tab, so each is read again when it is next shown: the person was blocked or unblocked.
  forget() {
    this.tabs = this.newTabs();
  }

  // Reads the shown tab the first time it is shown.
  readShown(): Promise<void> {
    const tabs = this.tabs;
    switch (this.tab) {
      case 'all':
        return tabs.all.asked ? Promise.resolve() : tabs.all.readFirst();
      case 'reviews':
        return tabs.reviews.asked ? Promise.resolve() : tabs.reviews.readFirst();
      case 'recommendations':
        return tabs.recommendations.asked ? Promise.resolve() : tabs.recommendations.readFirst();
      case 'replies':
        return tabs.replies.asked ? Promise.resolve() : tabs.replies.readFirst();
      case 'favorites':
        return tabs.favorites.asked ? Promise.resolve() : tabs.favorites.read();
    }
  }

  pick(tab: ProfileTab): Promise<void> {
    this.tab = tab;
    return this.readShown();
  }

  // The shown tab's list, which the column reads further into; null for Favourites, which reads on Show all.
  get pager(): Pager | null {
    switch (this.tab) {
      case 'all':
        return this.tabs.all;
      case 'reviews':
        return this.tabs.reviews;
      case 'recommendations':
        return this.tabs.recommendations;
      case 'replies':
        return this.tabs.replies;
      case 'favorites':
        return null;
    }
  }

  // A post the reader just wrote on their own page, at the top of the tabs that show it and were read already.
  prepend(post: Post) {
    if (!this.own) return;
    this.tabs.all.prepend(post);
    this.tabs.recommendations.prepend(post);
  }

  // A post changed elsewhere (its thread): every tab that shows it draws it again.
  update(post: Post) {
    this.tabs.all.update(post);
    this.tabs.recommendations.update(post);
  }

  // A post deleted here leaves every tab.
  removePost(postId: string) {
    this.tabs.all.removePost(postId);
    this.tabs.recommendations.removePost(postId);
  }

  // The profile, or null when it could not be read: the page then shows the list's own line about the connection.
  async readProfile(): Promise<Person | null> {
    try {
      return await this.community.person(this.userId);
    } catch {
      return null;
    }
  }
}
