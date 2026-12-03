// The Feed: everyone's posts and album reviews, newest first, as on the phones' Feed tab, and the pages it opens on
// top of it: a person's page, a post with its replies, a review read in full, the notifications, and the edit
// page. The pages stack, and the key at the right of the heading closes the top one. Held here and not in the
// pane, so the stack stays while the pane is put away, and the wide pane and the phone tab show the same one.
//
// What arrives out of order, beyond what each list and page keeps (FeedList, ThreadView, NoticesView):
// - A person's profile answering after their page was closed: the answer is dropped when its page is no longer
//   in the stack.
// - The unread count answering after the notifications page marked everything read: the count is taken only when
//   it was asked after the last mark (markedRead).
// - A close pressed twice while the edit page asks whether to apply: closing holds the second press until the
//   first is answered.
// - An @mention pressed twice before the server says whose username it is: the first answer opens the page, and
//   the second finds that page already on top (openPerson).
// - A post written while a list's read is on its way: the list keeps it (FeedList.prepend).
// - A Recommend picked while another Recommend window is open: the new window replaces the old one, and the old one
//   no longer closes the window when its send finishes (recommending).

import type { Person, Post, Recommend, Song } from '../../api/community';
import { badgeReporter, community, favoritesPublisher, playingNow, profiles, session, tuner } from '../../app';
import { icons } from '../../design/icons';
import type { CloudAlbum } from '../../library/albums';
import { sendChecked, type Sent } from '../../social/checked';
import { ownCopy } from '../../social/feed-covers';
import { REPORT_REASONS, reportNote } from '../../social/names';
import { library } from '../../state.svelte';
import { text } from '../../strings/loc';
import { asked } from '../library/record-menu.svelte';
import { openMenu, type MenuEntry } from '../menu/menu.svelte';
import { EditDraft } from './edit-draft.svelte';
import { FeedList, type FeedEntry } from './feed-list.svelte';
import { NoticesView, ThreadView } from './feed-pages.svelte';
import { PersonView } from './person-view.svelte';
import { RecommendDraft } from './recommend.svelte';

// How many entries a page of everyone's feed asks for, as on the phones.
const PAGE_SIZE = 20;

// A feed shown again within this time is not read again; the unread count likewise.
const FRESH_MS = 60_000;

// How long a line under the heading stays.
const LINE_MS = 6000;

export type Page =
  | { id: number; kind: 'person'; person: PersonView }
  | { id: number; kind: 'thread'; thread: ThreadView }
  | { id: number; kind: 'review'; entry: FeedEntry; list: FeedList; album: CloudAlbum | null }
  | { id: number; kind: 'notices'; notices: NoticesView }
  | { id: number; kind: 'edit'; draft: EditDraft; person: PersonView };

// A page before the stack numbers it.
type Unnumbered = Page extends infer One ? (One extends Page ? Omit<One, 'id'> : never) : never;

// A question in a window over the app: what it says, a list to pick one from (the reasons of a report), an optional
// note to write, and its keys. A key marked needsChoice waits until something is picked. The answer is the key
// pressed, or null when the window was closed.
export interface Asking {
  title: string;
  glyph: string;
  says: string;
  choices?: { value: string; label: string }[];
  note?: { placeholder: string };
  keys: { label: string; glyph: string; tone: 'primary' | 'danger' | 'plain'; answer: string; needsChoice?: boolean }[];
  answered: (answer: string | null, note: string, choice: string | null) => void;
}

export interface Answer {
  answer: string | null;
  note: string;
  choice: string | null;
}

const me = (): string | null => session.user?.userId || null;

const wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

