// The setup over an empty library, the keys that always show their view, and the one volume for the player and
// the radio.

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { after, test } from 'node:test';

import { chromium } from 'playwright';

import { serve } from './fixture.mjs';

const port = 8135;
const site = `http://localhost:${port}`;
const root = new URL('../..', import.meta.url).pathname;
const server = spawn('npx', ['vite', '--port', String(port), '--strictPort'], { cwd: root, stdio: 'ignore', detached: true });
await new Promise((done) => setTimeout(done, 2500));
after(() => process.kill(-server.pid));

const browser = await chromium.launch();
after(() => browser.close());

async function open({ files, viewport = { width: 1440, height: 900 } } = {}) {
  const context = await browser.newContext({ viewport });
  // Every audio element the page makes, so a test can read the level each one plays at.
  await context.addInitScript(() => {
    const Made = window.Audio;
    window.made = [];
    window.Audio = function (...args) {
      const element = new Made(...args);
      window.made.push(element);
      return element;
    };
  });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  const problems = [];
  page.on('pageerror', (error) => problems.push(String(error)));
  await serve(page, site, files);
  await page.goto(site);
  return { page, problems, close: () => context.close() };
}

const next = (page) => page.click('.setup footer .keys button:last-child');

test('the setup keys stand clear of the bottom edge, and Next is a solid accent apart from Skip', async () => {
  for (const [viewport, gap] of [[{ width: 1280, height: 800 }, 40], [{ width: 390, height: 844 }, 24]]) {
    const { page, close } = await open({ files: [], viewport });
    await page.waitForSelector('.setup .hello');
    await page.click('.setup .hello button:has-text("Continue")');
    await page.waitForSelector('.setup h1:has-text("Country and language")');
    const go = await page.$eval('.setup footer .keys button:last-child', (key) => ({
      under: innerHeight - key.getBoundingClientRect().bottom,
      face: getComputedStyle(key).backgroundColor,
    }));
    assert.equal(go.under, gap, `the key ends ${gap}px over the bottom edge at ${viewport.width}px`);
    assert.equal(go.face, 'rgb(4, 200, 255)');

    await next(page);
    await page.waitForSelector('.setup h1:has-text("Import your music")');
    const skip = await page.$eval('.setup footer .keys button:first-child', (key) => getComputedStyle(key).backgroundColor);
    assert.notEqual(skip, 'rgb(4, 200, 255)');
    await close();
  }
});

test('on a narrow phone, in German, Skip and Import both stay on the screen, Import on top', async () => {
  const { page, close } = await open({ files: [], viewport: { width: 320, height: 640 } });
  await page.evaluate(() => localStorage.setItem('rpm-language', 'de'));
  await page.reload();
  await page.waitForSelector('.setup .hello');
  await page.click('.setup .hello button.go');
  await page.waitForSelector('#setup-country');
  await next(page);
  await page.click('.setup .tile >> nth=-1');
  await page.waitForSelector('.setup .chosen', { timeout: 20000 });
  // The step before fades out with its own keys, so wait until only this step's are left.
  await page.waitForFunction(() => document.querySelectorAll('.setup footer .keys button').length === 2);

  const keys = await page.$$eval('.setup footer .keys button', (buttons) =>
    buttons.map((button) => {
      const box = button.getBoundingClientRect();
      return { text: button.textContent.trim(), left: box.left, right: box.right, top: box.top, bottom: box.bottom };
    }),
  );
  assert.equal(keys.length, 2);
  for (const key of keys) {
    assert.ok(key.left >= 16 && key.right <= 320 - 16, `${key.text} runs from ${key.left} to ${key.right}`);
    assert.ok(key.bottom <= 640, `${key.text} ends at ${key.bottom}`);
  }
  const [skip, importKey] = keys;
  assert.ok(importKey.bottom <= skip.top, 'Import is over Skip');
  await close();
});

