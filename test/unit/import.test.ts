import { createHash } from 'node:crypto';

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { Api } from '../../src/api/http';
import { bestPreset, parseFilename } from '../../src/import/filename-tags';
import type { Transfers } from '../../src/api/transfers';
import { answerChallenge, buildSidecar, catalogueTags, classify, Importer, normalizeMime } from '../../src/import/importer';
import type { ImportMedia } from '../../src/import/media';
import { UploadLine } from '../../src/import/upload-line';
import { listedTitle, relativePath, sanitizeSegment } from '../../src/import/naming';
import { allImported, type ImportRow, ImportQueue } from '../../src/import/queue';
import { releaseOf, type StoredCopy } from '../../src/library/grouping';

const file = (name: string, size = 10) => new File([new Uint8Array(size)], name);

function queueOf(...paths: string[]) {
  const queue = new ImportQueue();
  const rows = queue.add(paths.map((path) => ({ file: file(path.split('/').pop()!), path })));
  for (const row of rows) if (row.state === 'reading') row.state = 'ready';
  return { queue, rows };
}

describe('filing a track', () => {
  const facts = { Artist: 'Radiohead', Album: 'OK Computer', Title: 'Paranoid Android', TrackNumber: 2 };

  it('uses the default pattern', () => {
    expect(relativePath(facts, 'x.flac', '.flac')).toBe('Radiohead/OK Computer/02 - Paranoid Android.flac');
  });

  it('prefers the album artist for the folder', () => {
    expect(relativePath({ ...facts, Artist: 'Snap!', AlbumArtist: 'Various' }, 'x.mp3', '.mp3')).toBe('Various/OK Computer/02 - Paranoid Android.mp3');
  });

  it('files a track with no album one level up, not in an Unknown folder', () => {
    expect(relativePath({ ...facts, Album: '' }, 'x.mp3', '.mp3')).toBe('Radiohead/02 - Paranoid Android.mp3');
  });

  it('drops the number and its separator when there is none', () => {
    expect(relativePath({ ...facts, TrackNumber: 0 }, 'x.mp3', '.mp3')).toBe('Radiohead/OK Computer/Paranoid Android.mp3');
  });

  it('falls back to the file name and to an unknown artist', () => {
    expect(relativePath({}, 'My Song.flac', '.flac')).toBe('Unknown Artist/My Song.flac');
  });

  it('cleans a segment', () => {
    expect(sanitizeSegment('AC/DC: Back?  In*Black.')).toBe('AC DC Back InBlack');
    expect(sanitizeSegment('CON')).toBe('CON_');
    expect(sanitizeSegment('   ')).toBe('Unknown');
    expect(sanitizeSegment('x'.repeat(200))).toHaveLength(120);
  });
});

describe('the title a track is listed under', () => {
  it('is the title tag', () => {
    expect(listedTitle({ Title: 'Paranoid Android' }, '02 x.flac')).toBe('Paranoid Android');
  });

  it('is the file name without its extension when there is no title tag', () => {
    expect(listedTitle({}, '09 - Winner.mp3')).toBe('09 - Winner');
    expect(listedTitle({ Title: '  ' }, 'Mr.T.mp3')).toBe('Mr.T');
  });

  it('is not known when the file has no name either', () => {
    expect(listedTitle({}, '.mp3')).toBeNull();
  });
});

describe('tags from a file name', () => {
  it('reads a numbered track and leaves the extension out', () => {
    expect(parseFilename('Album/03 - On My Way Home.flac', '{track} - {title}')).toEqual({ track: '03', title: 'On My Way Home' });
  });

  it('breaks at the first dash', () => {
    expect(parseFilename('Simon - Garfunkel - The Boxer.mp3', '{artist} - {title}')).toEqual({ artist: 'Simon', title: 'Garfunkel - The Boxer' });
  });

  it('reads the folders a pattern asks for', () => {
    expect(parseFilename('M/Abba/Gold (1992)/01 - SOS.flac', '{artist}/{album} ({year})/{track} - {title}')).toEqual({
      artist: 'Abba', album: 'Gold', year: '1992', track: '01', title: 'SOS',
    });
  });

  it('answers nothing when the name does not fit', () => {
    expect(parseFilename('no dash here.mp3', '{track} - {title}')).toBeNull();
  });

  it('finds the preset most files match', () => {
    expect(bestPreset(['01. One.mp3', '02. Two.mp3'])).toBe(1);
  });
});

