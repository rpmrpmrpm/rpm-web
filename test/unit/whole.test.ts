import { describe, expect, it } from 'vitest';

import { readWhole } from '../../src/views/whole';

// A signal that a whole answer arrived, as the services give it.
function signal() {
  const heard = new Set<() => void>();
  return {
    when: (again: () => void) => {
      heard.add(again);
      return () => heard.delete(again);
    },
    tell: () => heard.forEach((again) => again()),
    count: () => heard.size,
  };
}

function later<T>() {
  let settle: (value: T) => void = () => {};
  let fail: (error: unknown) => void = () => {};
  const promise = new Promise<T>((done, refuse) => {
    settle = done;
    fail = refuse;
  });
  return { promise, settle, fail };
}

const flush = () => new Promise((done) => setTimeout(done, 0));

describe('reading an answer that may grow', () => {
  it('shows the first answer, and reads again when the whole one arrives', async () => {
    const whole = signal();
    const answers = ['part', 'whole'];
    const shown: string[] = [];
    readWhole(async () => answers.shift()!, whole.when, (value) => shown.push(value));
    await flush();
    whole.tell();
    await flush();
    expect(shown).toEqual(['part', 'whole']);
  });

  it('does not let a first read that finishes late cover the whole one', async () => {
    const whole = signal();
    const first = later<string>();
    const reads = [first.promise, Promise.resolve('whole')];
    const shown: string[] = [];
    readWhole(() => reads.shift()!, whole.when, (value) => shown.push(value));
    whole.tell();
    await flush();
    first.settle('part');
    await flush();
    expect(shown).toEqual(['whole']);
  });

  it('shows nothing and stops listening once stopped', async () => {
    const whole = signal();
    const first = later<string>();
    const shown: string[] = [];
    const stop = readWhole(() => first.promise, whole.when, (value) => shown.push(value));
    stop();
    first.settle('part');
    await flush();
    expect(shown).toEqual([]);
    expect(whole.count()).toBe(0);
  });

  it('says a first read failed, and leaves what is shown when a second read fails', async () => {
    const whole = signal();
    const failures: boolean[] = [];
    const reads = [() => Promise.reject(new Error('down')), () => Promise.resolve('part'), () => Promise.reject(new Error('down'))];
    const shown: string[] = [];
    readWhole(() => reads.shift()!(), whole.when, (value) => shown.push(value), () => failures.push(true));
    await flush();
    whole.tell();
    await flush();
    whole.tell();
    await flush();
    expect(shown).toEqual(['part']);
    expect(failures).toEqual([true]);
  });
});
