import { describe, expect, it, vi } from 'vitest';

import { answersName, Community, favoriteKey, LONGEST_FAVORITES_SEND, mayOffend, readFeedPage, readNoticePage, readPerson, replyTree, type FavoriteChange, type Reply } from '../../src/api/community';
import { Api, ApiError, type TokenSource } from '../../src/api/http';

const tokens: TokenSource = { accessToken: async () => 'token' };
const answer = (status: number, body: unknown = {}) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const noWait = async () => {};

function client(...answers: Response[]) {
  const fetcher = vi.fn();
  for (const one of answers) fetcher.mockResolvedValueOnce(one);
  const community = new Community(new Api('/api/', tokens, fetcher as typeof fetch, noWait));
  const sent = (index = 0) => {
    const [url, init] = fetcher.mock.calls[index] as [string, RequestInit];
    return { url, method: init.method, body: init.body ? JSON.parse(String(init.body)) : undefined };
  };
  return { community, fetcher, sent };
}

const reply = (replyId: string, parentId: string): Reply => ({
  postId: 'p',
  replyId,
  parentId,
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
});

describe('a feed page', () => {
  it('keeps the posts and reviews it can draw, in order, and leaves out a kind it does not know', () => {
    const page = readFeedPage({
      items: [
        { kind: 'post', createdAt: 3, post: { postId: 'a', ownerId: 'o', body: 'Hello', ups: 2, replyCount: 1, song: { artist: 'X', title: 'Y', album: 'Z' } } },
        { kind: 'poll', createdAt: 2, poll: {} },
        { kind: 'review', createdAt: 1, review: { albumId: 'al', userId: 'u', rating: 7, albumTitle: 'T', albumArtist: 'A', albumYear: 1999 } },
        { kind: 'post', createdAt: 0 },
      ],
      next: 42,
    });
    expect(page.items.map((item) => item.kind)).toEqual(['post', 'review']);
    expect(page.next).toBe(42);
    const [post, review] = page.items;
    expect(post?.kind === 'post' && post.post.song?.title).toBe('Y');
    expect(post?.kind === 'post' && post.post.myVote).toBe(0);
    expect(review?.kind === 'review' && review.review.albumYear).toBe(1999);
  });

  it('ends when next is missing', () => {
    expect(readFeedPage({ items: [] }).next).toBeNull();
  });
});

describe('a person', () => {
  it('reads what a server leaves out as nothing, and sharing as on', () => {
    const person = readPerson({ userId: 'u', displayName: 'Ann' });
    expect(person).toMatchObject({ supporter: false, hasBanner: false, listening: null, counts: null, friendship: 'none', blocked: false, badges: [], sharesListening: true, pageGround: '' });
  });

  it('reads the banner source, the friendship and what plays', () => {
    const person = readPerson({ userId: 'u', bannerSource: 'Listening', friendship: 'incoming', listening: { artist: 'A', title: 'T', album: 'L', at: 5 }, counts: { albums: 2, tracks: 9 } });
    expect(person.bannerFollowsListening).toBe(true);
    expect(person.friendship).toBe('incoming');
    expect(person.listening).toMatchObject({ artist: 'A', title: 'T', at: 5 });
    expect(person.counts).toEqual({ albums: 2, tracks: 9 });
  });

  it('is not found, not an error, when there is no profile', async () => {
    const { community } = client(answer(404));
    expect(await community.person('nobody')).toBeNull();
  });

  it('is an error when the server fails', async () => {
    const { community } = client(answer(500), answer(500), answer(500));
    await expect(community.person('u')).rejects.toBeInstanceOf(ApiError);
  });
});

describe('a thread', () => {
  it('lays replies out under their parents, in reading order', () => {
    const lines = replyTree('p', [reply('a', 'p'), reply('b', 'p'), reply('a1', 'a'), reply('a1x', 'a1')]);
    expect(lines.map((line) => `${line.reply.replyId}:${line.depth}`)).toEqual(['a:0', 'a1:1', 'a1x:2', 'b:0']);
  });

  it('shows a reply whose parent is missing at the top level, so none is lost', () => {
    const lines = replyTree('p', [reply('a', 'gone')]);
    expect(lines).toHaveLength(1);
    expect(lines[0]?.depth).toBe(0);
  });
});