class Feed {
  readonly everyone = new FeedList({
    read: (before) => community.feed(before, PAGE_SIZE),
    everyone: true,
    emptyKey: 'Rpm_Feed_Empty',
    failedKey: 'Rpm_Profile_Offline',
    postMenus: false,
    votes: community,
    takes: () => true,
  });
  pages = $state.raw<Page[]>([]);
  unread = $state(0);
  // The line under the heading: a thank you, or what went wrong.
  line = $state.raw<{ words: string; trouble: boolean } | null>(null);
  asking = $state.raw<Asking | null>(null);
  // The Recommend window, over the app.
  recommending = $state.raw<RecommendDraft | null>(null);

  private ids = 0;
  private closing = false;
  private unreadAsked = 0;
  private markedRead = 0;
  private lineUntil: ReturnType<typeof setTimeout> | undefined;

  readonly top = $derived(this.pages.at(-1) ?? null);

  // Profile over a person's page and over every page opened from one, Feed over everyone's feed and the pages
  // opened from it.
  readonly heading = $derived(this.pages.some((page) => page.kind === 'person') ? 'Rpm_Profile_Heading' : 'Rpm_Tab_Feed');

  // The pane was put up. Reads the feed the first time, and again when it was last read more than a minute ago;
  // the unread count likewise.
  shown() {
    if (Date.now() - this.everyone.readAt > FRESH_MS) void this.everyone.readFirst();
    if (me() && Date.now() - this.unreadAsked > FRESH_MS) void this.readUnread();
  }

  // New badges were sent, and each is a notification: the dot is counted again.
  countUnreadAgain() {
    if (me()) void this.readUnread();
  }

  private async readUnread() {
    const asked = (this.unreadAsked = Date.now());
    try {
      const unread = await community.unread();
      if (asked > this.markedRead) this.unread = unread;
    } catch {
      // No dot this time; asked again on a later show.
    }
  }

  // What went wrong, by its string key.
  say(key: string) {
    this.show(text(key), true);
  }

  // A thank you, or what was done.
  tell(words: string) {
    this.show(words, false);
  }

  private show(words: string, trouble: boolean) {
    clearTimeout(this.lineUntil);
    this.line = { words, trouble };
    this.lineUntil = setTimeout(() => (this.line = null), LINE_MS);
  }

  ask(question: Omit<Asking, 'answered'>): Promise<Answer> {
    // A question still open is closed unanswered: one window at a time.
    this.asking?.answered(null, '', null);
    return new Promise((done) => {
      const asking: Asking = {
        ...question,
        answered: (answer, note, choice) => {
          if (this.asking === asking) this.asking = null;
          done({ answer, note, choice });
        },
      };
      this.asking = asking;
    });
  }

  // ── writing ──

  // Sends a post or a reply with the check for words that may offend, and asks the writer when the server holds it
  // back. Null when the writer chose to change the text.
  sendChecked<T>(send: (check: boolean) => Promise<T>): Promise<T | null> {
    return sendChecked(send, async () => {
      const { answer } = await this.ask({
        title: text('Feed_MayOffendTitle'),
        glyph: icons.warning,
        says: text('Feed_MayOffendBody'),
        keys: [
          { label: text('Feed_EditPost'), glyph: icons.edit, tone: 'plain', answer: 'edit' },
          { label: text('Feed_PostAnyway'), glyph: icons.check, tone: 'primary', answer: 'post' },
        ],
      });
      return answer === 'post';
    });
  }

  // A post from a post box: everyone's feed, or the reader's own page.
  async post(body: string, song: Song | null): Promise<Sent> {
    try {
      const post = await this.sendChecked((check) => community.createPost(body, song, { check, recommend: null }));
      if (!post) return 'kept';
      this.written(post);
      return 'sent';
    } catch {
      return 'failed';
    }
  }

  // A post written here: at the top of everyone's feed and of the reader's own page, in the lists that were read.
  written(post: Post) {
    this.everyone.prepend(post);
    for (const page of this.pages) if (page.kind === 'person' && page.person.own) page.person.prepend(post);
  }

