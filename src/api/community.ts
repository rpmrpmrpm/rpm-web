// The community: everyone's feed, a person's page, posts and replies, friends, blocks and notifications. The
// same routes and shapes as the desktop's RpmCommunityClient and the phones' clients.
//
// Not found is an answer here, not a failure: no profile, no post, a feed the server does not have. Those come
// back as null. Every other failure throws, so a caller never takes "could not be read" for "there is nothing".

import type { RadioStation } from '../radio/station';
import { reportNote } from '../social/names';
import { ApiError, type Api, type CallOptions } from './http';

// The longest post or reply the server takes, in characters.
export const LONGEST_POST = 2000;

// The largest pages the server gives.
export const LONGEST_FEED_PAGE = 30;
export const LONGEST_PERSON_FEED_PAGE = 20;
export const LONGEST_REPLIES_PAGE = 20;
export const LONGEST_FAVORITES_PAGE = 50;

// The most changes to the hearts one send carries. The server refuses a larger send whole.
export const LONGEST_FAVORITES_SEND = 200;

// A song attached to a post, or what a person plays now.
export interface Song {
  artist: string;
  title: string;
  album: string;
  albumId?: string | null;
}

// An album a recommendation names. year is 0 when not known. albumId is the community's id for the album when the
// app knew it. albumKey is set by the server, so an app sends none.
export interface AlbumRef {
  artist: string;
  title: string;
  year: number;
  albumId: string | null;
  albumKey: string | null;
}

// What a recommendation recommends: a song, an album or a radio station. A recommendation of a kind this build does
// not know (a playlist, or anything newer) is not read, and the feeds leave the whole post out.
export type Recommend = { kind: 'song'; song: Song } | { kind: 'album'; album: AlbumRef } | { kind: 'station'; station: RadioStation };

// What a person's page feed shows: everything, or one tab's kind. A server older than the tabs ignores it and
// answers everything, so the answer is filtered too (see Community.personFeed).
export type FeedShow = 'all' | 'reviews' | 'recommendations';

// A post on a person's page. The author is always the page's owner.
export interface Post {
  ownerId: string;
  postId: string;
  authorName: string;
  hasAvatar: boolean;
  body: string;
  song: Song | null;
  createdAt: number;
  ups: number;
  downs: number;
  score: number;
  // 1, -1 or 0: how the signed-in reader voted.
  myVote: number;
  replyCount: number;
  // The account was deleted: the name is empty and "Deleted user" is drawn instead.
  authorDeleted: boolean;
  authorSupporter: boolean;
  // One of rpm's developers: the name is drawn in the developers' colour, with their mark.
  authorDeveloper: boolean;
  // Set on a recommendation: the post's body is then its note, and may be empty. A post has a song or a
  // recommendation, not both.
  recommend: Recommend | null;
}

// A review as a feed carries it: the review's own fields and the album's, in one object.
export interface FeedReview {
  albumId: string;
  userId: string;
  authorName: string;
  hasAvatar: boolean;
  // Halves of a star, doubled: 1 to 10. Zero when the review has no rating.
  rating: number;
  body: string;
  createdAt: number;
  updatedAt: number;
  ups: number;
  downs: number;
  score: number;
  myVote: number;
  authorDeleted: boolean;
  albumArtist: string;
  albumTitle: string;
  albumYear: number;
  authorSupporter: boolean;
  authorDeveloper: boolean;
}

// The counts and the reader's vote, as a vote on a review answers them.
export interface VoteCounts {
  ups: number;
  downs: number;
  score: number;
  myVote: number;
}

// One entry of a feed: a post, a recommendation (a post with recommend set) or a review. Only entries this build can
// draw are kept (see readFeedPage).
export type FeedItem = { kind: 'post' | 'recommendation'; createdAt: number; post: Post } | { kind: 'review'; createdAt: number; review: FeedReview };

// A page of a feed, newest first. next is the "before" of the next page, null at the end. A page can be empty
// while next is set, when every entry on it was by a person the reader blocked.
export interface FeedPage {
  items: FeedItem[];
  next: number | null;
}

export interface Listening extends Song {
  // When it was sent, in Unix milliseconds.
  at: number;
}

export interface CollectionCounts {
  albums: number;
  tracks: number;
}

export type Friendship = 'self' | 'none' | 'requested' | 'incoming' | 'friends';