describe('notifications', () => {
  it('keeps the kinds it knows, and names the newest of any kind for marking read', () => {
    const page = readNoticePage({
      items: [
        { id: 'n3', kind: 'somethingNew', fromUserId: 'x' },
        { id: 'n2', kind: 'vote', fromUserId: 'x', count: 4 },
        { id: 'n1', kind: 'friendRequest', fromUserId: 'y' },
      ],
      unread: 2,
      next: 'n1',
    });
    expect(page.items.map((notice) => notice.id)).toEqual(['n2', 'n1']);
    expect(page.newest).toBe('n3');
    expect(page.items[0]?.count).toBe(4);
    expect(page.items[1]?.count).toBe(1);
    expect(page.unread).toBe(2);
    expect(page.next).toBe('n1');
  });
});

describe('the calls', () => {
  it('asks for at most the largest feed page, before the last one', async () => {
    const { community, sent } = client(answer(200, { items: [] }));
    await community.feed(1234, 500);
    expect(sent().url).toBe('/api/feed?limit=30&before=1234');
  });

  it('sends a post with its song, and a reply with its parent', async () => {
    const song = { artist: 'A', title: 'T', album: 'L' };
    const { community, sent } = client(answer(200, { postId: 'p', ownerId: 'me' }), answer(200, { replyId: 'r', postId: 'p' }));
    await community.createPost('Hi', song, { check: false, recommend: null });
    await community.reply('owner', 'p', 'r0', 'Yes', false);
    expect(sent(0)).toMatchObject({ url: '/api/profile/posts', method: 'POST', body: { body: 'Hi', song } });
    expect(sent(1)).toMatchObject({ url: '/api/profiles/owner/posts/p/replies', method: 'POST', body: { body: 'Yes', parentId: 'r0' } });
  });

  it('reports a post by its id, and a reply by its own, with the reason and a note only when there is one', async () => {
    const { community, sent } = client(answer(200), answer(200));
    await community.reportPost('o', 'p', null, 'spam', null);
    await community.reportPost('o', 'p', 'r', 'other', 'Rude');
    expect(sent(0).body).toEqual({ targetType: 'post', ownerId: 'o', postId: 'p', targetId: 'p', reason: 'spam' });
    expect(sent(1).body).toEqual({ targetType: 'reply', ownerId: 'o', postId: 'p', targetId: 'r', reason: 'other', note: 'Rude' });
  });

  it('reports a person, with the post that led to it when there is one', async () => {
    const { community, sent } = client(answer(200), answer(200));
    await community.reportUser('u', 'impersonation', null, null);
    await community.reportUser('u', 'hate', 'Note', { ownerId: 'o', postId: 'p' });
    expect(sent(0)).toMatchObject({ url: '/api/reports', method: 'POST' });
    expect(sent(0).body).toEqual({ targetType: 'user', targetId: 'u', reason: 'impersonation' });
    expect(sent(1).body).toEqual({ targetType: 'user', targetId: 'u', ownerId: 'o', postId: 'p', reason: 'hate', note: 'Note' });
  });

  it('reads the counts a vote on a review answers', async () => {
    const { community, sent } = client(answer(200, { ups: 3, downs: 1, score: 2, myVote: 1, body: 'x' }));
    expect(await community.voteReview('al', 'au', 1)).toEqual({ ups: 3, downs: 1, score: 2, myVote: 1 });
    expect(sent()).toMatchObject({ url: '/api/albums/al/reviews/au/vote', method: 'POST', body: { value: 1 } });
  });

  it('sends the badges with the one shown, and the ground as stored', async () => {
    const { community, sent } = client(answer(200), answer(200));
    await community.setBadges(['first-spin', 'rock'], 'rock', '#2563EB');
    await community.setPageGround('backdrop:vinyl');
    expect(sent(0)).toMatchObject({ url: '/api/profile/badges', method: 'PUT', body: { unlocked: ['first-spin', 'rock'], badge: 'rock', badgeColour: '#2563EB' } });
    expect(sent(1)).toMatchObject({ url: '/api/profile/ground', method: 'PUT', body: { ground: 'backdrop:vinyl' } });
  });
});

const post = (extra: Record<string, unknown> = {}) => ({ postId: 'p', ownerId: 'o', body: 'Hi', ...extra });

