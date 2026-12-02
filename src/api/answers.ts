// Answers from the rpm API kept for the visit, by key, for routes whose answer may be only part of one (see Reply).
// A whole answer is kept. A partial one is shown and held only while its one re-ask runs, so a page that asks in that
// time is given it without a request. A whole re-ask replaces it and its key is told to the listeners, so a page that
// shows the part can ask again. Anything else (a re-ask that is still partial, or that failed) is forgotten, and so is
// a failure: the next look asks the API again.

import type { Reply } from './http';

export interface Said<T> {
  value: T;
  whole: boolean;
}

export class Answers<T> {
  private readonly held = new Map<string, Promise<Said<T>>>();
  private readonly listeners = new Set<(key: string) => void>();

  get(key: string, ask: () => Promise<Reply<T>>): Promise<T> {
    return this.said(key, ask).then((said) => said.value);
  }

  // The answer with whether it is whole: a caller that keeps something it works out from the answer keeps it only from
  // a whole one.
  said(key: string, ask: () => Promise<Reply<T>>): Promise<Said<T>> {
    const known = this.held.get(key);
    if (known) return known;

    const asked: Promise<Said<T>> = ask().then((reply) => {
      if (!reply.whole) this.settle(key, asked, reply.later);
      return { value: reply.value, whole: reply.whole };
    });
    asked.catch(() => this.drop(key, asked));
    this.held.set(key, asked);
    return asked;
  }

  // Called with each key whose whole answer arrived after a partial one was given. Returns the way to stop.
  listen(listener: (key: string) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private settle(key: string, part: Promise<Said<T>>, later: Promise<Reply<T> | null> | null) {
    if (!later) {
      queueMicrotask(() => this.drop(key, part));
      return;
    }
    void later.then((second) => {
      if (this.held.get(key) !== part) return;
      if (!second?.whole) {
        this.held.delete(key);
        return;
      }
      this.held.set(key, Promise.resolve({ value: second.value, whole: true }));
      for (const listener of this.listeners) listener(key);
    });
  }

  // Only this ask's entry: a newer ask for the same key may have taken its place.
  private drop(key: string, asked: Promise<Said<T>>) {
    if (this.held.get(key) === asked) this.held.delete(key);
  }
}
