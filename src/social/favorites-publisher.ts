// Publishes the reader's hearted songs and albums to the Favourites tab of their profile page, only while their
// profile says they share them (off until they turn it on). Stations need no publishing: the server reads the saved
// stations it already keeps. The desktop's FavoritesPublisher does the same.
//
// - A heart changed here is queued and sent. The queue keeps only the newest change per item (favoriteKey). A send
//   that fails is put back and tried again two minutes later; a newer change to the same item that came in
//   meanwhile wins over the one put back.
// - The first publish: when the profile's favoritesSince differs from what this browser last published under for the
//   account, every heart the collection holds is sent, 200 at a time, and then the value is kept. That covers the
//   switch turned on from another device. A publish already running for the same value is joined, not started
//   twice.

import { favoriteKey, LONGEST_FAVORITES_SEND, type Community, type FavoriteChange, type Person } from '../api/community';

const RETRY_MS = 120_000;

// What this browser last published under, per account.
export interface PublishedStore {
  get(userId: string): number;
  set(userId: string, since: number): void;
}

export class FavoritesPublisher {
  private readonly queue = new Map<string, FavoriteChange>();
  // The reader's switch, as their own profile last said; null until it is read.
  private shares: boolean | null = null;
  private sending = false;
  private retrying = false;
  private publishing: { userId: string; since: number; done: Promise<void> } | null = null;

  constructor(
    private readonly community: Pick<Community, 'ownPerson' | 'sendFavorites'>,
    // Every heart the collection holds now, as changes that turn it on.
    private readonly hearts: () => Promise<FavoriteChange[]>,
    private readonly store: PublishedStore,
    private readonly me: () => string | null,
  ) {}

  // The reader's own profile, as last read: whether hearts are published at all.
  learn(own: Person) {
    this.shares = own.sharesFavorites;
    if (!own.sharesFavorites) this.queue.clear();
  }

  // The account changed: nothing learned about the last one holds.
  forget() {
    this.shares = null;
    this.queue.clear();
  }

  // Once the library is read: reads the own profile, and runs the first publish when this browser has not published
  // under its favoritesSince.
  async check() {
    const userId = this.me();
    if (!userId) return;
    let own: Person | null;
    try {
      own = await this.community.ownPerson();
    } catch {
      return;
    }
    if (!own || this.me() !== userId) return;
    this.learn(own);
    if (own.sharesFavorites && own.favoritesSince !== this.store.get(userId)) await this.publishAll(userId, own.favoritesSince);
  }

  // A heart changed here.
  changed(change: FavoriteChange) {
    if (!this.me() || this.shares === false) return;
    this.queue.set(favoriteKey(change), change);
    void this.sendQueue();
  }

  private async sendQueue() {
    if (this.sending) return;
    this.sending = true;
    try {
      if (this.shares === null) {
        try {
          const own = await this.community.ownPerson();
          if (own) this.learn(own);
        } catch {
          this.retryLater();
          return;
        }
      }
      if (this.shares !== true) {
        this.queue.clear();
        return;
      }
      while (this.queue.size > 0) {
        const batch = [...this.queue.values()].slice(0, LONGEST_FAVORITES_SEND);
        for (const change of batch) this.queue.delete(favoriteKey(change));
        try {
          await this.community.sendFavorites(batch);
        } catch {
          this.putBack(batch);
          this.retryLater();
          return;
        }
      }
    } finally {
      this.sending = false;
    }
  }

  // A failed batch goes back, unless a newer change to the same item came in meanwhile.
  private putBack(batch: readonly FavoriteChange[]) {
    for (const change of batch) {
      const key = favoriteKey(change);
      if (!this.queue.has(key)) this.queue.set(key, change);
    }
  }

  private retryLater() {
    if (this.retrying) return;
    this.retrying = true;
    setTimeout(() => {
      this.retrying = false;
      if (this.queue.size > 0) void this.sendQueue();
    }, RETRY_MS);
  }

  // Sends every heart the collection holds, 200 at a time, and keeps since once all went.
  publishAll(userId: string, since: number): Promise<void> {
    const running = this.publishing;
    if (running && running.userId === userId && running.since === since) return running.done;
    const done = this.publish(userId, since).finally(() => {
      if (this.publishing?.done === done) this.publishing = null;
    });
    this.publishing = { userId, since, done };
    return done;
  }

  private async publish(userId: string, since: number) {
    let all: FavoriteChange[];
    try {
      all = await this.hearts();
    } catch {
      return;
    }
    // One change per item: two copies of one song are one heart on the page.
    const unique = [...new Map(all.map((change) => [favoriteKey(change), change])).values()];
    try {
      for (let at = 0; at < unique.length; at += LONGEST_FAVORITES_SEND) {
        if (this.me() !== userId) return;
        await this.community.sendFavorites(unique.slice(at, at + LONGEST_FAVORITES_SEND));
      }
    } catch {
      // Tried again on the next visit.
      return;
    }
    this.store.set(userId, since);
  }
}