describe('recommendations', () => {
  it('keeps a recommendation of a song, an album or a station, and the developer mark', () => {
    const page = readFeedPage({
      items: [
        { kind: 'recommendation', createdAt: 4, post: post({ authorDeveloper: true, recommend: { kind: 'song', song: { artist: 'A', title: 'S', album: 'L' } } }) },
        { kind: 'recommendation', createdAt: 3, post: post({ recommend: { kind: 'album', album: { artist: 'A', title: 'L', year: 1999, albumKey: 'k' } } }) },
        { kind: 'recommendation', createdAt: 2, post: post({ recommend: { kind: 'station', station: { uuid: 'st', name: 'Radio', streamUrl: 'https://x' } } }) },
        { kind: 'review', createdAt: 1, review: { albumId: 'al', userId: 'u', authorDeveloper: true } },
      ],
    });
    expect(page.items.map((item) => item.kind)).toEqual(['recommendation', 'recommendation', 'recommendation', 'review']);
    const [song, album, station, review] = page.items;
    expect(song?.kind === 'recommendation' && song.post.authorDeveloper).toBe(true);
    expect(song?.kind === 'recommendation' && song.post.recommend).toEqual({ kind: 'song', song: { artist: 'A', title: 'S', album: 'L', albumId: null } });
    expect(album?.kind === 'recommendation' && album.post.recommend).toEqual({ kind: 'album', album: { artist: 'A', title: 'L', year: 1999, albumId: null, albumKey: 'k' } });
    expect(station?.kind === 'recommendation' && station.post.recommend?.kind === 'station' && station.post.recommend.station.name).toBe('Radio');
    expect(review?.kind === 'review' && review.review.authorDeveloper).toBe(true);
  });

  it('leaves out a recommendation this build cannot draw: a playlist, a newer kind, or one with nothing named', () => {
    const page = readFeedPage({
      items: [
        { kind: 'recommendation', post: post({ recommend: { kind: 'playlist', playlist: { ownerId: 'o', playlistId: 'l', name: 'L' } } }) },
        { kind: 'recommendation', post: post({ recommend: { kind: 'song', song: { artist: 'A', title: '' } } }) },
        { kind: 'recommendation', post: post() },
        { kind: 'post', post: post({ recommend: { kind: 'video' } }) },
        { kind: 'post', post: post() },
      ],
    });
    expect(page.items.map((item) => item.kind)).toEqual(['post']);
    expect(page.items[0]?.kind === 'post' && page.items[0].post.recommend).toBeNull();
  });

  it('sends a recommendation as a post with its note, and asks for the check only when told to', async () => {
    const { community, sent } = client(answer(200, post()), answer(200, post()));
    const recommend = { kind: 'album' as const, album: { artist: 'A', title: 'L', year: 2001, albumId: null, albumKey: null } };
    await community.createPost('Listen', null, { check: true, recommend });
    await community.createPost('Plain', null, { check: false, recommend: null });
    expect(sent(0).body).toEqual({ body: 'Listen', song: null, check: true, recommend: { kind: 'album', album: { artist: 'A', title: 'L', year: 2001 } } });
    expect(sent(1).body).toEqual({ body: 'Plain', song: null });
  });
});

describe('a post that may offend', () => {
  it('is held back with the words when the check finds some, and nothing is posted', async () => {
    const { community } = client(answer(422, { error: 'this may offend', mayOffend: true, words: ['bad'] }));
    const error = await community.createPost('bad', null, { check: true, recommend: null }).catch((caught: unknown) => caught);
    expect(mayOffend(error)).toBe(true);
  });

  it('is not a held-back post when a 422 says something else, or for another failure', async () => {
    const { community } = client(answer(422, { error: 'other' }), answer(500));
    expect(mayOffend(await community.reply('o', 'p', null, 'x', true).catch((caught: unknown) => caught))).toBe(false);
    expect(mayOffend(await community.reply('o', 'p', null, 'x', true).catch((caught: unknown) => caught))).toBe(false);
  });

  it('sends the check with a reply only when told to', async () => {
    const { community, sent } = client(answer(200, { replyId: 'r' }), answer(200, { replyId: 'r' }));
    await community.reply('o', 'p', 'r0', 'Yes', true);
    await community.reply('o', 'p', null, 'No', false);
    expect(sent(0).body).toEqual({ body: 'Yes', parentId: 'r0', check: true });
    expect(sent(1).body).toEqual({ body: 'No', parentId: null });
  });
});

describe('a person, with what the profile tabs added', () => {
  it('reads what an older server leaves out as off, with no dot and the glow on', () => {
    expect(readPerson({ userId: 'u' })).toMatchObject({
      username: '',
      displayNameChangedAt: 0,
      developer: false,
      bio: '',
      sharesFavorites: false,
      favoritesSince: 0,
      sharesPresence: false,
      online: null,
      glow: true,
    });
  });

  it('reads the dot, the description and the switches', () => {
    const person = readPerson({ userId: 'u', username: 'ann', developer: true, bio: 'Hi @bob', sharesFavorites: true, favoritesSince: 7, sharesPresence: true, online: false, glow: false, displayNameChangedAt: 9 });
    expect(person).toMatchObject({ username: 'ann', developer: true, bio: 'Hi @bob', sharesFavorites: true, favoritesSince: 7, sharesPresence: true, online: false, glow: false, displayNameChangedAt: 9 });
    expect(readPerson({ userId: 'u', online: true }).online).toBe(true);
  });
});