describe('the queue', () => {
  it('ticks what it can import and refuses what the store cannot hold', () => {
    const { rows } = queueOf('A/1.flac', 'A/2.ape');
    expect(rows[0]).toMatchObject({ ticked: true, state: 'ready' });
    expect(rows[1]).toMatchObject({ ticked: false, state: 'refused', note: 'Web_ImportCannotStore' });
  });

  it('skips what is not audio, keeps a folder cover, and does not add a file twice', () => {
    const queue = new ImportQueue();
    const song = { file: file('1.flac'), path: 'A/1.flac' };
    queue.add([song, { file: file('notes.txt'), path: 'A/notes.txt' }, { file: file('cover.jpg'), path: 'A/cover.jpg' }, { file: file('._1.flac'), path: 'A/._1.flac' }]);
    queue.add([song]);
    expect(queue.rows).toHaveLength(1);
    expect(queue.covers.get('A')?.name).toBe('cover.jpg');
  });

  it('acts on the ticks, or on the row under the pointer when nothing is ticked', () => {
    const { queue, rows } = queueOf('A/1.flac', 'A/2.flac');
    queue.setAllTicks(false);
    expect(queue.acting(rows[1])).toEqual([rows[1]]);
    queue.setTick(rows[0]!, true);
    expect(queue.acting(rows[1])).toEqual([rows[0]]);
  });

  it('does not change a track number when a row is dragged', () => {
    const { queue, rows } = queueOf('A/1.flac', 'A/2.flac', 'A/3.flac');
    rows[0]!.tags.TrackNumber = 1;
    queue.move([rows[2]!], rows[0]!);
    expect(queue.rows.map((r) => r.path)).toEqual(['A/3.flac', 'A/1.flac', 'A/2.flac']);
    expect(rows[0]!.tags.TrackNumber).toBe(1);
  });

  it('numbers in the order the rows stand, per disc, when asked', () => {
    const { queue, rows } = queueOf('A/a.flac', 'A/b.flac', 'A/c.flac');
    rows[2]!.tags.DiscNumber = 2;
    queue.move([rows[1]!], rows[0]!);
    queue.numberTracks(rows);
    expect(rows.map((r) => r.tags.TrackNumber)).toEqual([2, 1, 1]);
    expect(rows[0]!.tags.TrackCount).toBe(2);
  });

  it('gives a row dragged onto another record that record, and keeps its own title', () => {
    const { queue, rows } = queueOf('A/1.flac', 'B/2.flac');
    Object.assign(rows[0]!.tags, { Album: 'One', AlbumArtist: 'A', Year: 2000, Title: 'mine' });
    Object.assign(rows[1]!.tags, { Album: 'Two', AlbumArtist: 'B', Year: 1990, Title: 'theirs' });
    const target = queue.groups().find((group) => group.album === 'Two')!;
    queue.move([rows[0]!], null, target);
    expect(rows[0]!.tags).toMatchObject({ Album: 'Two', AlbumArtist: 'B', Year: 1990, Title: 'mine' });
  });

  it('groups by record before and after the tags are read', () => {
    const { queue, rows } = queueOf('A/X/1.flac', 'A/X/2.flac', 'B/Y/1.flac');
    expect(queue.groups().map((g) => g.album)).toEqual(['X', 'Y']);
    rows[2]!.tags.Album = 'X';
    expect(queue.groups()).toHaveLength(1);
  });

  it('counts the whole queue', () => {
    const { queue, rows } = queueOf('A/1.flac', 'A/2.flac');
    queue.setTick(rows[0]!, false);
    expect(queue.counts()).toMatchObject({ total: 2, ticked: 1, missing: 2 });
  });
});

