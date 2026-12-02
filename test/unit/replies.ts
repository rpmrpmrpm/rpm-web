// Fake answers from Api.reply, for the stores' tests.

import { vi } from 'vitest';

import type { Reply } from '../../src/api/http';

export const whole = <T>(value: T): Reply<T> => ({ value, whole: true, later: null });

// A partial answer whose one re-ask gives second (null: the re-ask was not answered).
export const partial = <T>(value: T, second: Reply<T> | null): Reply<T> => ({ value, whole: false, later: Promise.resolve(second) });

// A partial answer whose re-ask has not come back yet. settle gives it its answer.
export function waiting<T>(value: T): { reply: Reply<T>; settle: (second: Reply<T> | null) => void } {
  let settle!: (second: Reply<T> | null) => void;
  const later = new Promise<Reply<T> | null>((done) => (settle = done));
  return { reply: { value, whole: false, later }, settle };
}

// Api.reply answering every path whole, with what answer gives for it.
export const replying = (answer: (path: string) => unknown) =>
  vi.fn(async <T>(path: string, read: (raw: unknown) => T): Promise<Reply<T>> => whole(read(answer(path))));

// Lets every promise that is ready run.
export const settled = () => new Promise<void>((done) => setTimeout(done, 0));