// A person's page, from profiles/{userId} (or profile for the reader's own).
export interface Person {
  userId: string;
  displayName: string;
  hasAvatar: boolean;
  avatarUpdatedAt: number;
  createdAt: number;
  supporter: boolean;
  hasBanner: boolean;
  bannerUpdatedAt: number;
  // Null when nothing plays, when it is old, or when the person turned sharing off.
  listening: Listening | null;
  counts: CollectionCounts | null;
  friendship: Friendship;
  blocked: boolean;
  // The banner shows the photo of the artist the person is playing, not an uploaded picture.
  bannerFollowsListening: boolean;
  badges: string[];
  // The badge shown under the name, by id, or empty.
  badge: string;
  // The badge's colour as #RRGGBB, or empty for the default.
  badgeColour: string;
  sharesListening: boolean;
  // What the page is drawn on, as the server stores it. See readGround.
  pageGround: string;
  // The @username, lower case, without the "@". Empty until it is chosen; it never changes after that.
  username: string;
  // When the display name last changed, Unix ms; 0 when it never did. Only the reader's own page carries it.
  displayNameChangedAt: number;
  // One of rpm's developers.
  developer: boolean;
  // The description under the badge, as the server keeps it. Empty when there is none.
  bio: string;
  // The page shows the person's hearted songs, albums and stations. Off until they turn it on.
  sharesFavorites: boolean;
  // When the reader turned that on, Unix ms; 0 while it is off. Only the reader's own page carries it.
  favoritesSince: number;
  // The person shows a dot by their name while they use rpm. Only the reader's own page carries it.
  sharesPresence: boolean;
  // On someone's page: true while they use rpm, false when not, null when they do not show it (no dot).
  online: boolean | null;
  // A supporter's photo sparkles on their page. On unless they turned it off.
  glow: boolean;
}

// A reply under a post or under another reply.
export interface Reply {
  postId: string;
  replyId: string;
  // The post id for a reply to the post itself, or the id of the reply it answers.
  parentId: string;
  userId: string;
  authorName: string;
  hasAvatar: boolean;
  body: string;
  createdAt: number;
  ups: number;
  downs: number;
  score: number;
  myVote: number;
  authorDeleted: boolean;
  // Deleted, but it has replies under it, so it keeps its place in the thread with no text.
  deleted: boolean;
  authorSupporter: boolean;
  authorDeveloper: boolean;
}

// Who wrote the reply that a reply answers.
export interface ReplyParent {
  userId: string;
  authorName: string;
  authorDeleted: boolean;
}

// One reply a person wrote, as their Replies tab shows it: the reply, the post it is under, the page the thread is
// on, and who wrote the reply it answers. parent is null for a reply to the post, and when the reader and that
// reply's author block each other.
export interface AuthoredReply {
  reply: Reply;
  ownerId: string;
  post: Post;
  parent: ReplyParent | null;
}

// A page of the replies a person wrote, newest first. A page can be short, or empty, while next is set: deleted
// replies and replies on hidden pages are left out after the read.
export interface AuthoredReplyPage {
  items: AuthoredReply[];
  next: number | null;
}

// Who a reply answers, for "Replied to {0}": the parent reply's author, else the post's. Empty for a deleted
// account; the caller writes its own word for that.
export function answersName(item: AuthoredReply): string {
  if (item.parent) return item.parent.authorDeleted ? '' : item.parent.authorName;
  return item.post.authorDeleted ? '' : item.post.authorName;
}

export interface FavoriteSong {
  artist: string;
  title: string;
  album: string;
  albumId: string | null;
  addedAt: number;
}

export interface FavoriteAlbum {
  artist: string;
  title: string;
  year: number;
  albumId: string | null;
  albumKey: string | null;
  addedAt: number;
}

// A radio station a person saved: the whole station, stream included, so it plays from their page.
export interface FavoriteStation {
  station: RadioStation;
  addedAt: number;
}

// One section of a person's favourites, or one page of it. next is the "before" of the next page, null at the end.
export interface FavoriteSection<T> {
  items: T[];
  next: number | null;
}

// A person's favourites: the first page of each section. shown is false, with every section empty, while the person
// does not share them, and when the reader and the person block each other.
export interface Favorites {
  shown: boolean;
  songs: FavoriteSection<FavoriteSong>;
  albums: FavoriteSection<FavoriteAlbum>;
  stations: FavoriteSection<FavoriteStation>;
}

// One change to the reader's hearts, for Community.sendFavorites. changedAt is when this device made it: the newest
// change wins on the server. addedAt is when the item was hearted, and orders the page. For an album, artist is the
// album artist and album is left out.
export interface FavoriteChange {
  kind: 'song' | 'album';
  on: boolean;
  changedAt: number;
  addedAt: number;
  artist: string;
  title: string;
  album?: string;
  year: number;
  albumId?: string;
}

