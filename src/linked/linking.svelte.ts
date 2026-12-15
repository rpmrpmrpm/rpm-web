// The linked storage card in Settings: the person's Dropbox and OneDrive accounts, and linking, signing in
// again, scanning their folders now (Refresh) and unlinking them.
//
// A link has three steps. startStorage gives the provider's consent page, which opens in a tab of its own.
// The person agrees there, and the provider sends that tab back to the web app with a code. That tab hands
// the code to this card (see hand-back), which finishes the link with finishStorage.
//
// What arrives on its own schedule, and what keeps each pair safe:
// - A read and an older read: each read takes a ticket (reads). Only the answer of the newest read is drawn.
// - A return and this card: a return is taken only for a provider this card opened a consent for
//   (waiting). A tab that is not waiting leaves the return to the tab that is, or to the returning tab.
// - Two returns: they are finished one at a time, in the order they arrive (work).
// - A return and the same return again: a code is used once, so a second finish of a state is answered
//   "expired". A state that was linked, here or in another tab (told on the channel), is kept in linked, and
//   a return with that state is not finished again and not reported. When the other tab's message comes
//   after this tab's "expired" answer, the note is about that state (noteState) and the message clears it.
// - A finish and a read: the finish reads the list again when it ends. The tickets order the reads.
// - The person and a finish: the buttons are off while something is sent (busy). A question (asking) or
//   the folder picker (choosing) stays until the person answers it.
// - A refresh and the next click: the buttons stay off until the list after the scan is read. That list
//   shows the account as scanning, because the cloud records the ask before it answers, and a row that is
//   scanning has no Refresh.

import type { FinishOutcome } from '../api/session';
import type { LinkAccess, LinkedList, LinkedSourceEntry } from '../api/wire';
import { providerName } from '../library/linked';
import { entryFor, linkFailure, rowsFor, sentence, type LinkedRow, type Sentence } from './card';
import { answerReturns, tellLinked, type LinkReturn } from './hand-back';

// How long the card waits before it reads the list again while a scan runs.
const SCAN_READ_MS = 5000;

// A browser tab this card opened.
export interface Tab {
  location: { href: string };
  close(): void;
}

export interface LinkedServices {
  signedIn(): boolean;
  list(): Promise<LinkedList>;
  unlink(provider: string): Promise<void>;
  scan(provider: string): Promise<void>;
  start(provider: string): Promise<string | null>;
  finish(provider: string, state: string, code: string, replace: boolean): Promise<FinishOutcome>;
  // A new empty tab, or null when the browser blocks it. It is opened before anything is awaited, while
  // the click is still being handled, because a browser blocks a tab opened later.
  openTab(): Tab | null;
  // Sends this tab to an address.
  go(url: string): void;
  // The access the card was last shown with to this account, kept between visits, or null when it was hidden
  // or never shown.
  shownBefore(): LinkAccess | null;
  keepShown(access: LinkAccess | null): void;
}

export type LinkedView =
  | { kind: 'loading' }
  | { kind: 'signed-out' }
  | { kind: 'failed' }
  | { kind: 'ready'; sources: LinkedSourceEntry[]; access: LinkAccess };

// The access the card is drawn with, or null when the card is hidden. The server decides who may link, so the
// card waits for its answer: it is hidden while the list loads, when nobody is signed in, and when there are
// no rows. While the list loads, an account that was shown the card before sees that it loads (see loading).
// An answer that could not decide ('unknown') and a list that could not be read never show the card to an
// account that was not shown it. `before` is the access the card was last shown with, or null. An
// unknown answer is drawn with it, so a short failure on the server does not change the card. A failed list
// shows the card, with Retry, only when it was shown before.
export function shownWith(view: LinkedView, before: LinkAccess | null): LinkAccess | null {
  if (view.kind === 'failed') return before;
  if (view.kind !== 'ready') return null;
  const access = view.access === 'unknown' ? (before ?? 'unknown') : view.access;
  return rowsFor(view.sources, access).length > 0 ? access : null;
}