test('an empty library opens on the setup, which ends at the Import pane with what was chosen', async () => {
  const { page, problems, close } = await open({ files: [] });
  await page.waitForSelector('.setup .hello');
  await page.click('.setup .hello button:has-text("Continue")');
  await page.waitForSelector('.setup h1:has-text("Country and language")');
  assert.equal(await page.textContent('.setup .kicker'), 'Step 1 of 6');
  await page.selectOption('#setup-country', 'NL');
  await next(page);
  assert.equal(await page.evaluate(() => localStorage.getItem('rpm.radioCountry')), 'NL');

  await page.waitForSelector('.setup h1:has-text("Import your music")');
  await page.click('.setup .tile:has-text("Try our tracks")');
  await page.waitForSelector('.setup .chosen:has-text("Three tracks from rpm")', { timeout: 20000 });
  await page.waitForSelector('.setup .chosen:has-text("3 tracks ticked for import")', { timeout: 20000 });

  // Change takes back what the choice put in the queue.
  await page.click('.setup .chosen button:has-text("Change")');
  await page.click('.setup .tile:has-text("Try our tracks")');
  await page.waitForSelector('.setup .chosen:has-text("3 tracks ticked for import")', { timeout: 20000 });
  await page.click('.setup footer button:has-text("Skip for now")');

  await page.waitForSelector('.setup h1:has-text("Make rpm your own")');
  await page.click('.setup .picture:has-text("Night")');
  assert.equal(await page.evaluate(() => localStorage.getItem('rpm-backdrop')), 'night');
  await next(page);

  await page.waitForSelector('.setup h1:has-text("How do you want to browse")');
  await page.click('.setup .layout:has-text("Data table")');
  assert.equal(await page.evaluate(() => localStorage.getItem('rpm-library-view')), 'table');
  await next(page);

  // The phone apps, last before the end: a link and a code for each store. An image that did not load has no width.
  await page.waitForSelector('.setup h1:has-text("Get rpm on your phone")');
  // The step before is still fading out for a moment, so the kicker is read from the step that has the heading.
  assert.equal(await page.textContent('.setup .step:has(h1:has-text("Get rpm on your phone")) .kicker'), 'Step 5 of 6');
  // On a computer one code shows at a time: the App Store's, then Google Play's when Android is picked. The two
  // store buttons for a phone screen are hidden.
  const loaded = () => page.waitForFunction(() => {
    const code = document.querySelector('.setup .scan .code');
    return code.complete && code.naturalWidth > 0;
  });
  assert.equal(await page.getAttribute('.setup .scan a.badge', 'href'), 'https://apps.apple.com/app/id6793251865');
  await loaded();
  const appStoreCode = await page.getAttribute('.setup .scan .code', 'src');
  await page.click('.setup .scan .phones button:has-text("Android")');
  assert.equal(await page.getAttribute('.setup .scan .phones button:has-text("Android")', 'aria-pressed'), 'true');
  assert.equal(await page.getAttribute('.setup .scan a.badge', 'href'), 'https://play.google.com/store/apps/details?id=com.rpm.player');
  assert.notEqual(await page.getAttribute('.setup .scan .code', 'src'), appStoreCode);
  await loaded();
  assert.equal(await page.$$eval('.setup .scan .code', (codes) => codes.length), 1);
  assert.equal(await page.isVisible('.setup .stores'), false);
  await next(page);

  await page.waitForSelector('.setup h1:has-text("all set")');
  await page.click('.setup footer button:has-text("Open my collection")');
  await page.waitForSelector('.setup', { state: 'detached' });
  await page.waitForSelector('.pane.left .pane-head:has-text("3 tracks ticked for import")');
  // The two Ogg files give their length only at their end, and it is read there: 4:07, 3:04 and 5:36.
  await page.waitForSelector('.pane.left :text("12:46")');

  // Once per account in this browser.
  await page.reload();
  await page.waitForSelector('.rail');
  await page.waitForTimeout(800);
  assert.equal(await page.$('.setup'), null);
  assert.deepEqual(problems, []);
  await close();
});