  // A post deleted here leaves every list.
  removed(postId: string) {
    this.everyone.removePost(postId);
    for (const page of this.pages) if (page.kind === 'person') page.person.removePost(postId);
  }

  // ── recommendations ──

  // Opens the Recommend window for a song, an album or a station. Only a signed-in reader can recommend.
  recommend(what: Recommend) {
    if (!me()) return;
    const draft: RecommendDraft = new RecommendDraft(what, {
      community,
      checked: (send) => this.sendChecked(send),
      written: (post) => this.written(post),
      close: () => this.closeRecommend(draft),
      wait,
    });
    this.recommending = draft;
  }

  closeRecommend(draft: RecommendDraft) {
    if (this.recommending === draft) this.recommending = null;
  }

  // What plays now, as something to recommend: the station, or the song. Null when nothing plays.
  playingNow(): Recommend | null {
    if (tuner.station) return { kind: 'station', station: tuner.station };
    const song = playingNow()?.song;
    return song ? { kind: 'song', song } : null;
  }

  // ── reports ──

  // Asks why, sends the report with the reason and the note, and thanks the reader. A report that fails says so.
  // person is the display name of the person reported, or null for something they wrote.
  private async reportWith(person: string | null, send: (reason: string, note: string | null) => Promise<void>, thanks: string) {
    const { answer, note, choice } = await this.ask({
      title: person === null ? text('Report_WhyPost') : text('Report_WhyPerson', person),
      glyph: icons.flag,
      says: text('Report_WhyBody'),
      choices: REPORT_REASONS.map((reason) => ({ value: reason.wire, label: text(reason.label) })),
      note: { placeholder: text('Report_NotePrompt') },
      keys: [
        { label: text('Common_Cancel'), glyph: icons.close, tone: 'plain', answer: 'cancel' },
        { label: text('Report_Send'), glyph: icons.flag, tone: 'primary', answer: 'send', needsChoice: true },
      ],
    });
    if (answer !== 'send' || !choice) return;
    try {
      await send(choice, reportNote(note));
    } catch {
      this.say('Rpm_Profile_SendFailed');
      return;
    }
    this.tell(thanks);
  }

  // Reports a post or a reply.
  reportPost(send: (reason: string, note: string | null) => Promise<void>) {
    return this.reportWith(null, send, text('Feed_ReportedPost'));
  }

  // Reports a person, by their display name.
  reportUser(name: string, send: (reason: string, note: string | null) => Promise<void>) {
    return this.reportWith(name, send, text('Feed_ReportedUser', name));
  }

  // ── a pressed @mention ──

  // Opens the page of the person an @mention names: the server says whose username it is. A name that is nobody's,
  // or a server that cannot be asked, opens nothing.
  async openMention(username: string) {
    try {
      const found = await profiles.byUsername(username);
      if (found) this.openPerson(found.userId);
    } catch {
      // Nothing opens.
    }
  }

  // ── the stack ──

  private push(page: Unnumbered) {
    this.pages = [...this.pages, { ...page, id: ++this.ids } as Page];
  }

  private close(page: Page) {
    this.pages = this.pages.filter((held) => held !== page);
  }

  private holds(page: Page): boolean {
    return this.pages.includes(page);
  }

  // Closes the top page, once it agrees to close.
  async back() {
    const top = this.top;
    if (this.closing || !top) return;
    if (top.kind === 'edit') {
      this.closing = true;
      try {
        if (!(await this.mayLeave(top.draft))) return;
      } finally {
        this.closing = false;
      }
      if (this.top !== top) return;
    }
    this.close(top);
  }