describe('what goes to the store', () => {
  const row = () => queueOf('A/1.flac').rows[0]!;

  it('names the sidecar as the desktop reads it and leaves empty fields out', () => {
    const track = row();
    Object.assign(track.tags, { Title: 'T', Genre: '', Year: 0, TrackNumber: 3 });
    const sidecar = buildSidecar(track, 'id-1', 'A/T.flac', { bytes: new Uint8Array([1, 2]), mime: 'image/png' });
    expect(sidecar).toMatchObject({ Version: 5, RelativePath: 'A/T.flac', Extension: '.flac', Title: 'T', TrackNumber: 3, RpmId: 'id-1', Art: 'AQI=', ArtMime: 'image/png' });
    expect(sidecar).not.toHaveProperty('Genre');
    expect(sidecar).not.toHaveProperty('Year');
  });

  it('sends the catalogue fields under the wire names', () => {
    const track = row();
    Object.assign(track.tags, { DurationSeconds: 12.5, TrackNumber: 1, Composers: 'C' });
    expect(catalogueTags(track)).toMatchObject({ durationSeconds: 12.5, trackNumber: 1, extension: '.flac', composer: 'C' });
  });

  it('answers a challenge over the nonce and the exact bytes', async () => {
    const bytes = Uint8Array.from([0, 1, 2, 3, 4, 5]);
    const nonce = Uint8Array.from([9, 9]);
    const [answer] = await answerChallenge(bytes, nonce, [{ offset: 2, length: 3 }]);
    expect(answer).toBe(createHash('sha256').update(Buffer.from([9, 9, 2, 3, 4])).digest('hex'));
  });

  it('refuses a range outside the file', async () => {
    await expect(answerChallenge(new Uint8Array(4), new Uint8Array(1), [{ offset: 3, length: 4 }])).rejects.toThrow();
  });

  it('keeps cover types to those the server signs for', () => {
    expect(normalizeMime('image/png')).toBe('image/png');
    expect(normalizeMime('image/gif')).toBe('image/jpeg');
  });

  it('gives up on what the same bytes would meet again, and not on the rest', () => {
    expect(classify('Invalid data found when processing input')).toEqual({ key: 'Cloud_FailUnreadable', permanent: true });
    expect(classify('Rematrix is needed')).toMatchObject({ key: 'Cloud_FailChannels', permanent: true });
    expect(classify('The upload was interrupted.')).toEqual({ key: 'Cloud_FailUnknown', permanent: false });
  });
});