test('the phone step asks to keep the page open while the import from the setup uploads', async () => {
  const { page, problems, close } = await open({ files: [] });
  // The upload calls, answered on the page's own address. complete waits until the test lets it go.
  let letGo = () => {};
  const held = new Promise((done) => (letGo = done));
  const json = (route, body) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  await page.route(`${site}/store/**`, (route) => route.fulfill({ status: 200, body: '' }));
  await page.route(`${site}/api/cloud/quota`, (route) => json(route, { usedBytes: 0, quotaBytes: 1e12, fileCount: 0 }));
  await page.route(`${site}/api/cloud/upload/init`, (route) => json(route, { status: 'upload', sidecarUrl: `${site}/store/sidecar`, blobUrl: `${site}/store/blob` }));
  await page.route(`${site}/api/cloud/upload/complete`, async (route) => {
    await held;
    await json(route, { usedBytes: 1, quotaBytes: 1e12, fileCount: 1 });
  });
  await page.route(`${site}/api/cloud/rendition/*/upload*`, (route) => json(route, { url: `${site}/store/rendition` }));

  await page.click('.setup .hello button:has-text("Continue")');
  await page.waitForSelector('.setup h1:has-text("Country and language")');
  await next(page);
  await page.waitForSelector('.setup h1:has-text("Import your music")');
  await page.click('.setup .tile:has-text("Try our tracks")');
  await page.waitForSelector('.setup .chosen:has-text("3 tracks ticked for import")', { timeout: 20000 });
  // Only a read file is ready to import, and the length is known when the last file has been read.
  await page.waitForFunction(() => !document.querySelector('.setup footer button.primary')?.disabled, null, { timeout: 20000 });
  await page.click('.setup footer button.primary');
  await page.waitForSelector('.setup h1:has-text("Make rpm your own")');
  await next(page);
  await page.waitForSelector('.setup h1:has-text("How do you want to browse")');
  await next(page);

  const keepOpen = '.setup .step:has(h1:has-text("Get rpm on your phone")) :text("Keep this page open until the import has finished.")';
  await page.waitForSelector(keepOpen);
  letGo();
  await page.waitForSelector(keepOpen, { state: 'detached', timeout: 90000 });
  assert.deepEqual(problems, []);
  await close();
});

test('a new language reloads the page, and the setup goes on at the same step in it', async () => {
  const { page, close } = await open({ files: [] });
  await page.click('.setup .hello button:has-text("Continue")');
  await page.waitForSelector('#setup-language');
  await Promise.all([page.waitForEvent('load'), page.selectOption('#setup-language', 'fr')]);
  await page.waitForSelector('.setup .kicker');
  assert.equal(await page.$('.setup .hello'), null);
  assert.match(await page.textContent('.setup h1'), /langue/i);
  await close();
});

test('a library with music in it opens without the setup', async () => {
  const { page, close } = await open();
  await page.waitForSelector('.rail');
  await page.waitForTimeout(800);
  assert.equal(await page.$('.setup'), null);
  await close();
});

test('the library keys always show their view: over Import, and over a page open in the view', async () => {
  const { page, close } = await open();
  await page.waitForSelector('.rail');

  await page.click('.rail.right button:has-text("Artists")');
  await page.click('[data-artist] >> nth=0');
  await page.waitForSelector('.pane.right .back-key');
  await page.click('.rail.right button:has-text("Artists")');
  await page.waitForSelector('.pane.right h2:has-text("artists")');

  await page.click('.rail button:has-text("Import")');
  await page.waitForSelector('.pane.right', { state: 'detached' });
  await page.click('.deck button.home');
  await page.waitForSelector('.pane.right');
  assert.equal(await page.getAttribute('.deck button.home', 'aria-pressed'), 'true');
  await close();
});

test('a medium window keeps the library beside Track info and the radio, and Import takes the row', async () => {
  const { page, close } = await open({ viewport: { width: 900, height: 860 } });
  await page.waitForSelector('.rail');
  await page.click('.rail button:has-text("Track info")');
  await page.waitForSelector('.panes.leftOpen .pane.right');
  await page.click('.rail button:has-text("Internet Radio")');
  await page.waitForTimeout(500);
  assert.ok(await page.$('.pane.right'));

  await page.click('.rail button:has-text("Import")');
  await page.waitForSelector('.pane.right', { state: 'detached' });
  await close();
});

