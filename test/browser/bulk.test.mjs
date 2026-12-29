// Many files at once through the real page: its workers, its requests and its lanes, with the service and the
// store answered here.

import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { after, test } from 'node:test';

import { chromium, firefox, webkit } from 'playwright';

import { nativeFfmpeg } from '../parity/corpus.mjs';
import { serve } from './fixture.mjs';

const port = 8139;
const site = `http://localhost:${port}`;
const root = new URL('../..', import.meta.url).pathname;
const work = join(root, '.build/bulk');
const server = spawn('npx', ['vite', '--port', String(port), '--strictPort'], { cwd: root, stdio: 'ignore', detached: true });
await new Promise((done) => setTimeout(done, 2500));
after(() => process.kill(-server.pid));

const COUNT = 24;

// A minute each: the store files no fingerprint of a shorter track. The first ones are large (noise at 96 kHz, 24
// bits, about 30 MB), so that the next file reaches the worker while the hash of one is still being made.
const LARGE = 4;
const sound = (i) => (i < LARGE ? ['-f', 'lavfi', '-i', `anoisesrc=d=60:r=96000:seed=${i},aformat=channel_layouts=stereo`, '-sample_fmt', 's32'] : ['-f', 'lavfi', '-i', `sine=f=${200 + i * 20}:d=60:r=44100,aformat=channel_layouts=stereo`]);
function makeFiles() {
  rmSync(work, { recursive: true, force: true });
  mkdirSync(work, { recursive: true });
  return Array.from({ length: COUNT }, (_, i) => {
    const file = join(work, `${String(i + 1).padStart(2, '0')}.flac`);
    execFileSync(nativeFfmpeg, ['-hide_banner', '-loglevel', 'error', '-y', ...sound(i), '-c:a', 'flac',
      '-metadata', `title=Tone ${i + 1}`, '-metadata', 'artist=rpm test', '-metadata', `album=Record ${1 + Math.floor(i / 8)}`, '-metadata', `track=${1 + (i % 8)}`, file]);
    return file;
  });
}

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

function nativeHash(file) {
  const out = join(work, 'canon.flac');
  const result = spawnSync(nativeFfmpeg, ['-loglevel', 'error', '-y', '-i', file, '-map', '0:a', '-c', 'copy', '-map_metadata', '-1', '-map_chapters', '-1', '-bitexact', out]);
  assert.equal(result.status, 0);
  return sha256(readFileSync(out));
}

const files = makeFiles();

// WebKit starts the next message of a worker while the hash of a file is still being made. The others do not.
for (const engine of [chromium, webkit, firefox]) test(`sends many files at once, encodes nothing, and copies each file right the first time (${engine.name()})`, async () => {
  const browser = await engine.launch();
  after(() => browser.close());
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  // What the import workers could not do. The importer tries a file again, so only this shows a copy that failed.
  await page.addInitScript(() => {
    const Made = window.Worker;
    window.failures = [];
    window.Worker = function (...args) {
      const worker = new Made(...args);
      worker.addEventListener('message', ({ data }) => {
        if (data?.error !== undefined) window.failures.push(String(data.error));
      });
      return worker;
    };
  });
  const problems = [];
  page.on('pageerror', (error) => problems.push(String(error)));
  await serve(page, site);

  const json = (route, body) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  const wait = (ms) => new Promise((done) => setTimeout(done, ms));
  const inits = [];
  const blobs = new Map();
  const batches = [];
  const reports = [];
  const encoded = [];
  let puts = 0;
  let mostPuts = 0;
  let confirming = 0;
  let mostConfirming = 0;

  await page.route(`${site}/store/**`, async (route) => {
    mostPuts = Math.max(mostPuts, ++puts);
    const [, kind, id] = new URL(route.request().url()).pathname.split('/').slice(1);
    // Playwright gives no body for a large request in Firefox.
    const body = route.request().postDataBuffer();
    if (kind === 'blob' && body) blobs.set(id, sha256(body));
    await wait(120);
    puts--;
    await route.fulfill({ status: 200, body: '' });
  });
  await page.route(`${site}/api/cloud/quota`, (route) => json(route, { usedBytes: 0, quotaBytes: 1e12, fileCount: 0 }));
  await page.route(`${site}/api/cloud/upload/init`, (route) => {
    const init = route.request().postDataJSON();
    inits.push(init);
    return json(route, { status: 'upload', sidecarUrl: `${site}/store/sidecar/${init.rpmId}`, blobUrl: `${site}/store/blob/${init.rpmId}` });
  });
  await page.route(`${site}/api/cloud/upload/complete/batch`, async (route) => {
    const { items } = route.request().postDataJSON();
    batches.push(items);
    mostConfirming = Math.max(mostConfirming, ++confirming);
    await wait(400);
    confirming--;
    await json(route, { items: items.map(({ rpmId }) => ({ rpmId, status: 200 })), quota: { usedBytes: 1, quotaBytes: 1e12, fileCount: 1 } });
  });
  await page.route(`${site}/api/fingerprints`, (route) => {
    reports.push(...route.request().postDataJSON().items);
    return json(route, {});
  });
  page.on('request', (request) => {
    if (request.method() !== 'GET' && /cloud\/(rendition|catalog)/.test(request.url())) encoded.push(request.url());
  });

  await page.goto(site);
  await page.waitForSelector('.rail');
  await page.click('.rail button:has-text("Import")');
  await page.setInputFiles('.bench input[type=file][multiple]', files);
  await page.waitForSelector(`.bench .pane-head:has-text("${COUNT} tracks ticked for import")`, { timeout: 20_000 });
  await page.waitForFunction(() => !document.querySelector('.bench footer button.primary')?.disabled, null, { timeout: 20_000 });
  await page.waitForTimeout(500);
  await page.click('.bench footer button.primary');
  await page.waitForSelector('[role=dialog]:has-text("All tracks are imported")', { timeout: 90_000 });

  assert.deepEqual(await page.evaluate(() => window.failures), []);
  assert.equal(inits.length, COUNT);
  assert.deepEqual(new Set(inits.map((init) => init.title)).size, COUNT);
  if (engine !== firefox) assert.equal(blobs.size, COUNT);
  for (const init of inits) if (blobs.has(init.rpmId)) assert.equal(blobs.get(init.rpmId), init.sha256);
  const first = inits.find((init) => init.title === 'Tone 1');
  assert.equal(first.sha256, nativeHash(files[0]));

  assert.ok(mostPuts >= 3 && mostPuts <= 4, `${mostPuts} puts at once`);
  assert.equal(mostConfirming, 1);
  assert.deepEqual(batches.flat().map((item) => item.rpmId).sort(), inits.map((init) => init.rpmId).sort());
  assert.ok(batches.length < COUNT, 'every track was confirmed on its own');
  assert.ok(batches.flat().every((item) => item.wantsRendition === true));
  assert.deepEqual(encoded, []);

  // The fingerprints come after the uploads, for every track.
  for (let i = 0; i < 120 && reports.length < COUNT; i++) await wait(500);
  assert.equal(new Set(reports.map((report) => report.title)).size, COUNT);
  assert.deepEqual(problems, []);
});