const fold = (name: string | undefined) => (name ?? '').trim().toLowerCase();

// What two changes to the same heart share, so a queue keeps only the newest: the kind and the names folded as the
// server keys them.
export const favoriteKey = (change: FavoriteChange): string =>
  change.kind === 'album' ? `album#${fold(change.artist)}|${fold(change.title)}` : `song#${fold(change.artist)}|${fold(change.title)}|${fold(change.album)}`;

export const NOTICE_KINDS = ['reply', 'vote', 'friendRequest', 'friendAccepted', 'friendReview', 'badge', 'mention'] as const;
export type NoticeKind = (typeof NOTICE_KINDS)[number];

export interface Notice {
  id: string;
  kind: NoticeKind;
  fromUserId: string;
  fromName: string;
  fromHasAvatar: boolean;
  ownerId: string | null;
  postId: string | null;
  // For a mention in a reply: the reply.
  replyId: string | null;
  albumTitle: string | null;
  // How many votes a vote entry stands for; 1 otherwise.
  count: number;
  createdAt: number;
  read: boolean;
  badgeId: string | null;
}

export interface NoticePage {
  // Only the kinds this build knows.
  items: Notice[];
  // The id of the newest entry on the page, of any kind: what "mark read" names.
  newest: string | null;
  unread: number;
  next: string | null;
}

type Row = Record<string, unknown>;

const row = (raw: unknown): Row => (typeof raw === 'object' && raw !== null ? (raw as Row) : {});
const str = (value: unknown): string => (typeof value === 'string' ? value : '');
const num = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) ? value : 0);
const yes = (value: unknown): boolean => value === true;
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const isRow = (value: unknown): value is Row => typeof value === 'object' && value !== null;
const strOrNull = (value: unknown): string | null => (typeof value === 'string' && value ? value : null);
const next = (value: unknown): number | null => (typeof value === 'number' ? value : null);

function readSong(raw: unknown): Song | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const song = row(raw);
  return { artist: str(song.artist), title: str(song.title), album: str(song.album), albumId: typeof song.albumId === 'string' ? song.albumId : null };
}

const readVotes = (r: Row) => ({ ups: num(r.ups), downs: num(r.downs), score: num(r.score), myVote: num(r.myVote) });

// A station as the cloud carries it, with the fields of the other apps' CloudListenedStation.
function readStation(raw: unknown): RadioStation | null {
  if (!isRow(raw)) return null;
  return {
    uuid: str(raw.uuid),
    name: str(raw.name),
    streamUrl: str(raw.streamUrl),
    homepage: strOrNull(raw.homepage),
    favicon: strOrNull(raw.favicon),
    country: strOrNull(raw.country),
    countryCode: strOrNull(raw.countryCode),
    language: strOrNull(raw.language),
    tags: list(raw.tags).filter((tag): tag is string => typeof tag === 'string'),
    codec: strOrNull(raw.codec),
    bitrateKbps: num(raw.bitrateKbps),
    isHls: yes(raw.isHls),
  };
}

const wireStation = (station: RadioStation) => ({
  uuid: station.uuid,
  name: station.name,
  streamUrl: station.streamUrl,
  homepage: station.homepage ?? null,
  favicon: station.favicon ?? null,
  country: station.country ?? null,
  countryCode: station.countryCode ?? null,
  language: station.language ?? null,
  tags: station.tags ?? [],
  codec: station.codec ?? null,
  bitrateKbps: station.bitrateKbps ?? 0,
  isHls: station.isHls ?? false,
});

const readAlbumRef = (r: Row): AlbumRef => ({ artist: str(r.artist), title: str(r.title), year: num(r.year), albumId: strOrNull(r.albumId), albumKey: strOrNull(r.albumKey) });

// A recommendation this build can draw: a song, album or station with the field of its kind set and named. Null
// for anything else.
function readRecommend(raw: unknown): Recommend | null {
  if (!isRow(raw)) return null;
  const kind = str(raw.kind).toLowerCase();
  if (kind === 'song') {
    const song = readSong(raw.song);
    return song?.title ? { kind, song } : null;
  }
  if (kind === 'album' && isRow(raw.album)) {
    const album = readAlbumRef(raw.album);
    return album.title ? { kind, album } : null;
  }
  if (kind === 'station') {
    const station = readStation(raw.station);
    return station?.name ? { kind, station } : null;
  }
  return null;
}

