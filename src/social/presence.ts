// The online dot's heartbeat: while the reader is signed in and has "Show when I'm online" on, this browser tells the
// server every two minutes, and once straight away, that they are using rpm. The server calls them online for five
// minutes after the last beat, so a browser that stops beating goes grey on its own. The desktop's PresenceBeat does
// the same.
//
// - The switch is read from the reader's own profile once they are signed in (again two minutes later when that
//   fails), and set by the settings (learn). Until it is known, nothing is sent.
// - Signing out and closing the tab clear the dot at once (leave), best effort.
// - Failures are silent; the next beat is the only retry.
//
// Out of order: an answer about the switch for an account that has since left is dropped (account).

import type { Community } from '../api/community';

const BEAT_MS = 120_000;

export class PresenceBeat {
  private account: string | null = null;
  private known: boolean | null = null;
  private beating: ReturnType<typeof setInterval> | undefined;
  private reading: ReturnType<typeof setTimeout> | undefined;
  private readonly listeners = new Set<() => void>();

  constructor(
    private readonly community: Pick<Community, 'ownPerson' | 'beatPresence' | 'clearPresence'>,
    private readonly me: () => string | null,
  ) {}

  // The signed-in reader's own switch: true, false, or null while it is not known.
  get shares(): boolean | null {
    return this.known;
  }

  // The switch was read or changed. The reader's own page draws its dot again.
  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  // A sign-in or a sign-out.
  accountChanged() {
    const now = this.me();
    if (now === this.account) return;
    this.stop();
    clearTimeout(this.reading);
    this.account = now;
    this.set(null);
    if (now) void this.readSwitch(now);
  }

  private async readSwitch(account: string) {
    let on: boolean | null = null;
    try {
      on = (await this.community.ownPerson())?.sharesPresence ?? null;
    } catch {
      // Asked again below.
    }
    if (this.account !== account) return;
    if (on === null) {
      this.reading = setTimeout(() => void this.readSwitch(account), BEAT_MS);
      return;
    }
    this.learn(on);
  }

  // The switch, as the server now holds it: from the settings after a change, or from a read of the own profile.
  // On starts the beat, with one straight away; off stops it.
  learn(on: boolean) {
    this.set(on);
    this.stop();
    if (!on || !this.account) return;
    this.beat();
    this.beating = setInterval(() => this.beat(), BEAT_MS);
  }

  // The reader leaves (signs out, or closes the tab): clears the dot when this browser was keeping it green.
  async leave() {
    const wasOn = this.known === true && this.beating !== undefined;
    this.stop();
    if (!wasOn) return;
    try {
      await this.community.clearPresence();
    } catch {
      // The dot goes grey on its own five minutes after the last beat.
    }
  }

  private beat() {
    void this.community.beatPresence().catch(() => {});
  }

  private stop() {
    clearInterval(this.beating);
    this.beating = undefined;
  }

  private set(on: boolean | null) {
    if (this.known === on) return;
    this.known = on;
    for (const listener of this.listeners) listener();
  }
}