  // Without changes the edit page closes. With changes the reader chooses: apply (save, and close only when saved),
  // discard, or stay.
  private async mayLeave(draft: EditDraft): Promise<boolean> {
    if (draft.saving) return false;
    if (!draft.changed) return true;
    const { answer } = await this.ask({
      title: text('Rpm_Profile_UnsavedTitle'),
      glyph: icons.edit,
      says: '',
      keys: [
        { label: text('Common_Cancel'), glyph: icons.close, tone: 'plain', answer: 'stay' },
        { label: text('Rpm_Profile_Discard'), glyph: icons.trash, tone: 'plain', answer: 'discard' },
        { label: text('Rpm_Profile_ApplyChanges'), glyph: icons.save, tone: 'primary', answer: 'apply' },
      ],
    });
    if (answer === 'discard') return true;
    if (answer === 'apply') return this.saveEdit(draft);
    return false;
  }

  // ── a person's page ──

  private get personOnTop(): PersonView | null {
    return this.top?.kind === 'person' ? this.top.person : null;
  }

  openPerson(userId: string) {
    if (!userId || this.personOnTop?.userId === userId) return;
    const person = new PersonView(userId, userId === me(), community, (own) => this.favoritesShared(own));
    this.push({ kind: 'person', person });
    void this.loadPerson(person);
  }

  // The reader changed their Favourites switch and the server took it: the publisher learns it, and publishes every
  // heart when it is on.
  private async favoritesShared(own: Person) {
    favoritesPublisher.learn(own);
    if (own.sharesFavorites) await favoritesPublisher.publishAll(own.userId, own.favoritesSince);
  }

  private pageOf(person: PersonView): Page | undefined {
    return this.pages.find((page) => page.kind === 'person' && page.person === person);
  }

  private async loadPerson(person: PersonView) {
    const profile = await person.readProfile();
    if (!this.pageOf(person)) return;
    person.profile = profile;
    person.loaded = true;
    // A blocked person's page shows the blocked line alone, and no tab is read.
    if (!profile?.blocked) person.readShown();
  }

  // Sends a change to the friendship or the block, then reads the profile again so the page says where things
  // stand now. A block or an unblock forgets every tab, so each is read again when it is shown.
  async change(person: PersonView, send: () => Promise<void>) {
    try {
      await send();
    } catch {
      this.say('Rpm_Profile_SendFailed');
      return;
    }
    if (!this.pageOf(person)) return;
    const wasBlocked = person.profile?.blocked === true;
    person.profile = (await person.readProfile()) ?? person.profile;
    if (!this.pageOf(person)) return;
    const blocked = person.profile?.blocked === true;
    if (blocked === wasBlocked) return;
    person.forget();
    if (!blocked) person.readShown();
  }

  async block(person: PersonView, profile: Person) {
    const { answer } = await this.ask({
      title: text('Rpm_Profile_Block'),
      glyph: icons.none,
      says: text('Rpm_Profile_BlockConfirm', profile.displayName),
      keys: [
        { label: text('Common_Cancel'), glyph: icons.close, tone: 'plain', answer: 'cancel' },
        { label: text('Rpm_Profile_Block'), glyph: icons.none, tone: 'danger', answer: 'block' },
      ],
    });
    if (answer === 'block') await this.change(person, () => community.block(profile.userId));
  }

  // The menu of a person's page, from the key in the heading: notifications and the edit page on the reader's own
  // page; Report user and blocking on someone else's. The report names no post: it is about the person.
  personMenu(x: number, y: number) {
    const person = this.personOnTop;
    const profile = person?.profile;
    if (!person || !profile) return;
    const entries: MenuEntry[] =
      profile.userId === me()
        ? [
            { label: text('Rpm_Notify_Title'), glyph: icons.bell, run: () => this.openNotices() },
            { label: text('Rpm_Profile_EditPage'), glyph: icons.edit, run: () => void this.openEdit(person, profile) },
          ]
        : [
            {
              label: text('Feed_ReportUser'),
              glyph: icons.artist,
              run: () => void this.reportUser(profile.displayName, (reason, note) => community.reportUser(profile.userId, reason, note, null)),
            },
            profile.blocked
              ? { label: text('Rpm_Profile_Unblock'), glyph: icons.userCheck, run: () => void this.change(person, () => community.unblock(profile.userId)) }
              : { label: text('Rpm_Profile_Block'), glyph: icons.none, run: () => void this.block(person, profile) },
          ];
    openMenu(entries, x, y);
  }