test('an import shows its progress where the list was, and asks once whether to close the pane', async () => {
  const { page, problems, close } = await open();
  // The upload calls, answered on the page's own address. complete waits until the test lets it go, so the
  // progress can be read while the run is on.
  let letGo = () => {};
  const held = new Promise((done) => (letGo = done));
  const json = (route, body) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  await page.route(`${site}/store/**`, (route) => route.fulfill({ status: 200, body: '' }));
  await page.route(`${site}/api/cloud/quota`, (route) => json(route, { usedBytes: 0, quotaBytes: 1e12, fileCount: 0 }));
  await page.route(`${site}/api/cloud/upload/init`, (route) => json(route, { status: 'upload', sidecarUrl: `${site}/store/sidecar`, blobUrl: `${site}/store/blob` }));
  await page.route(`${site}/api/cloud/upload/complete`, async (route) => {
    await held;
    await json(route, { usedBytes: 1, quotaBytes: 1e12, fileCount: 1 });
  });
  await page.route(`${site}/api/cloud/rendition/*/upload*`, (route) => json(route, { url: `${site}/store/rendition` }));

  await page.waitForSelector('.rail');
  await page.click('.rail button:has-text("Import")');
  // The library is not empty, so the starter tracks are not offered. The same three files are picked instead.
  await page.setInputFiles('.bench input[type=file][multiple]', ['starter-connect.mp3', 'starter-gymnopedie.ogg', 'starter-moonlight.ogg'].map((name) => `${root}public/starter/${name}`));
  await page.waitForSelector('.bench .pane-head:has-text("3 tracks ticked for import")', { timeout: 20000 });
  // The length is known when the last file has been read, and only a read file is ready to import.
  await page.waitForSelector('.bench :text("12:46")', { timeout: 20000 });
  await page.click('.bench footer button:has-text("Import")');

  await page.waitForSelector('.bench .filing :text("Uploading selected files to your collection")');
  assert.equal(await page.textContent('.bench .filing .count'), '0 / 3 files');
  assert.equal(await page.$eval('.bench .work .toolbar', (bar) => getComputedStyle(bar).visibility), 'hidden');

  letGo();
  await page.waitForSelector('[role=dialog]:has-text("All tracks are imported. Do you want to close the import pane?")', { timeout: 90000 });
  assert.equal(await page.$('.bench .filing'), null);
  await page.click('[role=dialog] button:has-text("Close")');
  await page.waitForSelector('.pane.right');
  assert.equal(await page.$('[role=dialog]'), null);

  // Asked once: the list still says every track is in, but the answer was given.
  await page.click('.rail button:has-text("Import")');
  await page.waitForSelector('.bench .pane-head');
  await page.waitForTimeout(500);
  assert.equal(await page.$('[role=dialog]'), null);
  assert.deepEqual(problems, []);
  await close();
});

test('the speaker mark mutes and puts the level back, and the radio plays at the same level', async () => {
  const { page, close } = await open();
  await page.waitForSelector('.deck .volume');
  await page.$eval('.deck .volume', (slider) => {
    slider.value = '0.4';
    slider.dispatchEvent(new Event('input', { bubbles: true }));
  });
  // The player and the radio each have an element, and both follow the one slider.
  const levels = () => page.evaluate(() => window.made.map((element) => Math.round(element.volume * 100)));
  assert.ok((await levels()).length >= 2);
  assert.ok((await levels()).every((level) => level === 40));

  await page.click('.deck button.mark');
  assert.equal(await page.getAttribute('.deck button.mark', 'aria-label'), 'Unmute');
  assert.ok((await levels()).every((level) => level === 0));
  assert.equal(await page.textContent('.deck .readout'), '0%');

  await page.click('.deck button.mark');
  assert.equal(await page.getAttribute('.deck button.mark', 'aria-label'), 'Mute');
  assert.ok((await levels()).every((level) => level === 40));
  await close();
});
