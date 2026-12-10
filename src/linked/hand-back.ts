// The consent page of Dropbox or OneDrive sends its tab back to the web app with
// ?link=dropbox&linkState=…&linkCode=…, or with ?linkError=dropbox when the person said no. That tab
// tells the tab that started the link, which finishes it, and then closes. When no tab answers (the
// starting tab was closed, or the consent opened in the same tab), the returning tab keeps the return and
// finishes it itself in Settings.
//
// The tabs talk on the BroadcastChannel LINKED_CHANNEL:
// - return: a returning tab announces what came back, with an id of its own.
// - taken: the tab that is waiting for that provider answers with the same id.
// - linked: a tab made a link with a state. A code is used once, so another tab that finishes the same
//   state is answered "expired", and that answer is not an error.

import { canBeLinked } from './card';

export const LINKED_CHANNEL = 'rpm-linked';

// How long a returning tab waits for the starting tab to answer. A tab in the background still hears a
// message at once, so this is long enough.
export const ANSWER_WAIT_MS = 2000;

// What came back from a consent page: a code to finish the link with, or a refusal.
export type LinkReturn = { provider: string; state: string; code: string } | { provider: string; error: true };

type Message = { kind: 'return'; id: string; ret: LinkReturn } | { kind: 'taken'; id: string } | { kind: 'linked'; state: string };

// The return in an address's query, or null when the address is not one.
export function readReturn(search: string): LinkReturn | null {
  const query = new URLSearchParams(search);
  const refused = query.get('linkError');
  if (refused !== null) return canBeLinked(refused) ? { provider: refused, error: true } : null;
  const provider = query.get('link');
  const state = query.get('linkState');
  const code = query.get('linkCode');
  return provider && canBeLinked(provider) && state && code ? { provider, state, code } : null;
}

// Tells the other tabs what came back. taken: a tab that is waiting for it answered, and finishes it.
// alone: no tab answered within waitMs, so this tab finishes it.
export function announce(ret: LinkReturn, channel: BroadcastChannel, waitMs: number): Promise<'taken' | 'alone'> {
  const id = crypto.randomUUID();
  return new Promise((done) => {
    const heard = (event: MessageEvent) => {
      const message = event.data as Message | null;
      if (message?.kind === 'taken' && message.id === id) end('taken');
    };
    const timer = setTimeout(() => end('alone'), waitMs);
    function end(how: 'taken' | 'alone') {
      clearTimeout(timer);
      channel.removeEventListener('message', heard);
      done(how);
    }
    channel.addEventListener('message', heard);
    channel.postMessage({ kind: 'return', id, ret } satisfies Message);
  });
}

export interface ReturnTaker {
  // Whether this tab takes the return and finishes it. Only a tab that is waiting for the provider does.
  take(ret: LinkReturn): boolean;
  // Another tab made a link with state.
  finished(state: string): void;
}

// The side of a tab that may have started a link: answers a return it takes, so the returning tab closes.
// Returns the function that stops listening.
export function answerReturns(channel: BroadcastChannel, taker: ReturnTaker): () => void {
  const heard = (event: MessageEvent) => {
    const message = event.data as Message | null;
    if (message?.kind === 'return' && taker.take(message.ret)) channel.postMessage({ kind: 'taken', id: message.id } satisfies Message);
    else if (message?.kind === 'linked' && typeof message.state === 'string') taker.finished(message.state);
  };
  channel.addEventListener('message', heard);
  return () => channel.removeEventListener('message', heard);
}

// Tells the other tabs that a link was made with state.
export function tellLinked(channel: BroadcastChannel, state: string) {
  channel.postMessage({ kind: 'linked', state } satisfies Message);
}

// The return this tab kept because no tab answered. Settings takes it when it opens.
let kept: LinkReturn | null = null;

export function keep(ret: LinkReturn) {
  kept = ret;
}

export function takeKept(): LinkReturn | null {
  const ret = kept;
  kept = null;
  return ret;
}