  // A post's corner menu on a person's page: Delete post on the reader's own; Report and Report user on someone
  // else's. The person is reported with the post that led to it.
  postMenu(entry: FeedEntry, x: number, y: number) {
    const item = entry.item;
    if (item.kind === 'review') return;
    const post = item.post;
    const from = { ownerId: post.ownerId, postId: post.postId };
    const entries: MenuEntry[] =
      post.ownerId === me()
        ? [
            {
              label: text('Rpm_Profile_DeletePost'),
              glyph: icons.trash,
              run: () =>
                void community.deletePost(post.postId).then(
                  () => this.removed(post.postId),
                  () => this.say('Rpm_Profile_SendFailed'),
                ),
            },
          ]
        : [
            { label: text('Artists_WallReport'), glyph: icons.flag, run: () => void this.reportPost((reason, note) => community.reportPost(post.ownerId, post.postId, null, reason, note)) },
            ...(post.authorDeleted
              ? []
              : [{ label: text('Feed_ReportUser'), glyph: icons.artist, run: () => void this.reportUser(post.authorName, (reason, note) => community.reportUser(post.ownerId, reason, note, from)) }]),
          ];
    openMenu(entries, x, y);
  }

  // ── a post with its replies ──

  openThread(ownerId: string, postId: string, post: Post | null) {
    const thread = new ThreadView(
      ownerId,
      postId,
      post,
      (changed) => {
        this.everyone.update(changed);
        for (const page of this.pages) if (page.kind === 'person') page.person.update(changed);
      },
      (send) => this.sendChecked(send),
    );
    this.push({ kind: 'thread', thread });
    void thread.load();
  }

  // ── notifications ──

  openNotices() {
    const notices = new NoticesView(() => {
      this.markedRead = Date.now();
      this.unread = 0;
    });
    this.push({ kind: 'notices', notices });
    void notices.load();
  }

  // ── the edit page ──

  // The reader's own profile is read first: only it carries when the display name last changed, which the name card
  // needs. Without an answer the page opens with what the page shows, and a change made too soon is refused by the
  // server instead.
  async openEdit(person: PersonView, profile: Person) {
    const pages = this.pages;
    let own: Person | null = null;
    try {
      own = await community.ownPerson();
    } catch {
      // The page opens with what it has.
    }
    // Dropped when a page opened or closed while the profile was read.
    if (this.pages !== pages) return;
    const draft = new EditDraft(own ?? profile, badgeReporter.unlocked, { profiles, community, clock: Date.now, wait });
    this.push({ kind: 'edit', draft, person });
  }

  // Saves the edit page, closes it once saved, and reads the profile again.
  async saveEdit(draft: EditDraft): Promise<boolean> {
    if (!(await draft.save())) return false;
    const page = this.pages.find((held) => held.kind === 'edit' && held.draft === draft);
    if (page) this.close(page);
    if (page?.kind === 'edit') {
      const person = page.person;
      person.profile = (await person.readProfile()) ?? person.profile;
    }
    return true;
  }

  // ── a review in full ──

  openReader(list: FeedList, entry: FeedEntry) {
    const item = entry.item;
    if (item.kind !== 'review') return;
    this.push({ kind: 'review', entry, list, album: ownCopy(library.albums, item.review.albumTitle, item.review.albumArtist) });
  }

  // Open album, on a review read in full: the page closes and the record's page opens over the library.
  openAlbum(page: Page, album: CloudAlbum) {
    if (this.holds(page)) this.close(page);
    asked.opening = album;
  }
}

export const feed = new Feed();
badgeReporter.onSent = () => feed.countUnreadAgain();
