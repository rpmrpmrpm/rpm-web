// The Favourites tab of a person's page: their hearted songs and albums and their saved stations, each section with
// its first page and "Show all" for the rest. On the reader's own page it holds the switch that shares them: at the
// top while off, under the sections while on.
//
// What arrives on its own schedule, and what keeps each pair safe:
// - A read and an older read: each read takes a ticket (newest); an answer whose ticket is not the newest is dropped.
// - A Show all page and a read: the sections belong to the read that made them, and a page is added only while that
//   read is still the newest (current). Two Show all runs on one section never run together (reading).
// - Two changes to the switch: one is sent at a time (switching); a second press while one is on its way is ignored.

import type { Community, FavoriteAlbum, FavoriteSection, FavoriteSong, FavoriteStation, Favorites, Person } from '../../api/community';

// How many further pages Show all reads into a section at most.
const SHOW_ALL_PAGES = 10;

export type FavoritesReads = Pick<Community, 'personFavorites' | 'favoriteSongs' | 'favoriteAlbums' | 'favoriteStations' | 'setSharesFavorites'>;

// One section, with the pages read into it so far.
export class FavoriteList<T> {
  items = $state.raw<T[]>([]);
  reading = $state(false);
  private next = $state<number | null>(null);

  constructor(
    first: FavoriteSection<T>,
    private readonly readPage: (from: number) => Promise<FavoriteSection<T> | null>,
    // Whether the read that made this section is still the newest.
    private readonly current: () => boolean,
  ) {
    this.items = first.items;
    this.next = first.next;
  }

  get hasMore(): boolean {
    return this.next !== null;
  }

  // Reads the rest, at most SHOW_ALL_PAGES further pages. A page that cannot be read stops it, and the key stays to
  // try again.
  async showAll() {
    if (this.reading) return;
    this.reading = true;
    try {
      for (let pages = 0; this.next !== null && pages < SHOW_ALL_PAGES; pages++) {
        let page: FavoriteSection<T> | null;
        try {
          page = await this.readPage(this.next);
        } catch {
          return;
        }
        if (!page || !this.current()) return;
        this.items = [...this.items, ...page.items];
        this.next = page.next;
      }
    } finally {
      this.reading = false;
    }
  }
}

export interface FavoriteSections {
  songs: FavoriteList<FavoriteSong>;
  albums: FavoriteList<FavoriteAlbum>;
  stations: FavoriteList<FavoriteStation>;
}

export class FavoritesView {
  // The sections, once read and shown; null before, and while the person does not share them.
  sections = $state.raw<FavoriteSections | null>(null);
  // The string key of the line the tab shows instead of, or over, the sections; null for none.
  // Rpm_Profile_FavoritesHidden takes the person's name.
  quiet = $state<string | null>(null);
  // The reader's own switch, as the last read said: null when it is not drawn (another person's page, or not read).
  sharing = $state<boolean | null>(null);
  switching = $state(false);
  // The string key of the line under the switch when a change could not be sent.
  trouble = $state<string | null>(null);

  private readAt = 0;
  private newest = 0;

  constructor(
    private readonly community: FavoritesReads,
    readonly userId: string,
    readonly own: boolean,
    // The reader changed their switch and the server took it: the publisher learns it, and publishes every heart when
    // it is on. The tab is read again after this.
    private readonly published: (own: Person) => Promise<void>,
  ) {}

  // Whether the tab was asked for: while the read is on its way, and once it was read. A failed read is not counted,
  // so the next show asks again.
  get asked(): boolean {
    return this.readAt > 0;
  }

  // Forgets what was read: the person was blocked or unblocked.
  forget() {
    this.newest++;
    this.readAt = 0;
    this.sections = null;
    this.quiet = null;
    this.sharing = null;
    this.trouble = null;
  }

  async read() {
    const ticket = ++this.newest;
    this.readAt = Date.now();
    let favorites: Favorites | null;
    let failed = false;
    try {
      favorites = await this.community.personFavorites(this.userId);
    } catch {
      favorites = null;
      failed = true;
    }
    if (ticket !== this.newest) return;

    if (!favorites) {
      // A server older than the tab has no such route: it answers 404, which reads as null.
      this.readAt = 0;
      if (!this.sections) this.quiet = failed ? 'Rpm_Profile_Offline' : 'Rpm_Profile_TabNotReady';
      return;
    }

    if (this.own) this.sharing = favorites.shown;
    if (!favorites.shown) {
      this.sections = null;
      this.quiet = this.own ? null : 'Rpm_Profile_FavoritesHidden';
      return;
    }

    const current = () => ticket === this.newest;
    this.sections = {
      songs: new FavoriteList(favorites.songs, (from) => this.community.favoriteSongs(this.userId, from), current),
      albums: new FavoriteList(favorites.albums, (from) => this.community.favoriteAlbums(this.userId, from), current),
      stations: new FavoriteList(favorites.stations, (from) => this.community.favoriteStations(this.userId, from), current),
    };
    const empty = !favorites.songs.items.length && !favorites.albums.items.length && !favorites.stations.items.length;
    this.quiet = empty ? (this.own ? 'Rpm_Profile_FavoritesEmptyOwn' : 'Rpm_Profile_FavoritesEmpty') : null;
  }

  // Turns the reader's sharing on or off. A change that is not taken leaves the switch where it was.
  async setSharing(on: boolean) {
    if (!this.own || this.switching) return;
    this.switching = true;
    this.trouble = null;
    try {
      let answer: Person | null;
      try {
        answer = await this.community.setSharesFavorites(on);
      } catch {
        answer = null;
      }
      if (!answer) {
        this.trouble = 'Rpm_Profile_TabNotReady';
        return;
      }
      this.sharing = answer.sharesFavorites;
      await this.published(answer);
      await this.read();
    } finally {
      this.switching = false;
    }
  }
}