describe('a mention notification', () => {
  it('is kept, and points at the reply it is in', () => {
    const page = readNoticePage({ items: [{ id: 'n', kind: 'mention', fromUserId: 'x', ownerId: 'o', postId: 'p', replyId: 'r' }] });
    expect(page.items[0]).toMatchObject({ kind: 'mention', ownerId: 'o', postId: 'p', replyId: 'r' });
  });
});

describe('the tabs of a person page', () => {
  const mixed = {
    items: [
      { kind: 'post', createdAt: 3, post: post() },
      { kind: 'review', createdAt: 2, review: { albumId: 'al', userId: 'u' } },
      { kind: 'recommendation', createdAt: 1, post: post({ recommend: { kind: 'song', song: { artist: 'A', title: 'S', album: '' } } }) },
    ],
    next: 9,
  };

  it('asks for one kind, and keeps only that kind when an older server answers everything', async () => {
    const { community, sent } = client(answer(200, mixed));
    const page = await community.personFeed('u', 5, 20, 'reviews');
    expect(sent().url).toBe('/api/profiles/u/feed?limit=20&before=5&show=reviews');
    expect(page?.items.map((item) => item.kind)).toEqual(['review']);
    expect(page?.next).toBe(9);
  });

  it('stops paging recommendations when the answer was mixed, because an older server holds none', async () => {
    const { community } = client(answer(200, mixed));
    const page = await community.personFeed('u', null, 20, 'recommendations');
    expect(page?.items.map((item) => item.kind)).toEqual(['recommendation']);
    expect(page?.next).toBeNull();
  });

  it('asks for everything without a show', async () => {
    const { community, sent } = client(answer(200, mixed));
    const page = await community.personFeed('u', null, 20, 'all');
    expect(sent().url).toBe('/api/profiles/u/feed?limit=20');
    expect(page?.items).toHaveLength(3);
  });

  it('reads the replies a person wrote, with the post each is under, and leaves out a deleted one', async () => {
    const { community, sent } = client(
      answer(200, {
        items: [
          { reply: { replyId: 'r1', postId: 'p', userId: 'u', body: 'Yes' }, ownerId: 'o', post: post({ authorName: 'Olga' }), parent: { userId: 'x', authorName: 'Xan' } },
          { reply: { replyId: 'r2', postId: 'p', userId: 'u', body: 'No' }, ownerId: 'o', post: post({ authorName: 'Olga' }) },
          { reply: { replyId: 'r3', deleted: true }, ownerId: 'o', post: post() },
          { reply: { replyId: 'r4' }, ownerId: 'o' },
        ],
        next: 3,
      }),
    );
    const page = await community.personReplies('u', 8);
    expect(sent().url).toBe('/api/profiles/u/replies?limit=20&before=8');
    expect(page?.items.map((item) => item.reply.replyId)).toEqual(['r1', 'r2']);
    expect(page?.next).toBe(3);
    expect(page && answersName(page.items[0]!)).toBe('Xan');
    expect(page && answersName(page.items[1]!)).toBe('Olga');
  });

  it('says a tab is not ready when an older server has no such route', async () => {
    const { community } = client(answer(404), answer(404));
    expect(await community.personReplies('u', null)).toBeNull();
    expect(await community.personFavorites('u')).toBeNull();
  });
});