// A recommendation as it is sent: what the reader does not have is left out.
function wireRecommend(recommend: Recommend) {
  switch (recommend.kind) {
    case 'song': {
      const { albumId, ...song } = recommend.song;
      return { kind: 'song', song: albumId ? { ...song, albumId } : song };
    }
    case 'album': {
      const { artist, title, year, albumId } = recommend.album;
      return { kind: 'album', album: albumId ? { artist, title, year, albumId } : { artist, title, year } };
    }
    case 'station':
      return { kind: 'station', station: wireStation(recommend.station) };
  }
}

export function readPost(raw: unknown): Post {
  const r = row(raw);
  if (!str(r.postId)) throw new ApiError(200, 'A post has no id.');
  return {
    ownerId: str(r.ownerId),
    postId: str(r.postId),
    authorName: str(r.authorName),
    hasAvatar: yes(r.hasAvatar),
    body: str(r.body),
    song: readSong(r.song),
    createdAt: num(r.createdAt),
    ...readVotes(r),
    replyCount: num(r.replyCount),
    authorDeleted: yes(r.authorDeleted),
    authorSupporter: yes(r.authorSupporter),
    authorDeveloper: yes(r.authorDeveloper),
    recommend: readRecommend(r.recommend),
  };
}

function readFeedReview(raw: unknown): FeedReview {
  const r = row(raw);
  return {
    albumId: str(r.albumId),
    userId: str(r.userId),
    authorName: str(r.authorName),
    hasAvatar: yes(r.hasAvatar),
    rating: num(r.rating),
    body: str(r.body),
    createdAt: num(r.createdAt),
    updatedAt: num(r.updatedAt),
    ...readVotes(r),
    authorDeleted: yes(r.authorDeleted),
    albumArtist: str(r.albumArtist),
    albumTitle: str(r.albumTitle),
    albumYear: num(r.albumYear),
    authorSupporter: yes(r.authorSupporter),
    authorDeveloper: yes(r.authorDeveloper),
  };
}

// The entries this build can draw, in order: a post, a recommendation whose kind it knows, and a review. A post
// that carries a recommendation is drawn only when the recommendation is of a kind this build knows. An entry of a
// kind a newer server sends is left out rather than drawn wrongly.
export function readFeedPage(raw: unknown): FeedPage {
  const page = row(raw);
  const items: FeedItem[] = [];
  for (const entry of list(page.items)) {
    const r = row(entry);
    const kind = str(r.kind).toLowerCase();
    if ((kind === 'post' || kind === 'recommendation') && isRow(r.post)) {
      const post = readPost(r.post);
      const carries = isRow(r.post.recommend);
      if (kind === 'post' ? carries && !post.recommend : !post.recommend) continue;
      items.push({ kind, createdAt: num(r.createdAt), post });
    } else if (kind === 'review' && isRow(r.review)) items.push({ kind: 'review', createdAt: num(r.createdAt), review: readFeedReview(r.review) });
  }
  return { items, next: next(page.next) };
}

// A page with only one kind of entry, for a profile tab. endWhenMixed ends the paging when the answer held other
// kinds: the server did not understand "show". That is right for recommendations, which such a server cannot hold.
function only(page: FeedPage, kind: FeedItem['kind'], endWhenMixed: boolean): FeedPage {
  const mine = page.items.filter((item) => item.kind === kind);
  return { items: mine, next: endWhenMixed && mine.length < page.items.length ? null : page.next };
}

// The replies this build can draw: a reply that is not deleted, under a post it has.
export function readAuthoredReplyPage(raw: unknown): AuthoredReplyPage {
  const page = row(raw);
  const items: AuthoredReply[] = [];
  for (const entry of list(page.items)) {
    const r = row(entry);
    if (!isRow(r.reply) || !str(r.reply.replyId) || yes(r.reply.deleted)) continue;
    if (!isRow(r.post) || !str(r.post.postId)) continue;
    const parent = isRow(r.parent) ? { userId: str(r.parent.userId), authorName: str(r.parent.authorName), authorDeleted: yes(r.parent.authorDeleted) } : null;
    items.push({ reply: readReply(r.reply), ownerId: str(r.ownerId), post: readPost(r.post), parent });
  }
  return { items, next: next(page.next) };
}

function readSection<T>(raw: unknown, read: (r: Row) => T | null): FavoriteSection<T> {
  const section = row(raw);
  const items: T[] = [];
  for (const entry of list(section.items)) {
    const item = isRow(entry) ? read(entry) : null;
    if (item) items.push(item);
  }
  return { items, next: next(section.next) };
}

const readFavoriteSong = (r: Row): FavoriteSong | null =>
  str(r.title) ? { artist: str(r.artist), title: str(r.title), album: str(r.album), albumId: strOrNull(r.albumId), addedAt: num(r.addedAt) } : null;

