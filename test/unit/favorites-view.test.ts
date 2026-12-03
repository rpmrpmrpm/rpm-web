import { describe, expect, it, vi } from 'vitest';

import type { FavoriteSection, FavoriteSong, Favorites, Person } from '../../src/api/community';
import { FavoritesView, type FavoritesReads } from '../../src/views/feed/favorites-view.svelte';

const song = (title: string): FavoriteSong => ({ artist: 'A', title, album: 'R', albumId: null, addedAt: 0 });
const section = <T>(items: T[], next: number | null = null): FavoriteSection<T> => ({ items, next });
const none = <T>(): FavoriteSection<T> => ({ items: [], next: null });

const favorites = (over: Partial<Favorites> = {}): Favorites => ({ shown: true, songs: none(), albums: none(), stations: none(), ...over });

const own = (sharesFavorites: boolean, favoritesSince: number) => ({ userId: 'me', sharesFavorites, favoritesSince }) as Person;

function later<T>() {
  let settle!: (value: T) => void;
  const promise = new Promise<T>((done) => (settle = done));
  return { promise, settle };
}

function reads(over: Partial<FavoritesReads> = {}): FavoritesReads {
  return {
    personFavorites: vi.fn().mockResolvedValue(favorites()),
    favoriteSongs: vi.fn().mockResolvedValue(null),
    favoriteAlbums: vi.fn().mockResolvedValue(null),
    favoriteStations: vi.fn().mockResolvedValue(null),
    setSharesFavorites: vi.fn().mockResolvedValue(null),
    ...over,
  };
}

const view = (community: FavoritesReads, isOwn: boolean, published = vi.fn().mockResolvedValue(undefined)) => new FavoritesView(community, 'u', isOwn, published);

