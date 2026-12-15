import { describe, expect, it } from 'vitest';

import { readDriveContents, readFolderTally, type DriveContents, type LinkedFolder, type LinkedSourceEntry } from '../../src/api/wire';
import { sentence } from '../../src/linked/card';
import { brandOf } from '../../src/linked/brand';
import { bytesText, chosenFolder, footerTotal, limiter, rowCount, summaryLine, tallyOf, totalText, type Tally } from '../../src/linked/picker';

const folder = (id: string, path: string): LinkedFolder => ({ id, path });

describe('the total at the foot of the folder picker', () => {
  const music = folder('m', '/Music');
  const tracks = folder('t', '/Documents/User Tracks');
  const counted = (tracks: number, bytes: number, complete = true): Tally => ({ tracks, bytes, complete });

  it('says rpm reads nothing when no folder is ticked', () => {
    expect(footerTotal([], [], new Map())).toEqual({ kind: 'nothing' });
    expect(totalText({ kind: 'nothing' })).toEqual([sentence('Linked_ReadsNone')]);
  });

  // /Music without /Music/Talk, and /Music/Talk/Songs ticked again inside it.
  it('takes a left-out folder off the folder around it', () => {
    const talk = folder('k', '/Music/Talk');
    const songs = folder('s', '/Music/Talk/Songs');
    const ticked = [music, songs, tracks];
    const tallies = new Map<string, Tally>([
      ['m', counted(62, 1500)],
      ['k', counted(20, 500)],
      ['s', counted(5, 100)],
      ['t', counted(11, 400)],
    ]);
    expect(tallyOf(music, ticked, [talk], tallies)).toEqual(counted(42, 1000));
    expect(tallyOf(songs, ticked, [talk], tallies)).toEqual(counted(5, 100));
    expect(footerTotal(ticked, [talk], tallies)).toEqual({ kind: 'sum', tracks: 58, atLeast: false, folders: 3, bytes: 1500 });

    expect(tallyOf(music, ticked, [talk], new Map(tallies).set('m', counted(10, 300, false)))).toEqual(counted(0, 0, false));
    const counting = new Map(tallies).set('k', 'counting');
    expect(tallyOf(music, ticked, [talk], counting)).toBe('counting');
    expect(footerTotal(ticked, [talk], counting)).toEqual({ kind: 'counting', folders: 3 });
    expect(footerTotal(ticked, [talk], new Map(tallies).set('k', 'failed'))).toEqual({ kind: 'failed' });
    tallies.delete('k');
    expect(tallyOf(music, ticked, [talk], tallies)).toBeUndefined();
  });

  it('counts while a ticked folder is being counted, even when another is done', () => {
    expect(footerTotal([music, tracks], [], new Map<string, Tally>([['t', counted(13, 5)], ['m', 'counting']]))).toEqual({ kind: 'counting', folders: 2 });
    expect(footerTotal([music], [], new Map())).toEqual({ kind: 'counting', folders: 1 });
  });

  it('says the tracks could not be counted when one count failed, never a smaller number', () => {
    expect(footerTotal([music, tracks], [], new Map([['m', counted(62, 5)], ['t', 'failed']]))).toEqual({ kind: 'failed' });
  });

  it('says at least when a count stopped early', () => {
    const total = footerTotal([music, tracks], [], new Map([['m', counted(2000, 5, false)], ['t', counted(11, 5)]]));
    expect(total).toEqual({ kind: 'sum', tracks: 2011, atLeast: true, folders: 2, bytes: 10 });
  });

  it('puts the total into words', () => {
    expect(totalText({ kind: 'sum', tracks: 84, atLeast: false, folders: 1, bytes: 1.4 * 1024 ** 3 })).toEqual([
      sentence('Linked_TrackCount', 84),
      sentence('Linked_FolderCountOne'),
      sentence('Unit_GB', '1.4'),
    ]);
    expect(totalText({ kind: 'sum', tracks: 1, atLeast: false, folders: 2, bytes: 0 })).toEqual([
      sentence('Linked_TrackCountOne'),
      sentence('Linked_FolderCount', 2),
    ]);
    expect(totalText({ kind: 'sum', tracks: 2011, atLeast: true, folders: 2, bytes: 10 })[0]).toEqual(sentence('Linked_TrackCountAtLeast', 2011));
    expect(totalText({ kind: 'counting', folders: 2 })).toEqual([sentence('Linked_Counting'), sentence('Linked_FolderCount', 2)]);
    expect(totalText({ kind: 'failed' })).toEqual([sentence('Linked_CountFailed')]);
  });

  it('shows the count of a ticked folder on its row only once it is counted', () => {
    expect(rowCount(counted(84, 1))).toEqual(sentence('Linked_TrackCount', 84));
    expect(rowCount(counted(500, 1, false))).toEqual(sentence('Linked_TrackCountAtLeast', 500));
    expect(rowCount('counting')).toBeNull();
    expect(rowCount('failed')).toBeNull();
    expect(rowCount(undefined)).toBeNull();
  });
});

describe('sizes', () => {
  it('uses the unit that keeps the number small', () => {
    expect(bytesText(512)).toEqual(sentence('Unit_Bytes', '512'));
    expect(bytesText(2048)).toEqual(sentence('Unit_KB', '2'));
    expect(bytesText(12.25 * 1024 * 1024)).toEqual(sentence('Unit_MB', '12.3'));
    expect(bytesText(1.234 * 1024 ** 3)).toEqual(sentence('Unit_GB', '1.23'));
  });
});