const readFavoriteAlbum = (r: Row): FavoriteAlbum | null => (str(r.title) ? { ...readAlbumRef(r), addedAt: num(r.addedAt) } : null);

// A station that names nothing that can be played is left out.
function readFavoriteStation(r: Row): FavoriteStation | null {
  const station = readStation(r.station);
  return station?.uuid && station.name && station.streamUrl ? { station, addedAt: num(r.addedAt) } : null;
}

export function readFavorites(raw: unknown): Favorites {
  const r = row(raw);
  return {
    shown: yes(r.shown),
    songs: readSection(r.songs, readFavoriteSong),
    albums: readSection(r.albums, readFavoriteAlbum),
    stations: readSection(r.stations, readFavoriteStation),
  };
}

const FRIENDSHIPS: readonly Friendship[] = ['self', 'none', 'requested', 'incoming', 'friends'];

export function readPerson(raw: unknown): Person {
  const r = row(raw);
  if (!str(r.userId)) throw new ApiError(200, 'A profile has no id.');
  const listening = readSong(r.listening);
  const counts = typeof r.counts === 'object' && r.counts !== null ? row(r.counts) : null;
  const friendship = FRIENDSHIPS.find((known) => known === r.friendship) ?? 'none';
  return {
    userId: str(r.userId),
    displayName: str(r.displayName),
    hasAvatar: yes(r.hasAvatar),
    avatarUpdatedAt: num(r.avatarUpdatedAt),
    createdAt: num(r.createdAt),
    supporter: yes(r.supporter),
    hasBanner: yes(r.hasBanner),
    bannerUpdatedAt: num(r.bannerUpdatedAt),
    listening: listening ? { ...listening, at: num(row(r.listening).at) } : null,
    counts: counts ? { albums: num(counts.albums), tracks: num(counts.tracks) } : null,
    friendship,
    blocked: yes(r.blocked),
    bannerFollowsListening: str(r.bannerSource).toLowerCase() === 'listening',
    badges: list(r.badges).filter((id): id is string => typeof id === 'string'),
    badge: str(r.badge),
    badgeColour: str(r.badgeColour),
    // Missing means on: a server older than the switch shares, as the phones read it.
    sharesListening: r.sharesListening !== false,
    pageGround: str(r.pageGround),
    username: str(r.username),
    displayNameChangedAt: num(r.displayNameChangedAt),
    developer: yes(r.developer),
    bio: str(r.bio),
    sharesFavorites: yes(r.sharesFavorites),
    favoritesSince: num(r.favoritesSince),
    sharesPresence: yes(r.sharesPresence),
    online: typeof r.online === 'boolean' ? r.online : null,
    // Missing means on, as a server older than the switch draws it.
    glow: r.glow !== false,
  };
}

export function readReply(raw: unknown): Reply {
  const r = row(raw);
  if (!str(r.replyId)) throw new ApiError(200, 'A reply has no id.');
  return {
    postId: str(r.postId),
    replyId: str(r.replyId),
    parentId: str(r.parentId),
    userId: str(r.userId),
    authorName: str(r.authorName),
    hasAvatar: yes(r.hasAvatar),
    body: str(r.body),
    createdAt: num(r.createdAt),
    ...readVotes(r),
    authorDeleted: yes(r.authorDeleted),
    deleted: yes(r.deleted),
    authorSupporter: yes(r.authorSupporter),
    authorDeveloper: yes(r.authorDeveloper),
  };
}

export function readNoticePage(raw: unknown): NoticePage {
  const page = row(raw);
  const rows = list(page.items).map(row);
  const items: Notice[] = [];
  for (const r of rows) {
    const kind = NOTICE_KINDS.find((known) => known === r.kind);
    if (!kind || !str(r.id)) continue;
    items.push({
      id: str(r.id),
      kind,
      fromUserId: str(r.fromUserId),
      fromName: str(r.fromName),
      fromHasAvatar: yes(r.fromHasAvatar),
      ownerId: str(r.ownerId) || null,
      postId: str(r.postId) || null,
      replyId: str(r.replyId) || null,
      albumTitle: str(r.albumTitle) || null,
      count: typeof r.count === 'number' ? r.count : 1,
      createdAt: num(r.createdAt),
      read: yes(r.read),
      badgeId: str(r.badgeId) || null,
    });
  }
  return { items, newest: str(rows[0]?.id) || null, unread: num(page.unread), next: str(page.next) || null };
}

