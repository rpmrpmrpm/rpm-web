// How many tracks are sent at the same time. The number follows the measured speed: two more are tried, and
// kept only when the whole line got faster. It is RPM.Core/Cloud/UploadLanes.cs of the desktop app, which also
// has no limit on memory because it sends from the disk.

export interface LaneLimits {
  // How many tracks a run starts with, and the most it may reach.
  start: number;
  most: number;
  // The most bytes the files under way may have together, because their copies are held in memory. A larger
  // file goes alone.
  bytes: number;
}

// The wait after a change of the number, before bytes are counted, and how long they are counted for.
const SETTLE_MS = 3000;
const WINDOW_MS = 8000;
// How long a number that was not worth raising stays, before a raise is tried again.
const HOLD_MS = 60_000;
const STEP = 2;
// How much faster the line has to be for two more lanes to stay.
const WORTH = 1.1;
// The part of a window in which the number of tracks under way may differ from the number of lanes: a lane with no
// track, or a track that still finishes after the number fell. Above it, the speed says nothing about the number.
const OFF = 0.1;

export class UploadLanes {
  // How many tracks may be under way now.
  allowed: number;
  private under = 0;
  private held = 0;
  private readonly waiting: { bytes: number; enter: (leave: () => void) => void }[] = [];

  // The window: when it starts to count (in the future while a change settles), the bytes sent in it, and how long
  // the tracks under way were not as many as the lanes. offSince is since when they are not, or null while they are.
  private from: number;
  private sentBytes = 0;
  private offMs = 0;
  private offSince: number | null;

  // The number of lanes and the speed before the raise that is being tried, or null when none is.
  private trial: { lanes: number; speed: number } | null = null;
  private holdUntil = 0;
  private halvedAt = -Infinity;

  constructor(private readonly limits: LaneLimits, private readonly now: () => number = () => performance.now()) {
    this.allowed = limits.start;
    this.from = now();
    this.offSince = this.from;
  }

  // Waits for a free lane, in the order of asking, and gives the function that leaves it. A caller leaves in a
  // finally, once.
  enter(bytes: number): Promise<() => void> {
    return new Promise((enter) => {
      this.waiting.push({ bytes, enter });
      this.admit();
    });
  }

  // Bytes that reached the store. A track the store had already counts with its size: it is done just the same.
  sent(bytes: number) {
    const at = this.now();
    if (at < this.from) return;
    this.sentBytes += bytes;
    const span = at - this.from;
    if (span < WINDOW_MS) return;

    const off = this.offMs + (this.offSince === null ? 0 : at - Math.max(this.offSince, this.from));
    // A window that is much too long had a pause in it: the computer slept, or nothing was sent.
    if (off > span * OFF || span > WINDOW_MS * 2) return this.measureFrom(at);
    this.judge(this.sentBytes / span, at);
  }

  // A request got no answer, or the service said it is too busy. Several fail together when the line drops, so
  // only the first of them halves the number.
  noAnswer() {
    const at = this.now();
    if (at - this.halvedAt < SETTLE_MS) return;
    this.halvedAt = at;
    this.trial = null;
    this.holdUntil = at + HOLD_MS;
    this.change(Math.max(1, Math.floor(this.allowed / 2)), at);
  }

  private judge(speed: number, at: number) {
    if (this.trial && speed < this.trial.speed * WORTH) {
      const { lanes } = this.trial;
      this.trial = null;
      this.holdUntil = at + HOLD_MS;
      this.change(lanes, at);
    } else if (this.allowed < this.limits.most && at >= this.holdUntil) {
      this.trial = { lanes: this.allowed, speed };
      this.change(Math.min(this.limits.most, this.allowed + STEP), at);
    } else {
      this.trial = null;
      this.measureFrom(at);
    }
  }

  // Fewer lanes let the tracks under way finish. More lanes take waiting tracks at once.
  private change(lanes: number, at: number) {
    this.allowed = lanes;
    this.measureFrom(at + SETTLE_MS);
    this.admit();
  }

  private measureFrom(at: number) {
    this.from = at;
    this.sentBytes = 0;
    this.offMs = 0;
  }

  private admit() {
    for (let next = this.waiting[0]; next && this.under < this.allowed; next = this.waiting[0]) {
      if (this.under > 0 && this.held + next.bytes > this.limits.bytes) break;
      this.waiting.shift();
      const { bytes, enter } = next;
      this.under++;
      this.held += bytes;
      enter(() => {
        this.under--;
        this.held -= bytes;
        this.admit();
      });
    }

    const at = this.now();
    if (this.under !== this.allowed) this.offSince ??= at;
    else if (this.offSince !== null) {
      this.offMs += Math.max(0, at - Math.max(this.offSince, this.from));
      this.offSince = null;
    }
  }
}