describe('favourites on a person page', () => {
  it('reads the first page of each section, and leaves out a station that names nothing', async () => {
    const { community, sent } = client(
      answer(200, {
        shown: true,
        songs: { items: [{ artist: 'A', title: 'S', album: 'L', addedAt: 3 }], next: 3 },
        albums: { items: [{ artist: 'A', title: 'L', year: 1999, albumKey: 'k', addedAt: 2 }] },
        stations: { items: [{ station: { uuid: 'st', name: 'Radio', streamUrl: 'https://x' }, addedAt: 1 }, { station: null, addedAt: 0 }] },
      }),
    );
    const favorites = await community.personFavorites('u');
    expect(sent().url).toBe('/api/profiles/u/favorites');
    expect(favorites?.shown).toBe(true);
    expect(favorites?.songs).toEqual({ items: [{ artist: 'A', title: 'S', album: 'L', albumId: null, addedAt: 3 }], next: 3 });
    expect(favorites?.albums.items[0]).toEqual({ artist: 'A', title: 'L', year: 1999, albumId: null, albumKey: 'k', addedAt: 2 });
    expect(favorites?.albums.next).toBeNull();
    expect(favorites?.stations.items.map((item) => item.station.name)).toEqual(['Radio']);
  });

  it('reads a person who does not share them as hidden', async () => {
    const { community } = client(answer(200, { shown: false }));
    expect(await community.personFavorites('u')).toEqual({ shown: false, songs: { items: [], next: null }, albums: { items: [], next: null }, stations: { items: [], next: null } });
  });

  it('reads further pages of one section', async () => {
    const { community, sent } = client(answer(200, { items: [{ artist: 'A', title: 'S' }], next: null }), answer(200, { items: [] }), answer(200, { items: [] }));
    const songs = await community.favoriteSongs('u', 3);
    await community.favoriteAlbums('u', null);
    await community.favoriteStations('u', 1);
    expect(sent(0).url).toBe('/api/profiles/u/favorites/songs?limit=50&before=3');
    expect(sent(1).url).toBe('/api/profiles/u/favorites/albums?limit=50');
    expect(sent(2).url).toBe('/api/profiles/u/favorites/stations?limit=50&before=1');
    expect(songs?.items[0]?.title).toBe('S');
  });

  it('turns sharing on and answers the own page', async () => {
    const { community, sent } = client(answer(200, { userId: 'me', sharesFavorites: true, favoritesSince: 5 }));
    const own = await community.setSharesFavorites(true);
    expect(sent()).toMatchObject({ url: '/api/profile/favorites-sharing', method: 'PUT', body: { sharesFavorites: true } });
    expect(own?.favoritesSince).toBe(5);
  });

  it('sends changes to the hearts, at most two hundred at a time, and nothing for none', async () => {
    const change: FavoriteChange = { kind: 'song', on: true, changedAt: 2, addedAt: 1, artist: 'A', title: 'S', album: 'L', year: 0 };
    const { community, fetcher, sent } = client(answer(200, { stored: 1 }));
    expect(await community.sendFavorites([])).toBe(0);
    expect(fetcher).not.toHaveBeenCalled();
    expect(await community.sendFavorites([change])).toBe(1);
    expect(sent()).toMatchObject({ url: '/api/profile/favorites', method: 'PUT', body: { items: [change] } });
    await expect(community.sendFavorites(Array.from({ length: LONGEST_FAVORITES_SEND + 1 }, () => change))).rejects.toThrow();
  });

  it('keys two changes to one heart alike, whatever the case and spaces', () => {
    const song = (artist: string, title: string, album: string): FavoriteChange => ({ kind: 'song', on: true, changedAt: 0, addedAt: 0, artist, title, album, year: 0 });
    expect(favoriteKey(song(' Ann ', 'Song', 'LP'))).toBe(favoriteKey(song('ann', 'SONG ', 'lp')));
    expect(favoriteKey(song('Ann', 'Song', 'LP'))).not.toBe(favoriteKey(song('Ann', 'Song', 'EP')));
    expect(favoriteKey({ kind: 'album', on: true, changedAt: 0, addedAt: 0, artist: 'Ann', title: 'LP', year: 0 })).not.toBe(favoriteKey(song('Ann', 'LP', '')));
  });
});

describe('the dot and the glow', () => {
  it('turns the dot on, beats, and clears it with a call that outlives the page', async () => {
    const { community, fetcher, sent } = client(answer(200, { userId: 'me', sharesPresence: true }), new Response(null, { status: 204 }), new Response(null, { status: 204 }));
    expect((await community.setSharesPresence(true))?.sharesPresence).toBe(true);
    await community.beatPresence();
    await community.clearPresence();
    expect(sent(0)).toMatchObject({ url: '/api/profile/presence-sharing', method: 'PUT', body: { sharesPresence: true } });
    expect(sent(1)).toMatchObject({ url: '/api/profile/presence', method: 'PUT', body: undefined });
    expect(sent(2)).toMatchObject({ url: '/api/profile/presence', method: 'DELETE' });
    expect((fetcher.mock.calls[2] as [string, RequestInit])[1].keepalive).toBe(true);
  });

  it('turns the glow off', async () => {
    const { community, sent } = client(answer(200, { userId: 'me', glow: false }));
    expect((await community.setGlow(false))?.glow).toBe(false);
    expect(sent()).toMatchObject({ url: '/api/profile/glow', method: 'PUT', body: { glow: false } });
  });
});
