import { describe, expect, it } from 'vitest';

import { UploadLanes, type LaneLimits } from '../../src/import/upload-lanes';

const COMPUTER: LaneLimits = { start: 3, most: 10, bytes: 1e9 };

// A line that carries `whole` bytes a second, of which one track gets at most `each`. A track ends each second when
// there are more than the lanes allow; the others only hold their lanes. supply is how many tracks there are to send
// at a time.
function line(limits: LaneLimits, { whole, each, supply = Infinity }: { whole: number; each: number; supply?: number }) {
  let clock = 0;
  let under = 0;
  const lanes = new UploadLanes(limits, () => clock);
  const speed = { whole, each };
  const leaves: (() => void)[] = [];
  const feed = async () => {
    while (under < supply) {
      const leave = await lanes.enter(1000);
      under++;
      leaves.push(leave);
    }
  };
  void feed();
  return {
    lanes,
    speed,
    get under() { return under; },
    end: () => { under--; leaves.shift()!(); },
    async run(seconds: number) {
      for (let tick = 0; tick < seconds * 4; tick++) {
        clock += 250;
        if (tick % 4 === 3 && under > lanes.allowed) this.end();
        lanes.sent(Math.min(speed.whole, under * speed.each) / 4);
        // Lets the feeder take a lane that was just added.
        await Promise.resolve();
        await Promise.resolve();
      }
    },
  };
}

describe('the lanes of an upload', () => {
  it('adds lanes while each one makes the line faster, up to the most', async () => {
    const wide = line(COMPUTER, { whole: 1e9, each: 1e6 });
    await wide.run(60);
    expect([wide.lanes.allowed, wide.under]).toEqual([10, 10]);
    await wide.run(300);
    expect(wide.lanes.allowed).toBe(10);
  });

  it('stays at the number that fills the line', async () => {
    const narrow = line(COMPUTER, { whole: 5e6, each: 1e6 });
    // 3 lanes carry 3, 5 carry 5, and 7 carry no more than 5.
    await narrow.run(40);
    expect(narrow.lanes.allowed).toBe(5);
  });

  it('keeps the start on a line that three tracks fill, and tries again about once a minute', async () => {
    const full = line(COMPUTER, { whole: 1e6, each: 1e6 });
    await full.run(25);
    expect(full.lanes.allowed).toBe(3);
    // The line got wider. The next try finds it.
    full.speed.whole = 1e9;
    await full.run(40);
    expect(full.lanes.allowed).toBe(3);
    await full.run(60);
    expect(full.lanes.allowed).toBeGreaterThan(5);
  });

  it('does not judge the speed while a lane has no track', async () => {
    const slow = line(COMPUTER, { whole: 1e9, each: 1e6, supply: 2 });
    await slow.run(120);
    expect(slow.lanes.allowed).toBe(3);
  });

  it('halves the number once when several requests get no answer, and never below one', async () => {
    const wide = line(COMPUTER, { whole: 1e9, each: 1e6 });
    await wide.run(60);
    for (let i = 0; i < 10; i++) wide.lanes.noAnswer();
    expect(wide.lanes.allowed).toBe(5);
    for (const allowed of [2, 1, 1]) {
      await wide.run(4);
      wide.lanes.noAnswer();
      expect(wide.lanes.allowed).toBe(allowed);
    }
  });

  it('lets the tracks under way finish when the number falls', async () => {
    const wide = line(COMPUTER, { whole: 1e9, each: 1e6 });
    await wide.run(60);
    wide.lanes.noAnswer();
    expect(wide.under).toBe(10);
    await wide.run(3);
    expect(wide.under).toBe(7);
    await wide.run(3);
    expect(wide.under).toBe(5);
  });

  it('does not judge the speed while more tracks are under way than there are lanes', async () => {
    let clock = 0;
    const lanes = new UploadLanes({ start: 4, most: 8, bytes: 1e9 }, () => clock);
    for (let i = 0; i < 4; i++) await lanes.enter(1);
    void lanes.enter(1);
    lanes.noAnswer();
    // The four tracks of before still send, long after the wait for another try is over.
    for (; clock < 200_000; clock += 250) lanes.sent(1000);
    expect(lanes.allowed).toBe(2);
  });

  it('forgets a pause: a window with nothing sent in it says nothing', async () => {
    let clock = 0;
    const lanes = new UploadLanes({ start: 1, most: 3, bytes: 1e9 }, () => clock);
    await lanes.enter(1);
    clock = 3000;
    lanes.sent(1);
    clock = 3_600_000;
    lanes.sent(1);
    expect(lanes.allowed).toBe(1);
  });

  it('gives lanes in the order of asking and holds the files to the memory limit', async () => {
    const lanes = new UploadLanes({ start: 3, most: 3, bytes: 100 }, () => 0);
    const order: string[] = [];
    const enter = (name: string, bytes: number) => lanes.enter(bytes).then((leave) => (order.push(name), leave));
    const first = enter('a', 60);
    void enter('b', 60);
    void enter('c', 10);
    await Promise.resolve();
    await Promise.resolve();
    // b does not fit beside a. c would, but it asked later.
    expect(order).toEqual(['a']);
    (await first)();
    await Promise.resolve();
    await Promise.resolve();
    expect(order).toEqual(['a', 'b', 'c']);
  });

  it('sends a file above the memory limit alone', async () => {
    const lanes = new UploadLanes({ start: 3, most: 3, bytes: 100 }, () => 0);
    const leave = await lanes.enter(500);
    let entered = false;
    void lanes.enter(1).then(() => (entered = true));
    await Promise.resolve();
    expect(entered).toBe(false);
    leave();
    await Promise.resolve();
    expect(entered).toBe(true);
  });
});
