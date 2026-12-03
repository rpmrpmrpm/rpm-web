// How a screen reads an answer that may be only part of one: it shows the first answer at once, and reads again when
// the service says the whole answer arrived (the service then has it, so no request is made). Reads are numbered, and
// only the newest one is shown, so a first read that finishes late cannot cover the whole one.

// read: the read, as the screen makes it. whenWhole: the service's signal for this subject (artistArt.whenWhole and the
// others). show: puts an answer on screen. failed: called when a read fails while nothing is shown yet. A failed read
// after an answer was shown leaves that answer on screen. Returns the way to stop, for the screen's effect to return.
export function readWhole<T>(
  read: () => Promise<T>,
  whenWhole: (again: () => void) => () => void,
  show: (value: T) => void,
  failed?: (error: unknown) => void,
): () => void {
  let asks = 0;
  let shown = false;
  let stopped = false;

  const ask = () => {
    const mine = ++asks;
    read().then(
      (value) => {
        if (stopped || mine !== asks) return;
        shown = true;
        show(value);
      },
      (error: unknown) => {
        if (stopped || mine !== asks || shown) return;
        failed?.(error);
      },
    );
  };

  ask();
  const stop = whenWhole(ask);
  return () => {
    stopped = true;
    stop();
  };
}

// The signal for an answer that is never partial (a person's own banner, a record's own cover).
export const alreadyWhole = (_again: () => void): (() => void) => () => {};