// The replies of one post as a tree: every reply in reading order, each followed by the replies under it, with its
// depth (0 for a reply to the post). A reply whose parent is not in the list is shown at the top level, so no
// reply is lost. The same rules as the desktop's RpmReplyTree and the phones' ReplyTree.
export function replyTree(postId: string, replies: readonly Reply[]): { reply: Reply; depth: number }[] {
  const known = new Set(replies.map((reply) => reply.replyId));
  const children = new Map<string, Reply[]>();
  for (const reply of replies) {
    const parent = known.has(reply.parentId) ? reply.parentId : postId;
    const held = children.get(parent);
    if (held) held.push(reply);
    else children.set(parent, [reply]);
  }

  const lines: { reply: Reply; depth: number }[] = [];
  const seen = new Set<string>();
  // An explicit stack, not recursion: a thread can be deep.
  const stack = [...(children.get(postId) ?? [])].reverse().map((reply) => ({ reply, depth: 0 }));
  while (stack.length) {
    const line = stack.pop()!;
    if (seen.has(line.reply.replyId)) continue;
    seen.add(line.reply.replyId);
    lines.push(line);
    for (const child of [...(children.get(line.reply.replyId) ?? [])].reverse()) stack.push({ reply: child, depth: line.depth + 1 });
  }
  return lines;
}

// The server refused the write: a picture too large, a post too long, a person who blocked the reader.
export const refused = (error: unknown): boolean => error instanceof ApiError && (error.status === 400 || error.status === 403 || error.status === 413);

// A post or a reply sent with the check was held back because some of its words may offend. Nothing was posted;
// the writer decides, and "Post anyway" sends it again without the check.
export const mayOffend = (error: unknown): boolean => error instanceof ApiError && error.status === 422 && row(error.said).mayOffend === true;

// How a post is sent. check asks the server to hold it back when some of its words may offend (see mayOffend).
// recommend makes the post a recommendation.
export interface PostOptions {
  check: boolean;
  recommend: Recommend | null;
}

// The post that made the reader report a person, when the report comes from one.
export interface ReportedFrom {
  ownerId: string;
  postId: string;
}

const before = (at: number | null) => (at === null ? '' : `&before=${at}`);

const at = (id: string) => encodeURIComponent(id);

function noted(typed: string | null): { note?: string } {
  const note = typed === null ? null : reportNote(typed);
  return note === null ? {} : { note };
}
const postPath = (ownerId: string, postId: string) => `profiles/${at(ownerId)}/posts/${at(postId)}`;

export class Community {
  constructor(private readonly api: Pick<Api, 'call' | 'json'>) {}