// A question the card asks before it acts.
export type LinkedAsking = { kind: 'replace'; provider: string; account: string | null } | { kind: 'unlink'; entry: LinkedSourceEntry };

export class LinkedStorage {
  view = $state.raw<LinkedView>({ kind: 'loading' });
  // A line under the row of a provider after something that did not work, or null.
  note = $state.raw<{ provider: string; said: Sentence } | null>(null);
  asking = $state.raw<LinkedAsking | null>(null);
  // The account whose folders are being chosen, or null.
  choosing = $state.raw<LinkedSourceEntry | null>(null);
  private working = $state(0);
  // The access the card is drawn with, or null while it is hidden (see shownWith). The app is mounted only
  // while someone is signed in (App.svelte), so this belongs to one account.
  private shown = $state.raw<LinkAccess | null>(null);

  // The providers a consent tab was opened for, and whether that link replaces the account linked now.
  private readonly waiting = new Map<string, boolean>();
  private readonly linked = new Set<string>();
  // The state of the return the note is about, or null for a note about something else.
  private noteState: string | null = null;
  private reads = 0;
  private work: Promise<void> = Promise.resolve();
  private scanRead: ReturnType<typeof setTimeout> | undefined;
  private readonly stopListening: () => void;

  constructor(
    private readonly services: LinkedServices,
    private readonly channel: BroadcastChannel,
  ) {
    this.stopListening = answerReturns(channel, {
      take: (ret) => this.take(ret) !== null,
      finished: (state) => {
        this.linked.add(state);
        if (this.noteState === state) this.clearNote();
        void this.load();
      },
    });
  }

  get busy(): boolean {
    return this.working > 0;
  }

  // The rows, once the list is read (see rowsFor). None while it loads or when it could not be read.
  get rows(): LinkedRow[] {
    const view = this.view;
    return view.kind === 'ready' && this.shown ? rowsFor(view.sources, this.shown) : [];
  }

  // Whether the card is shown (see shownWith).
  get visible(): boolean {
    return this.shown !== null;
  }

  // Whether the list is being read for the first time and the card was shown to this account before. The card
  // then stands in its place and says that it loads, so it does not push the page down when it arrives.
  get loading(): boolean {
    return this.view.kind === 'loading' && this.services.signedIn() && this.services.shownBefore() !== null;
  }

  async load(): Promise<void> {
    const ticket = ++this.reads;
    clearTimeout(this.scanRead);
    if (!this.services.signedIn()) {
      this.view = { kind: 'signed-out' };
      this.shown = null;
      return;
    }
    let read: LinkedView;
    try {
      read = { kind: 'ready', ...(await this.services.list()) };
    } catch {
      read = { kind: 'failed' };
    }
    if (ticket !== this.reads) return;
    this.shown = shownWith(read, this.shown ?? this.services.shownBefore());
    if (read.kind === 'ready') this.services.keepShown(this.shown);
    this.view = read;
    // The count and "(scanning)" change while a scan runs, so the card reads them again until it ends.
    if (read.kind === 'ready' && read.sources.some((source) => source.scanning)) this.scanRead = setTimeout(() => void this.load(), SCAN_READ_MS);
  }

  // Opens the consent page of provider: Link, and Sign in for an account that needs it. A link that
  // replaces another account is only started from the question that asks about it.
  link(provider: string): Promise<void> {
    return this.consent(provider, false);
  }

  private async consent(provider: string, replace: boolean): Promise<void> {
    const tab = this.services.openTab();
    this.clearNote();
    this.working++;
    try {
      const address = await this.services.start(provider);
      if (!address) {
        tab?.close();
        this.tell(provider, linkFailure('failed', provider), null);
        // The link may have been refused because the account may no longer link. The new list says so.
        void this.load();
        return;
      }
      this.waiting.set(provider, replace);
      if (tab) tab.location.href = address;
      else this.services.go(address);
    } finally {
      this.working--;
    }
  }