describe('the folder the right pane shows', () => {
  const saved = (...folders: LinkedFolder[]): LinkedSourceEntry => ({
    provider: 'onedrive',
    state: 'linked',
    accountName: null,
    canWrite: false,
    folders,
    excluded: [],
    trackCount: 0,
    missingCount: 0,
    scanning: false,
    lastScanAt: 0,
    lastScanResult: null,
  });
  const picked = { id: 'p', path: '/Photos', name: 'Photos' };

  // The folders saved when the window opened, not the ticks: ticking a folder in the pane must not move
  // the pane into it.
  it('is the one the person chose, else the first saved, else the root', () => {
    expect(chosenFolder(picked, saved(folder('t1', '/Music/OutKast')))).toEqual(picked);
    expect(chosenFolder(null, saved(folder('t1', '/Music/OutKast')))).toEqual({ id: 't1', path: '/Music/OutKast', name: 'OutKast' });
    expect(chosenFolder(null, saved())).toBeNull();
  });
});

describe('counting several folders', () => {
  it('runs at most the given number of counts at once, the others in the order they came', async () => {
    const run = limiter(2);
    let running = 0;
    let most = 0;
    const started: number[] = [];
    const finish: (() => void)[] = [];
    const counts = [0, 1, 2, 3, 4].map((n) =>
      run(async () => {
        started.push(n);
        most = Math.max(most, ++running);
        await new Promise<void>((done) => finish.push(done));
        running--;
        return n;
      }),
    );
    const settle = () => new Promise((done) => setTimeout(done, 0));
    await settle();
    expect(started).toEqual([0, 1]);
    while (finish.length > 0) {
      finish.shift()!();
      await settle();
    }
    expect(await Promise.all(counts)).toEqual([0, 1, 2, 3, 4]);
    expect(started).toEqual([0, 1, 2, 3, 4]);
    expect(most).toBe(2);
  });

  it('lets the next count start when one fails', async () => {
    const run = limiter(1);
    const failed = run(async () => {
      throw new Error('down');
    });
    const next = run(async () => 'counted');
    await expect(failed).rejects.toThrow('down');
    await expect(next).resolves.toBe('counted');
  });
});

describe('the line under the folder name', () => {
  const contents = (files: [string, number][], folders = 0): DriveContents => ({
    folders: Array.from({ length: folders }, (_, i) => ({ id: `f${i}`, path: `/A/f${i}`, name: `f${i}` })),
    files: files.map(([format, size], i) => ({ id: `${i}`, name: `${i}.x`, size, format, number: i + 1, title: `${i}` })),
    cover: null,
  });

  it('names the folder it is in, the tracks, their formats and their size', () => {
    expect(summaryLine(contents([['FLAC', 1024 * 1024], ['FLAC', 1024 * 1024], ['MP3', 1024 * 1024]]), 'OutKast')).toEqual([
      'OutKast',
      sentence('Linked_TrackCount', 3),
      'FLAC, MP3',
      sentence('Unit_MB', '3'),
    ]);
  });

  it('counts the folders of a folder that holds folders, and leaves out what it does not have', () => {
    expect(summaryLine(contents([], 4), null)).toEqual([sentence('Linked_FolderCount', 4)]);
    expect(summaryLine(contents([['MP3', 10]], 1), null)).toEqual([sentence('Linked_FolderCountOne'), sentence('Linked_TrackCountOne'), 'MP3', sentence('Unit_Bytes', '10')]);
    expect(summaryLine(contents([]), null)).toEqual([]);
  });
});

describe('the answers of the contents and tally routes', () => {
  it('reads a folder with its audio files and its cover', () => {
    const read = readDriveContents({
      folders: [{ id: 'a', path: '/A', name: 'A' }],
      files: [{ id: 'f', name: '01 - Intro.mp3', size: 99, format: 'MP3', number: 1, title: 'Intro' }, { id: 'g', name: 'x.flac', size: 5, format: 'FLAC', number: null, title: 'x' }],
      cover: 'data:image/jpeg;base64,AQID',
    });
    expect(read.files).toEqual([
      { id: 'f', name: '01 - Intro.mp3', size: 99, format: 'MP3', number: 1, title: 'Intro' },
      { id: 'g', name: 'x.flac', size: 5, format: 'FLAC', number: null, title: 'x' },
    ]);
    expect(read.cover).toBe('data:image/jpeg;base64,AQID');
  });

  it('takes a cover only as a picture inside the answer', () => {
    expect(readDriveContents({ folders: [], files: [], cover: 'https://elsewhere.example/c.jpg' }).cover).toBeNull();
    expect(readDriveContents({ folders: [], files: [], cover: null }).cover).toBeNull();
  });

  it('refuses an answer without its lists, because an error is not an empty folder', () => {
    expect(() => readDriveContents({ folders: [] })).toThrow();
    expect(() => readDriveContents({ files: [] })).toThrow();
  });

  it('reads a tally, and refuses one without its numbers', () => {
    expect(readFolderTally({ tracks: 3, bytes: 10, complete: true })).toEqual({ tracks: 3, bytes: 10, complete: true });
    expect(readFolderTally({ tracks: 3, bytes: 10 })).toEqual({ tracks: 3, bytes: 10, complete: false });
    expect(() => readFolderTally({ bytes: 10, complete: true })).toThrow();
    expect(() => readFolderTally({ tracks: 3, complete: true })).toThrow();
  });
});

describe('provider colours', () => {
  it('gives each provider its own colours and logo, and a plain look to one it does not know', () => {
    expect(brandOf('dropbox').p1).toBe('#0061fe');
    expect(brandOf('onedrive').p1).toBe('#0f78d4');
    expect(brandOf('googledrive').p2).toBe('#34a853');
    expect(brandOf('dropbox').logo).not.toBe(brandOf('onedrive').logo);
    expect(brandOf('other').logo).toBeNull();
  });
});