  // An answer, or null where the server says there is nothing there.
  private async maybe<T>(path: string, read: (raw: unknown) => T, options?: CallOptions): Promise<T | null> {
    try {
      return await this.api.json(path, read, options);
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) return null;
      throw error;
    }
  }

  private async send(path: string, options: CallOptions): Promise<void> {
    await this.api.call(path, options);
  }

  // Everyone's posts and album reviews, newest first. A signed-in reader gets their own votes filled in, and
  // people they blocked left out. Null when the server has no feed.
  feed(before: number | null, limit: number): Promise<FeedPage | null> {
    const size = Math.min(Math.max(limit, 1), LONGEST_FEED_PAGE);
    return this.maybe(`feed?limit=${size}${before === null ? '' : `&before=${before}`}`, readFeedPage);
  }

  // A person's own posts, recommendations and album reviews, newest first, or one tab's kind of them. A server
  // older than the tabs ignores show and answers everything: the answer is filtered to the kind asked for, and
  // the recommendations end there, because such a server holds none.
  async personFeed(userId: string, from: number | null, limit: number, show: FeedShow): Promise<FeedPage | null> {
    const size = Math.min(Math.max(limit, 1), LONGEST_PERSON_FEED_PAGE);
    const asked = show === 'all' ? '' : `&show=${show}`;
    const page = await this.maybe(`profiles/${at(userId)}/feed?limit=${size}${before(from)}${asked}`, readFeedPage);
    if (!page || show === 'all') return page;
    return show === 'reviews' ? only(page, 'review', false) : only(page, 'recommendation', true);
  }

  // The replies a person wrote, newest first, each with the post it is under. Null when the server has no such
  // route (older than the tabs) or no such person.
  personReplies(userId: string, from: number | null): Promise<AuthoredReplyPage | null> {
    return this.maybe(`profiles/${at(userId)}/replies?limit=${LONGEST_REPLIES_PAGE}${before(from)}`, readAuthoredReplyPage);
  }

  // A person's favourites: the first page of each section. Null when the server has no such route or no such
  // person.
  personFavorites(userId: string): Promise<Favorites | null> {
    return this.maybe(`profiles/${at(userId)}/favorites`, readFavorites);
  }

  favoriteSongs(userId: string, from: number | null): Promise<FavoriteSection<FavoriteSong> | null> {
    return this.maybe(this.favoritesPath(userId, 'songs', from), (raw) => readSection(raw, readFavoriteSong));
  }

  favoriteAlbums(userId: string, from: number | null): Promise<FavoriteSection<FavoriteAlbum> | null> {
    return this.maybe(this.favoritesPath(userId, 'albums', from), (raw) => readSection(raw, readFavoriteAlbum));
  }

  favoriteStations(userId: string, from: number | null): Promise<FavoriteSection<FavoriteStation> | null> {
    return this.maybe(this.favoritesPath(userId, 'stations', from), (raw) => readSection(raw, readFavoriteStation));
  }

  private favoritesPath(userId: string, kind: string, from: number | null): string {
    return `profiles/${at(userId)}/favorites/${kind}?limit=${LONGEST_FAVORITES_PAGE}${before(from)}`;
  }

  // Whether the reader's page shows their favourites. Off also takes every published favourite off the page.
  // Answers the reader's own page, with favoritesSince; null from a server that has no such route.
  setSharesFavorites(on: boolean): Promise<Person | null> {
    return this.maybe('profile/favorites-sharing', readPerson, { method: 'PUT', body: { sharesFavorites: on } });
  }

  // Sends changes to the reader's hearts, at most LONGEST_FAVORITES_SEND at a time. The server keeps nothing while
  // the reader's switch is off. Answers how many changes were newer than what the server held.
  async sendFavorites(changes: readonly FavoriteChange[]): Promise<number> {
    if (changes.length === 0) return 0;
    if (changes.length > LONGEST_FAVORITES_SEND) throw new RangeError(`At most ${LONGEST_FAVORITES_SEND} changes a send.`);
    return this.api.json('profile/favorites', (raw) => num(row(raw).stored), { method: 'PUT', body: { items: changes } });
  }

  // Whether the reader shows a dot by their name while they use rpm. Answers the reader's own page.
  setSharesPresence(on: boolean): Promise<Person | null> {
    return this.maybe('profile/presence-sharing', readPerson, { method: 'PUT', body: { sharesPresence: on } });
  }

  // The reader is using rpm now. The server keeps it only while the reader's switch is on, so it may be sent
  // without knowing the switch.
  beatPresence(): Promise<void> {
    return this.send('profile/presence', { method: 'PUT' });
  }

  // The reader stopped using rpm here: the dot turns grey now rather than five minutes later. The request
  // outlives the page, so it can be the last call of a closing tab.
  clearPresence(): Promise<void> {
    return this.send('profile/presence', { method: 'DELETE', keepalive: true });
  }

  // Whether a supporter's photo sparkles on their page. Answers the reader's own page.
  setGlow(on: boolean): Promise<Person | null> {
    return this.maybe('profile/glow', readPerson, { method: 'PUT', body: { glow: on } });
  }

  // A person's page. Null when the person has no profile.
  person(userId: string): Promise<Person | null> {
    return userId ? this.maybe(`profiles/${at(userId)}`, readPerson) : Promise.resolve(null);
  }

  // The reader's own page, with what only its owner sees (sharesListening).
  ownPerson(): Promise<Person | null> {
    return this.maybe('profile', readPerson);
  }

  // Writes a post on the reader's own page. A held-back post throws an error that mayOffend recognises.
  createPost(body: string, song: Song | null, options: PostOptions): Promise<Post> {
    const sent = {
      body,
      song,
      ...(options.check ? { check: true } : {}),
      ...(options.recommend ? { recommend: wireRecommend(options.recommend) } : {}),
    };
    return this.api.json('profile/posts', readPost, { method: 'POST', body: sent });
  }

  deletePost(postId: string): Promise<void> {
    return this.send(`profile/posts/${at(postId)}`, { method: 'DELETE' });
  }

  // 1 up, -1 down, 0 to withdraw. Not on the reader's own post.
  votePost(ownerId: string, postId: string, value: number): Promise<Post | null> {
    return this.maybe(`${postPath(ownerId, postId)}/vote`, readPost, { method: 'POST', body: { value } });
  }

  voteReview(albumId: string, authorId: string, value: number): Promise<VoteCounts | null> {
    return this.maybe(`albums/${at(albumId)}/reviews/${at(authorId)}/vote`, (raw) => readVotes(row(raw)), { method: 'POST', body: { value } });
  }

  // Every reply under a post, oldest first. See replyTree.
  async replies(ownerId: string, postId: string): Promise<Reply[]> {
    return (await this.maybe(`${postPath(ownerId, postId)}/replies`, (raw) => list(row(raw).items).map(readReply))) ?? [];
  }

  // parentId is the reply this answers, or null for a reply to the post itself. check is as on createPost.
  reply(ownerId: string, postId: string, parentId: string | null, body: string, check: boolean): Promise<Reply> {
    return this.api.json(`${postPath(ownerId, postId)}/replies`, readReply, { method: 'POST', body: { body, parentId, ...(check ? { check: true } : {}) } });
  }

  deleteReply(ownerId: string, postId: string, replyId: string): Promise<void> {
    return this.send(`${postPath(ownerId, postId)}/replies/${at(replyId)}`, { method: 'DELETE' });
  }

  voteReply(ownerId: string, postId: string, replyId: string, value: number): Promise<Reply | null> {
    return this.maybe(`${postPath(ownerId, postId)}/replies/${at(replyId)}/vote`, readReply, { method: 'POST', body: { value } });
  }

  // Reports a post (replyId null) or a reply on someone's page. reason is one of REPORT_REASONS' wire words. The
  // note is left out when it is empty.
  reportPost(ownerId: string, postId: string, replyId: string | null, reason: string, note: string | null): Promise<void> {
    return this.send('reports', {
      method: 'POST',
      body: { targetType: replyId === null ? 'post' : 'reply', ownerId, postId, targetId: replyId ?? postId, reason, ...noted(note) },
    });
  }

  // Reports a person, not one thing they wrote. from is the post that led to it, or null from their page. The
  // server refuses a report of the reader themselves.
  reportUser(userId: string, reason: string, note: string | null, from: ReportedFrom | null): Promise<void> {
    return this.send('reports', { method: 'POST', body: { targetType: 'user', targetId: userId, ...(from ?? {}), reason, ...noted(note) } });
  }

  // Asks to be friends. If that person already asked the reader, this accepts instead.
  requestFriend(userId: string): Promise<void> {
    return this.send(`friends/${at(userId)}`, { method: 'POST' });
  }

  acceptFriend(userId: string): Promise<void> {
    return this.send(`friends/${at(userId)}/accept`, { method: 'POST' });
  }

  // Cancels the reader's request, declines theirs, or ends a friendship.
  removeFriend(userId: string): Promise<void> {
    return this.send(`friends/${at(userId)}`, { method: 'DELETE' });
  }

  // Blocks a person. It also ends a friendship or a request between the two.
  block(userId: string): Promise<void> {
    return this.send(`blocks/${at(userId)}`, { method: 'POST' });
  }

  unblock(userId: string): Promise<void> {
    return this.send(`blocks/${at(userId)}`, { method: 'DELETE' });
  }

  // A page of the reader's notifications, newest first.
  notices(before: string | null): Promise<NoticePage> {
    return this.api.json(`notifications${before === null ? '' : `?before=${at(before)}`}`, readNoticePage);
  }

  async unread(): Promise<number> {
    return num(row(await this.api.json('notifications/unread', (raw) => raw)).unread);
  }

  // Marks this notification and every older one as read.
  markRead(upTo: string): Promise<void> {
    return this.send('notifications/read', { method: 'POST', body: { upTo } });
  }

  // JPEG, PNG or WebP, at most 2 MB.
  async setBanner(bytes: Uint8Array): Promise<void> {
    await this.api.call('profile/banner', { method: 'POST', raw: { bytes, type: 'image/jpeg' } });
  }

  clearBanner(): Promise<void> {
    return this.send('profile/banner', { method: 'DELETE' });
  }

  // Where the banner comes from: the playing artist's photo, or the uploaded picture.
  setBannerSource(listening: boolean): Promise<void> {
    return this.send('profile/banner-source', { method: 'PUT', body: { source: listening ? 'listening' : 'photo' } });
  }

  // The badges this device worked out and the one shown. The server adds the unlocked ones to what it holds, never
  // removes one, and notifies the reader of each one it did not hold yet.
  setBadges(unlocked: readonly string[], badge: string, badgeColour: string): Promise<void> {
    return this.send('profile/badges', { method: 'PUT', body: { unlocked, badge, badgeColour } });
  }

  setPageGround(wire: string): Promise<void> {
    return this.send('profile/ground', { method: 'PUT', body: { ground: wire } });
  }

  // What the reader plays now. The server ignores it while sharing is off.
  setListening(song: Song): Promise<void> {
    return this.send('profile/listening', { method: 'PUT', body: song });
  }

  clearListening(): Promise<void> {
    return this.send('profile/listening', { method: 'DELETE' });
  }
}