describe('the Favourites tab', () => {
  it('shows the sections that have something', async () => {
    const tab = view(reads({ personFavorites: vi.fn().mockResolvedValue(favorites({ songs: section([song('a')]) })) }), false);
    await tab.read();
    expect(tab.quiet).toBeNull();
    expect(tab.sections?.songs.items.map((item) => item.title)).toEqual(['a']);
    expect(tab.asked).toBe(true);
  });

  it('says the tab is not ready when the server has no such route, and asks again on the next show', async () => {
    const tab = view(reads({ personFavorites: vi.fn().mockResolvedValue(null) }), false);
    await tab.read();
    expect(tab.quiet).toBe('Rpm_Profile_TabNotReady');
    expect(tab.asked).toBe(false);
  });

  it('says it is offline when the read fails, which is not an empty tab', async () => {
    const tab = view(reads({ personFavorites: vi.fn().mockRejectedValue(new Error('down')) }), false);
    await tab.read();
    expect(tab.quiet).toBe('Rpm_Profile_Offline');
    expect(tab.sections).toBeNull();
  });

  it('says another person does not share them, and gives the reader their switch, off, on their own page', async () => {
    const hidden = reads({ personFavorites: vi.fn().mockResolvedValue(favorites({ shown: false })) });
    const theirs = view(hidden, false);
    await theirs.read();
    expect(theirs.quiet).toBe('Rpm_Profile_FavoritesHidden');
    expect(theirs.sharing).toBeNull();

    const mine = view(hidden, true);
    await mine.read();
    expect(mine.quiet).toBeNull();
    expect(mine.sharing).toBe(false);
  });

  it('says an empty tab is empty, in the owner\'s words on their own page, with the switch on', async () => {
    const theirs = view(reads(), false);
    await theirs.read();
    expect(theirs.quiet).toBe('Rpm_Profile_FavoritesEmpty');
    const mine = view(reads(), true);
    await mine.read();
    expect(mine.quiet).toBe('Rpm_Profile_FavoritesEmptyOwn');
    expect(mine.sharing).toBe(true);
  });

  it('drops the answer to a read that a newer read overtook', async () => {
    const first = later<Favorites | null>();
    const read = vi.fn().mockReturnValueOnce(first.promise).mockResolvedValueOnce(favorites({ songs: section([song('new')]) }));
    const tab = view(reads({ personFavorites: read }), false);
    const slow = tab.read();
    await tab.read();
    first.settle(favorites({ songs: section([song('old')]) }));
    await slow;
    expect(tab.sections?.songs.items.map((item) => item.title)).toEqual(['new']);
  });

  it('reads the rest of a section on Show all, at most ten further pages', async () => {
    let page = 0;
    const more = vi.fn().mockImplementation(async () => section([song(`p${++page}`)], 100 - page));
    const tab = view(reads({ personFavorites: vi.fn().mockResolvedValue(favorites({ songs: section([song('a')], 100) })), favoriteSongs: more }), false);
    await tab.read();
    await tab.sections!.songs.showAll();
    expect(more).toHaveBeenCalledTimes(10);
    expect(more.mock.calls[0]).toEqual(['u', 100]);
    expect(more.mock.calls[1]).toEqual(['u', 99]);
    expect(tab.sections!.songs.items).toHaveLength(11);
    expect(tab.sections!.songs.hasMore).toBe(true);
  });

  it('stops Show all at a page that could not be read, and keeps the key to try again', async () => {
    const more = vi.fn().mockResolvedValueOnce(section([song('b')], 50)).mockRejectedValueOnce(new Error('down'));
    const tab = view(reads({ personFavorites: vi.fn().mockResolvedValue(favorites({ songs: section([song('a')], 100) })), favoriteSongs: more }), false);
    await tab.read();
    await tab.sections!.songs.showAll();
    expect(tab.sections!.songs.items.map((item) => item.title)).toEqual(['a', 'b']);
    expect(tab.sections!.songs.hasMore).toBe(true);
    expect(tab.sections!.songs.reading).toBe(false);
  });

  it('drops a Show all page that arrives after the tab was read again', async () => {
    const slow = later<FavoriteSection<FavoriteSong> | null>();
    const first = favorites({ songs: section([song('a')], 100) });
    const tab = view(reads({ personFavorites: vi.fn().mockResolvedValue(first), favoriteSongs: vi.fn().mockReturnValueOnce(slow.promise) }), false);
    await tab.read();
    const old = tab.sections!.songs;
    const showing = old.showAll();
    await tab.read();
    slow.settle(section([song('late')]));
    await showing;
    expect(tab.sections!.songs.items.map((item) => item.title)).toEqual(['a']);
  });

  it('turns sharing on: tells the publisher, then reads the tab again', async () => {
    const after = favorites({ songs: section([song('a')]) });
    const order: string[] = [];
    const community = reads({
      personFavorites: vi.fn().mockResolvedValueOnce(favorites({ shown: false })).mockImplementationOnce(async () => (order.push('read'), after)),
      setSharesFavorites: vi.fn().mockResolvedValue(own(true, 7)),
    });
    const published = vi.fn().mockImplementation(async (person: Person) => void order.push(`published ${person.favoritesSince}`));
    const tab = view(community, true, published);
    await tab.read();
    await tab.setSharing(true);
    expect(community.setSharesFavorites).toHaveBeenCalledWith(true);
    expect(order).toEqual(['published 7', 'read']);
    expect(tab.sharing).toBe(true);
    expect(tab.switching).toBe(false);
    expect(tab.trouble).toBeNull();
  });

  it('leaves the switch where it was and says so when the change could not be sent', async () => {
    for (const answer of [() => Promise.resolve(null), () => Promise.reject(new Error('down'))]) {
      const community = reads({ personFavorites: vi.fn().mockResolvedValue(favorites({ shown: false })), setSharesFavorites: vi.fn().mockImplementation(answer) });
      const published = vi.fn();
      const tab = view(community, true, published);
      await tab.read();
      await tab.setSharing(true);
      expect(tab.sharing).toBe(false);
      expect(tab.trouble).toBe('Rpm_Profile_TabNotReady');
      expect(published).not.toHaveBeenCalled();
      expect(tab.switching).toBe(false);
    }
  });

  it('sends one change at a time', async () => {
    const answer = later<Person | null>();
    const community = reads({ personFavorites: vi.fn().mockResolvedValue(favorites({ shown: false })), setSharesFavorites: vi.fn().mockReturnValue(answer.promise) });
    const tab = view(community, true);
    await tab.read();
    const first = tab.setSharing(true);
    await tab.setSharing(true);
    answer.settle(own(true, 1));
    await first;
    expect(community.setSharesFavorites).toHaveBeenCalledTimes(1);
  });

  it('forgets what it read, so the next show reads again', async () => {
    const tab = view(reads(), false);
    await tab.read();
    tab.forget();
    expect(tab.asked).toBe(false);
    expect(tab.sections).toBeNull();
    expect(tab.quiet).toBeNull();
  });
});