describe('the upload sequence', () => {
  let calls: string[];
  let sent: { path: string; body: unknown }[];
  let held: Map<string, StoredCopy[]>;
  let answers: Record<string, (body: never) => Response>;
  let puts: Transfers['put'];
  let waits: number[];

  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

  // A copy the account stores of the test audio, on ABBA's record with the given name.
  const stored = (rpmId: string, album = 'Arrival', track = 1): StoredCopy => ({ rpmId, release: releaseOf('ABBA', 'ABBA', album), track, disc: 0 });
  const onArrival = (queue: ImportQueue, rows: readonly ImportRow[], track = 1) =>
    queue.applyTags(rows, { Artist: 'ABBA', AlbumArtist: 'ABBA', Album: 'Arrival', TrackNumber: track });

  const media: ImportMedia = {
    tags: async () => ({ tags: {}, hasArt: false }),
    art: async () => null,
    canonical: async () => ({ bytes: new Uint8Array([1, 2, 3]), sha256: 'a'.repeat(64) }),
    fingerprint: async () => ({ text: 'print', raw: [1], seconds: 1 }),
    clip: async () => new Uint8Array(1),
  };

  // What the service answers for a batch: the same status for every upload in it.
  const confirmed = (status: number) => ({ items }: { items: { rpmId: string }[] }) =>
    json({ items: items.map(({ rpmId }) => ({ rpmId, status })), quota: { usedBytes: 3, quotaBytes: 1000, fileCount: 1 } });
  const batches = () => sent.filter(({ path }) => path === 'cloud/upload/complete/batch').map(({ body }) => (body as { items: Record<string, unknown>[] }).items);

  function importer(queue: ImportQueue, overrides: Partial<ImportMedia> = {}, lanes = 1, newId: () => string = () => 'new-id', mostPrints = Infinity) {
    const fetcher = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      const path = String(url).replace('/api/', '').split('?')[0]!;
      calls.push(`${init?.method ?? 'GET'} ${path}`);
      const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
      if (body) sent.push({ path, body });
      const key = Object.keys(answers).find((name) => path.startsWith(name));
      return key ? answers[key]!(body as never) : json({});
    });
    const api = new Api('/api/', { accessToken: async () => 't' }, fetcher as unknown as typeof fetch, async () => {});
    const line = new UploadLine(api, { put: (...put) => puts(...put) }, { start: lanes, most: lanes, bytes: 1e9 }, async (ms) => void waits.push(ms));
    return new Importer(api, { ...media, ...overrides }, line, { copiesOf: (sha) => held.get(sha) ?? [] }, queue, mostPrints, newId);
  }

  beforeEach(() => {
    calls = [];
    sent = [];
    held = new Map();
    waits = [];
    puts = async (url) => void calls.push(`PUT ${url}`);
    answers = {
      'cloud/quota': () => json({ usedBytes: 0, quotaBytes: 1000, fileCount: 0 }),
      'cloud/upload/init': () => json({ status: 'upload', sidecarUrl: 'sidecar', blobUrl: 'blob', checksumSha256: 'sum' }),
      'cloud/upload/complete/batch': confirmed(200),
    };
  });

  it('runs in the desktop order and marks the row done at complete', async () => {
    const { queue, rows } = queueOf('A/1.flac');
    await importer(queue).run(rows, () => {});
    expect(rows[0]!.state).toBe('done');
    const order = ['POST cloud/upload/init', 'PUT sidecar', 'PUT blob', 'POST cloud/upload/complete/batch'];
    expect(calls.filter((call) => order.includes(call))).toEqual(order);
  });

  it('asks the service for the 128 copy and sends no copy and no loudness itself', async () => {
    const { queue, rows } = queueOf('A/1.flac');
    await importer(queue).run(rows, () => {});
    expect(batches()).toEqual([[expect.objectContaining({ rpmId: 'new-id', wantsRendition: true })]]);
    expect(calls.filter((call) => /rendition|catalog/.test(call))).toEqual([]);
  });

  it('lists a file without a title tag under its file name, and leaves the sidecar as the file is', async () => {
    const { queue, rows } = queueOf('A/02 Ships.flac');
    const run = importer(queue);
    const spy = vi.spyOn(JSON, 'stringify');
    await run.run(rows, () => {});
    const sidecar = spy.mock.calls.map(([value]) => value as Record<string, unknown>).find((value) => value?.Version === 5);
    spy.mockRestore();
    const titles = [...sent.filter(({ path }) => path === 'cloud/upload/init').map(({ body }) => (body as { title: unknown }).title), ...batches().flat().map(({ title }) => title)];
    expect(titles).toEqual(['02 Ships', '02 Ships']);
    expect(sidecar).toMatchObject({ RelativePath: 'Unknown Artist/02 Ships.flac' });
    expect(sidecar).not.toHaveProperty('Title');
  });

  it('sends the date added with the confirmation: now for a normal import', async () => {
    const { queue, rows } = queueOf('A/1.flac');
    const before = Math.floor(Date.now() / 1000);
    await importer(queue).run(rows, () => {});
    expect(batches()[0]![0]!.addedAt).toBeGreaterThanOrEqual(before);
  });

  it('imports one row with a given date and returns the new id', async () => {
    const { queue, rows } = queueOf('A/1.flac');
    expect(await importer(queue).importOne(rows[0]!, 1_262_304_000)).toEqual({ rpmId: 'new-id' });
    expect(batches()[0]![0]!.addedAt).toBe(1_262_304_000);
    expect(rows[0]!.state).toBe('done');
  });

  it('imports one row the account already holds and returns that id', async () => {
    held.set('a'.repeat(64), [stored('known-id')]);
    answers['cloud/verify'] = () => json({ files: [{ rpmId: 'known-id', ok: true }] });
    const { queue, rows } = queueOf('A/1.flac');
    onArrival(queue, rows);
    expect(await importer(queue).importOne(rows[0]!, 1_262_304_000)).toEqual({ rpmId: 'known-id' });
    expect(rows[0]!.state).toBe('known');
  });

  it('says why a row failed for good', async () => {
    const { queue, rows } = queueOf('A/1.flac');
    const broken = { canonical: async () => { throw new Error('Invalid data found when processing input'); } };
    expect(await importer(queue, broken).importOne(rows[0]!, 1)).toEqual({ failed: 'Cloud_FailUnreadable', final: true, noAnswer: false });
    expect(rows[0]!.state).toBe('failed');
  });

  it('says when a failure may pass, and when the service gave no answer at all', async () => {
    answers['cloud/upload/init'] = () => new Response('busy', { status: 503 });
    const busy = queueOf('A/1.flac');
    expect(await importer(busy.queue).importOne(busy.rows[0]!, 1)).toEqual({ failed: 'Cloud_FailUnknown', final: false, noAnswer: false });

    answers['cloud/upload/init'] = () => { throw new TypeError('Failed to fetch'); };
    const offline = queueOf('A/1.flac');
    expect(await importer(offline.queue).importOne(offline.rows[0]!, 1)).toEqual({ failed: 'Cloud_FailUnknown', final: false, noAnswer: true });
  });

  it('counts each row that is through, in every lane', async () => {
    const { queue, rows } = queueOf('A/1.flac', 'A/2.flac', 'A/3.flac');
    const finished = vi.fn();
    await importer(queue, {}, 2).run(rows, finished);
    expect(finished.mock.calls.map(([count]) => count)).toEqual([1, 2, 3]);
  });

  it('counts a row that met a full store as through', async () => {
    answers['cloud/upload/init'] = () => new Response('{}', { status: 507 });
    const { queue, rows } = queueOf('A/1.flac', 'A/2.flac');
    const finished = vi.fn();
    expect(await importer(queue).run(rows, finished)).toBe('full');
    expect(finished.mock.calls.map(([count]) => count)).toEqual([1]);
    expect(rows[1]!.state).toBe('ready');
  });

  it('knows when every row in the list has reached the cloud', () => {
    const { rows } = queueOf('A/1.flac', 'A/2.flac');
    expect(allImported([])).toBe(false);
    rows[0]!.state = 'done';
    expect(allImported(rows)).toBe(false);
    rows[1]!.state = 'known';
    expect(allImported(rows)).toBe(true);
    rows[1]!.state = 'failed';
    expect(allImported(rows)).toBe(false);
  });

  it('sends a disc label under its own key, once per album', async () => {
    answers['cloud/art/'] = () => json({ url: 'art' });
    const { queue, rows } = queueOf('A/1.flac', 'A/2.flac');
    queue.applyTags(rows, { Artist: 'ABBA', Album: 'Arrival' });
    const label = { bytes: new Uint8Array([1]), mime: 'image/png' };
    queue.setDisc(rows, label);
    await importer(queue).run(rows, () => {});
    expect(calls).toContain('POST cloud/art/f245c4a44d16d5ca62f1abdf5da5458d');
    expect(calls.filter((call) => call === 'POST cloud/art/f245c4a44d16d5ca62f1abdf5da5458d')).toHaveLength(1);
  });

  it('sends nothing for a disc when none was picked', async () => {
    const { queue, rows } = queueOf('A/1.flac');
    queue.applyTags(rows, { Artist: 'ABBA', Album: 'Arrival' });
    await importer(queue).run(rows, () => {});
    expect(calls).not.toContain('POST cloud/art/f245c4a44d16d5ca62f1abdf5da5458d');
  });

  it('still sends a disc picked for a track the account already holds', async () => {
    held.set('a'.repeat(64), [stored('known-id')]);
    answers['cloud/verify'] = () => json({ files: [{ rpmId: 'known-id', ok: true }] });
    answers['cloud/art/'] = () => json({ url: 'art' });
    const { queue, rows } = queueOf('A/1.flac');
    onArrival(queue, rows);
    queue.setDisc(rows, { bytes: new Uint8Array([1]), mime: 'image/png' });
    await importer(queue).run(rows, () => {});
    expect(rows[0]!.state).toBe('known');
    expect(calls).toContain('POST cloud/art/f245c4a44d16d5ca62f1abdf5da5458d');
  });

  it('does not fail a track over a disc label that will not upload', async () => {
    answers['cloud/art/'] = () => json({}, 500);
    const { queue, rows } = queueOf('A/1.flac');
    queue.setDisc(rows, { bytes: new Uint8Array([1]), mime: 'image/png' });
    await importer(queue).run(rows, () => {});
    expect(rows[0]!.state).toBe('done');
  });

  it('proves possession instead of uploading when the store has the bytes', async () => {
    answers['cloud/upload/init'] = () =>
      json({ status: 'challenge', sidecarUrl: 'sidecar', challengeId: 'c', nonce: 'AQ==', ranges: [{ offset: 0, length: 2 }] });
    const { queue, rows } = queueOf('A/1.flac');
    await importer(queue).run(rows, () => {});
    expect(calls).toContain('POST cloud/upload/prove');
    expect(calls).not.toContain('PUT blob');
    expect(rows[0]!.state).toBe('done');
  });

  it('does not store audio the account already holds on the same record, after checking the store has it', async () => {
    held.set('a'.repeat(64), [stored('old-id')]);
    answers['cloud/verify'] = () => json({ files: [{ rpmId: 'old-id', ok: true }] });
    const { queue, rows } = queueOf('A/1.flac');
    onArrival(queue, rows);
    await importer(queue).run(rows, () => {});
    expect(rows[0]).toMatchObject({ state: 'known', note: 'Web_ImportAlreadyThere' });
    expect(calls).not.toContain('POST cloud/upload/init');
  });

  it('uploads when the catalogue is out of date and the store no longer has it', async () => {
    held.set('a'.repeat(64), [stored('old-id')]);
    answers['cloud/verify'] = () => json({ files: [{ rpmId: 'old-id', ok: false }] });
    const { queue, rows } = queueOf('A/1.flac');
    onArrival(queue, rows);
    await importer(queue).run(rows, () => {});
    expect(rows[0]!.state).toBe('done');
  });

  // One master on an album and again on a compilation has the same canonical audio. Each is a track of its
  // own, with its own tags; the store keeps the bytes once and asks for proof of possession.
  it('uploads the same audio on another record as a track of its own', async () => {
    held.set('a'.repeat(64), [stored('best-of', 'The Best of ABBA', 19)]);
    const { queue, rows } = queueOf('A/1.flac');
    onArrival(queue, rows);
    await importer(queue).run(rows, () => {});
    expect(calls).not.toContain('POST cloud/verify');
    expect(sent.find((call) => call.path === 'cloud/upload/init')?.body).toMatchObject({ rpmId: 'new-id' });
    expect(rows[0]!.state).toBe('done');
  });

  it('takes the copy on this record when the account holds the audio on two', async () => {
    held.set('a'.repeat(64), [stored('best-of', 'The Best of ABBA', 19), stored('on-arrival')]);
    answers['cloud/verify'] = () => json({ files: [{ rpmId: 'on-arrival', ok: true }] });
    const { queue, rows } = queueOf('A/1.flac');
    onArrival(queue, rows);
    expect(await importer(queue).importOne(rows[0]!, 1)).toEqual({ rpmId: 'on-arrival' });
  });

  it('another track number on a record of the same name is another track', async () => {
    held.set('a'.repeat(64), [stored('old-id', 'Arrival', 7)]);
    const { queue, rows } = queueOf('A/1.flac');
    onArrival(queue, rows, 1);
    await importer(queue).run(rows, () => {});
    expect(calls).not.toContain('POST cloud/verify');
    expect(rows[0]!.state).toBe('done');
  });

  // No album: nothing shows that the file is on the stored copy's record.
  it('uploads an untagged file with the same audio as a track of its own', async () => {
    held.set('a'.repeat(64), [stored('old-id')]);
    const { queue, rows } = queueOf('A/1.flac');
    await importer(queue).run(rows, () => {});
    expect(calls).not.toContain('POST cloud/verify');
    expect(rows[0]!.state).toBe('done');
  });

  it('marks an unreadable file failed at once, without retrying', async () => {
    const canonical = vi.fn(async () => { throw new Error('Invalid data found when processing input'); });
    const { queue, rows } = queueOf('A/1.flac');
    await importer(queue, { canonical }).run(rows, () => {});
    expect(rows[0]).toMatchObject({ state: 'failed', note: 'Cloud_FailUnreadable' });
    expect(canonical).toHaveBeenCalledTimes(1);
  });

  it('tries a dropped upload again', async () => {
    let first = true;
    answers['cloud/upload/init'] = () => {
      if (first) {
        first = false;
        return json({}, 500);
      }
      return json({ status: 'upload', sidecarUrl: 'sidecar', blobUrl: 'blob' });
    };
    const { queue, rows } = queueOf('A/1.flac');
    await importer(queue).run(rows, () => {});
    expect(rows[0]!.state).toBe('done');
  });

  it('stops the run when the quota is full, and leaves the rest ready', async () => {
    answers['cloud/quota'] = () => json({ usedBytes: 999, quotaBytes: 1000, fileCount: 0 });
    const { queue, rows } = queueOf('A/1.flac', 'A/2.flac');
    expect(await importer(queue).run(rows, () => {})).toBe('full');
    expect(rows[0]).toMatchObject({ state: 'failed', note: 'Rpm_Error_StorageFull' });
    expect(rows[1]!.state).toBe('ready');
  });

  it('treats an unlimited account as having room', async () => {
    answers['cloud/quota'] = () => json({ usedBytes: 999, quotaBytes: 1000, fileCount: 0, unlimited: true });
    const { queue, rows } = queueOf('A/1.flac');
    expect(await importer(queue).run(rows, () => {})).toBe('done');
  });

  it('keeps an id already in the file', async () => {
    const { queue, rows } = queueOf('A/1.flac');
    rows[0]!.tags.RpmId = '072008A6-107F-4773-9DE7-EEC47E22C83F';
    const importing = importer(queue);
    await importing.run(rows, () => {});
    expect(batches()[0]![0]!.rpmId).toBe('072008a6-107f-4773-9de7-eec47e22c83f');
  });

  // A fingerprint long enough for the store to file: about a minute and a half of frames.
  const longPrint = { fingerprint: async () => ({ text: 'print', raw: Array.from({ length: 600 }, (_, i) => i - 300), seconds: 200 }) };
  const reportsSent = () =>
    sent.filter((call) => call.path === 'fingerprints').map((call) => (call.body as { items: Record<string, unknown>[] }).items);

  it('reports the fingerprint of an uploaded track with the song it is', async () => {
    const { queue, rows } = queueOf('A/1.flac');
    queue.applyTags(rows, { Title: 'Dancing Queen', Artist: 'ABBA', Album: 'Arrival', Year: 1976 });
    const importing = importer(queue, longPrint);
    await importing.run(rows, () => {});
    await importing.reporting;

    const [items] = reportsSent();
    expect(items).toHaveLength(1);
    expect(items![0]).toMatchObject({ title: 'Dancing Queen', artist: 'ABBA', album: 'Arrival', year: 1976, durationSeconds: 200 });
    expect(items![0]!.rawFingerprint).toHaveLength(600);
    expect(rows[0]!.state).toBe('done');
  });

  it('reports nothing for a track with no title or artist, or a fingerprint too short to file', async () => {
    const untitled = queueOf('A/1.flac');
    untitled.queue.applyTags(untitled.rows, { Artist: 'ABBA' });
    await importer(untitled.queue, longPrint).run(untitled.rows, () => {});
    const short = queueOf('A/2.flac');
    short.queue.applyTags(short.rows, { Title: 'Intro', Artist: 'ABBA' });
    await importer(short.queue).run(short.rows, () => {});

    expect(reportsSent()).toEqual([]);
  });

  it('reports nothing for audio the account already held', async () => {
    held.set('a'.repeat(64), [stored('known-id')]);
    answers['cloud/verify'] = () => json({ files: [{ rpmId: 'known-id', ok: true }] });
    const { queue, rows } = queueOf('A/1.flac');
    queue.applyTags(rows, { Title: 'Dancing Queen', Artist: 'ABBA', AlbumArtist: 'ABBA', Album: 'Arrival', TrackNumber: 1 });
    await importer(queue, longPrint).run(rows, () => {});
    expect(reportsSent()).toEqual([]);
  });

  it('sends the reports eight to a request, and the rest when the run ends', async () => {
    const paths = Array.from({ length: 10 }, (_, i) => `A/${i}.flac`);
    const { queue, rows } = queueOf(...paths);
    rows.forEach((row, i) => queue.applyTags([row], { Title: `Song ${i}`, Artist: 'ABBA' }));
    const importing = importer(queue, longPrint, 2);
    await importing.run(rows, () => {});
    await importing.reporting;
    expect(reportsSent().map((items) => items.length)).toEqual([8, 2]);
  });

  it('sends a part batch a few seconds after an import from another app', async () => {
    vi.useFakeTimers();
    try {
      const { queue, rows } = queueOf('A/1.flac');
      queue.applyTags(rows, { Title: 'Dancing Queen', Artist: 'ABBA' });
      await importer(queue, longPrint).importOne(rows[0]!, 1);
      expect(reportsSent()).toEqual([]);
      await vi.advanceTimersByTimeAsync(5000);
      expect(reportsSent().map((items) => items.length)).toEqual([1]);
    } finally {
      vi.useRealTimers();
    }
  });

  // Tracks whose bytes go up only when the test says so.
  const heldBlobs = () => {
    const blobs: (() => void)[] = [];
    puts = (url) => (url === 'blob' ? new Promise<void>((done) => blobs.push(done)) : Promise.resolve());
    return blobs;
  };

  it('sends as many tracks at once as there are lanes, and confirms the ones that end together in one request', async () => {
    const blobs = heldBlobs();
    const { queue, rows } = queueOf('A/1.flac', 'A/2.flac', 'A/3.flac', 'A/4.flac');
    let id = 0;
    const running = importer(queue, {}, 3, () => `id-${++id}`).run(rows, () => {});
    await vi.waitFor(() => expect(blobs).toHaveLength(3));
    expect(rows.map((row) => row.state)).toEqual(['working', 'working', 'working', 'waiting']);
    blobs.splice(0).forEach((done) => done());
    await vi.waitFor(() => expect(blobs).toHaveLength(1));
    expect(rows[3]!.state).toBe('working');
    blobs.splice(0).forEach((done) => done());
    await running;
    expect(rows.every((row) => row.state === 'done')).toBe(true);
    expect(batches().map((items) => items.length)).toEqual([1, 2, 1]);
  });

  it('starts nothing new when the store is full, and lets the tracks under way end', async () => {
    const blobs = heldBlobs();
    answers['cloud/upload/init'] = ({ title }: { title: string }) =>
      title === '2' ? json({}, 507) : json({ status: 'upload', sidecarUrl: 'sidecar', blobUrl: 'blob' });
    const { queue, rows } = queueOf('A/1.flac', 'A/2.flac', 'A/3.flac');
    const running = importer(queue, {}, 2).run(rows, () => {});
    await vi.waitFor(() => expect(rows.map((row) => row.state)).toEqual(['working', 'failed', 'waiting']));
    blobs.forEach((done) => done());
    expect(await running).toBe('full');
    expect(rows.map((row) => row.state)).toEqual(['done', 'failed', 'ready']);
  });

  it('uses the same id again when the answer to a confirmation was lost', async () => {
    let lost = 4;
    answers['cloud/upload/complete/batch'] = (body) => (lost-- > 0 ? json({}, 502) : confirmed(200)(body));
    const { queue, rows } = queueOf('A/1.flac');
    let id = 0;
    await importer(queue, {}, 1, () => `id-${++id}`).run(rows, () => {});
    expect(rows[0]!.state).toBe('done');
    expect(calls.filter((call) => call === 'POST cloud/upload/init')).toHaveLength(2);
    expect(batches().flat().map((item) => item.rpmId)).toEqual(['id-1', 'id-1', 'id-1', 'id-1', 'id-1']);
  });

  it('waits when the service gives no answer, instead of failing the tracks that are left', async () => {
    let offline = 9;
    answers['cloud/upload/init'] = () => {
      if (offline-- > 0) throw new TypeError('Failed to fetch');
      return json({ status: 'upload', sidecarUrl: 'sidecar', blobUrl: 'blob' });
    };
    const { queue, rows } = queueOf('A/1.flac', 'A/2.flac');
    expect(await importer(queue).run(rows, () => {})).toBe('done');
    expect(rows.map((row) => row.state)).toEqual(['done', 'done']);
    expect(waits.filter((ms) => ms >= 5000)).toEqual([5000, 10_000, 20_000]);
  });

  it('fails a track in the end when no answer ever comes', async () => {
    answers['cloud/upload/init'] = () => { throw new TypeError('Failed to fetch'); };
    const { queue, rows } = queueOf('A/1.flac');
    expect(await importer(queue).run(rows, () => {})).toBe('done');
    expect(rows[0]).toMatchObject({ state: 'failed', note: 'Cloud_FailUnknown' });
  });

  it('does not count a track the account holds already against the room', async () => {
    held.set('a'.repeat(64), [stored('known-id')]);
    answers['cloud/quota'] = () => json({ usedBytes: 1000, quotaBytes: 1000, fileCount: 0 });
    answers['cloud/verify'] = () => json({ files: [{ rpmId: 'known-id', ok: true }] });
    const { queue, rows } = queueOf('A/1.flac');
    onArrival(queue, rows);
    expect(await importer(queue).run(rows, () => {})).toBe('done');
    expect(rows[0]!.state).toBe('known');
  });

  it('never waits for a fingerprint, and leaves out the files above the limit', async () => {
    const prints: (() => void)[] = [];
    const slow = { fingerprint: () => new Promise<never>((_, fail) => prints.push(() => fail(new Error('later')))) };
    const { queue, rows } = queueOf('A/1.flac', 'A/2.flac', 'A/3.flac');
    rows.forEach((row, i) => queue.applyTags([row], { Title: `Song ${i}`, Artist: 'ABBA' }));
    const importing = importer(queue, slow, 1, () => 'new-id', 2);
    expect(await importing.run(rows, () => {})).toBe('done');
    expect(rows.every((row) => row.state === 'done')).toBe(true);
    let ended = false;
    void importing.reporting.then(() => (ended = true));
    let read = 0;
    await vi.waitFor(() => {
      for (; prints.length > 0; read++) prints.shift()!();
      expect(ended).toBe(true);
    });
    expect(read).toBe(2);
  });

  it('does not fail a track over a report the store refuses', async () => {
    answers['fingerprints'] = () => json({}, 429);
    const { queue, rows } = queueOf('A/1.flac');
    queue.applyTags(rows, { Title: 'Dancing Queen', Artist: 'ABBA' });
    expect(await importer(queue, longPrint).run(rows, () => {})).toBe('done');
    expect(rows[0]!.state).toBe('done');
  });
});