  // A return from a consent tab. Taken only when this card opened a consent for its provider. Returns the
  // work that finishes it, or null when it is not taken.
  take(ret: LinkReturn): Promise<void> | null {
    if (!this.waiting.has(ret.provider)) return null;
    return (this.work = this.work.then(() => this.receive(ret)));
  }

  // Finishes a return: one this card took, or one this tab kept when it opened.
  async receive(ret: LinkReturn): Promise<void> {
    // A kept return was started in a tab that is gone, so whether the person agreed to replace an account
    // is not known here. It is finished as not agreed: another account is then asked about again.
    const replace = this.waiting.get(ret.provider) === true;
    this.waiting.delete(ret.provider);

    if ('error' in ret) {
      this.tell(ret.provider, linkFailure('refused', ret.provider), null);
      return;
    }
    if (this.linked.has(ret.state)) return;

    this.working++;
    let outcome: FinishOutcome;
    try {
      outcome = await this.services.finish(ret.provider, ret.state, ret.code, replace);
    } finally {
      this.working--;
    }

    if (outcome.kind === 'linked') {
      this.linked.add(ret.state);
      tellLinked(this.channel, ret.state);
    } else if (outcome.kind === 'expired' && this.linked.has(ret.state)) {
      // Another tab finished the same return first.
      return;
    } else if (outcome.kind === 'other-account' && !replace) {
      this.asking = { kind: 'replace', provider: ret.provider, account: outcome.linkedAccount };
      return;
    }

    // other-account after the person agreed to replace is a link that did not finish.
    this.tell(ret.provider, linkFailure(outcome.kind === 'other-account' ? 'failed' : outcome.kind, ret.provider), ret.state);
    await this.load();

    // A new account reads nothing until its folders are chosen, so the picker opens.
    const view = this.view;
    const entry = view.kind === 'ready' ? entryFor(view.sources, ret.provider) : null;
    if (outcome.kind === 'linked' && entry && entry.folders.length === 0) this.choosing = entry;
  }

  // state: the return the note is about, or null.
  private tell(provider: string, said: Sentence | null, state: string | null) {
    this.note = said ? { provider, said } : null;
    this.noteState = said ? state : null;
  }

  private clearNote() {
    this.tell('', null, null);
  }

  askUnlink(entry: LinkedSourceEntry) {
    this.asking = { kind: 'unlink', entry };
  }

  // The person's answer to the question. Replace opens a consent again, so it is called while the click is
  // handled.
  async answer(yes: boolean): Promise<void> {
    const asked = this.asking;
    this.asking = null;
    if (!asked || !yes) return;
    if (asked.kind === 'replace') return this.consent(asked.provider, true);

    this.clearNote();
    this.working++;
    try {
      await this.services.unlink(asked.entry.provider);
    } catch {
      this.tell(asked.entry.provider, sentence('Linked_UnlinkFailed', providerName(asked.entry.provider)), null);
    } finally {
      this.working--;
    }
    await this.load();
  }

  // Scans the folders of provider now. The list is read again in both cases: after a scan was asked for it
  // shows "(scanning)", and after a refusal it may show why, such as an account that may no longer link.
  async refresh(provider: string): Promise<void> {
    this.clearNote();
    this.working++;
    try {
      try {
        await this.services.scan(provider);
      } catch {
        this.tell(provider, sentence('Linked_RefreshFailed', providerName(provider)), null);
      }
      await this.load();
    } finally {
      this.working--;
    }
  }

  chooseFolders(entry: LinkedSourceEntry) {
    this.choosing = entry;
  }

  // The folder picker closed. The list is read again after a save, which starts a scan, and also after a close
  // without one: the folders may not have opened because the account may no longer link, and the new list says
  // so.
  foldersClosed() {
    this.choosing = null;
    void this.load();
  }

  close() {
    this.stopListening();
    clearTimeout(this.scanRead);
  }
}
