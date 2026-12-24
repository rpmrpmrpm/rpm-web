// The desktop's backdrops behind the app, chosen in Settings, and the profile with its picture.

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { after, test } from 'node:test';

import { chromium } from 'playwright';

import { FILES, serve } from './fixture.mjs';

const port = 8134;
const site = `http://localhost:${port}`;
const root = new URL('../..', import.meta.url).pathname;
const server = spawn('npx', ['vite', '--port', String(port), '--strictPort'], { cwd: root, stdio: 'ignore', detached: true });
await new Promise((done) => setTimeout(done, 2500));
after(() => process.kill(-server.pid));

const browser = await chromium.launch();
after(() => browser.close());

async function open({ address = '/', viewport = { width: 1440, height: 900 }, files } = {}) {
  const context = await browser.newContext({ viewport });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  const problems = [];
  page.on('pageerror', (error) => problems.push(String(error)));
  await page.addInitScript(() => localStorage.setItem('rpm-setup-done:screens', '1'));
  await serve(page, site, files);
  await page.goto(site + address);
  await page.waitForSelector('.rail, .tabs');
  return { page, problems, close: () => context.close() };
}

// Whether the card stands in the visible part of the box that scrolls it, and of the window.
const planCardShown = (page) =>
  page.waitForFunction(() => {
    const card = [...document.querySelectorAll('section.card')].find((section) => section.querySelector('h4')?.textContent.includes('Supporter status'));
    if (!card) return false;
    const top = card.getBoundingClientRect().top;
    let box = card.parentElement;
    while (box && !(box.scrollHeight > box.clientHeight && /auto|scroll/.test(getComputedStyle(box).overflowY))) box = box.parentElement;
    const bounds = box ? box.getBoundingClientRect() : { top: 0, bottom: innerHeight };
    return top >= bounds.top - 1 && top < Math.min(bounds.bottom, innerHeight) - 40;
  });

const picture = (page) => page.$eval('.room .picture', (layer) => getComputedStyle(layer).backgroundImage);

async function settings(page, tab) {
  await page.click('.deck button[aria-label="Menu"]');
  await page.click('text=Settings');
  await page.click(`[role=tab]:has-text("${tab}")`);
}

test('the app stands on the desktop backdrop, and Settings changes it for this browser', async () => {
  const { page, problems, close } = await open();
  assert.match(await picture(page), /rpamp/);

  await settings(page, 'Display');
  await page.click('.tile:has-text("Night")');
  await page.waitForFunction(() => getComputedStyle(document.querySelector('.room .picture')).backgroundImage.includes('night'));
  assert.equal(await page.evaluate(() => localStorage.getItem('rpm-backdrop')), 'night');
  assert.equal(await page.getAttribute('.tile:has-text("Night")', 'aria-pressed'), 'true');

  await page.reload();
  await page.waitForSelector('.rail');
  assert.match(await picture(page), /night/);
  assert.deepEqual(problems, []);
  await close();
});

test('the profile shows the account picture and the display name', async () => {
  const { page, problems, close } = await open();
  await settings(page, 'Profile');
  await page.waitForSelector('.avatar img');
  assert.equal(await page.inputValue('.named input'), 'A Listener');
  assert.deepEqual(problems, []);
  await close();
});

test('a supporter streams the original until they choose a lower rate, and the next track is asked at it', async () => {
  const { page, problems, close } = await open();
  const asked = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (url.pathname.startsWith('/api/cloud/stream/')) asked.push(url.searchParams.get('rate'));
  });

  await settings(page, 'Sound');
  assert.equal(await page.$eval('select.quality', (box) => box.selectedOptions[0].textContent), 'Original');
  assert.equal(await page.$$eval('select.quality option', (options) => options.length), 6);
  assert.equal(await page.$eval('select.quality', (box) => box.disabled), false);

  await page.selectOption('select.quality', '320');
  assert.equal(await page.evaluate(() => localStorage.getItem('rpm-stream-kilobits')), '320');
  await page.click('[role=dialog] button:has-text("Close")');
  await page.click('.rail.right button:has-text("Albums")');
  await page.waitForSelector('.pane.right h2:has-text("collection")');
  await page.waitForTimeout(400);
  await page.click('.card >> nth=0');
  await page.click('.drawer .mini-key >> nth=0');
  await page.waitForFunction(() => document.querySelector('.band')?.classList.contains('open'));
  assert.equal(asked[0], '320');
  assert.deepEqual(problems, []);
  await close();
});

// The linked storage routes of the cloud. Routes added after serve are asked first.
async function linkedRoutes(page, list) {
  const answer = (route, status, body) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
  const contents = {
    '': [
      { id: 'id:1', path: '/Music', name: 'Music' },
      { id: 'id:3', path: '/Archive', name: 'Archive' },
    ],
    'id:3': [
      { id: 'id:4', path: '/Archive/Live', name: 'Live' },
      { id: 'id:5', path: '/Archive/Talk', name: 'Talk' },
    ],
  };
  await page.route(`${site}/api/cloud/linked**`, (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname.replace('/api/', '');
    if (path === 'cloud/linked') return list(route);
    if (path === 'cloud/linked/dropbox/folders/contents') return answer(route, 200, { folders: contents[url.searchParams.get('parent') ?? ''] ?? [], files: [] });
    if (path === 'cloud/linked/dropbox/folders/tally') return answer(route, 200, { tracks: 12, bytes: 400000000, complete: true });
    return answer(route, 404, {});
  });
}

test('the website opens the app at /?supporter, and Settings opens at the plan card', async () => {
  const { page, problems, close } = await open({ address: '/?supporter' });
  await page.waitForSelector('[role=dialog][aria-label="Settings"]');
  await planCardShown(page);
  assert.equal(new URL(page.url()).search, '');

  // The ask is used once: the page loaded again opens on the library.
  await page.reload();
  await page.waitForSelector('.rail');
  await page.waitForTimeout(500);
  assert.equal(await page.$('[role=dialog][aria-label="Settings"]'), null);
  assert.deepEqual(problems, []);
  await close();
});

test('on a phone, an empty library lands on Import and a small collection on Albums', async () => {
  const phone = { width: 390, height: 844 };
  const tabOn = async (page) => (await page.textContent('.tabs button.on')).trim();
  for (const [files, landing] of [
    [[], 'Import'],
    [FILES.slice(0, 10), 'Albums'],
  ]) {
    const { page, problems, close } = await open({ viewport: phone, files });
    await page.waitForFunction((name) => document.querySelector('.tabs button.on')?.textContent.trim().endsWith(name), landing);
    await page.waitForTimeout(500);
    assert.match(await tabOn(page), new RegExp(`${landing}$`));
    assert.deepEqual(problems, []);
    await close();
  }
});

test('on a phone with an empty library, /?supporter opens the Account tab at the plan card', async () => {
  const { page, problems, close } = await open({ address: '/?supporter', viewport: { width: 390, height: 844 }, files: [] });
  await planCardShown(page);
  // The first run on an empty library does not move the tab away from the plan card.
  await page.waitForTimeout(500);
  assert.match((await page.textContent('.tabs button.on')).trim(), /Account$/);
  assert.deepEqual(problems, []);
  await close();
});

test('the cloud page lists linked storage, and the folders open over Settings', async () => {
  const { page, problems, close } = await open();
  const dropbox = { provider: 'dropbox', state: 'linked', accountName: 'Ann', folders: [{ id: 'id:1', path: '/Music' }], excluded: [], trackCount: 12, scanning: false };
  await linkedRoutes(page, (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ sources: [dropbox], access: 'allowed' }) }));

  await settings(page, 'Cloud');
  await page.waitForSelector('text=Linked as Ann');
  const rows = await page.$$eval('.accounts li', (items) => items.map((item) => item.textContent.replace(/\s+/g, ' ').trim()));
  assert.equal(rows.length, 3);
  assert.match(rows[0], /Dropbox.*Linked as Ann.*12 tracks.*Folders.*Unlink/);
  assert.match(rows[1], /OneDrive.*Not linked.*Link/);
  assert.match(rows[2], /Google Drive.*Coming later/);

  await page.click('.accounts li >> nth=0 >> button:has-text("Folders")');
  // The left pane: the folders of the drive as a tree, whose rows have an opener, then the selected folders.
  const picker = '[role=dialog][aria-label="Dropbox"]';
  const folderRows = `${picker} .panes > .pane:first-child .row`;
  const treeRow = (name) => `${folderRows}:has(.opener):has(input[aria-label="${name}"])`;
  await page.waitForSelector(treeRow('Archive'));
  const ticks = () => page.$$eval(folderRows, (all) => all.map((row) => `${row.querySelector('.name .label').textContent.trim()}:${row.querySelector('input').indeterminate ? 'part' : row.querySelector('input').checked}`));
  assert.deepEqual(await ticks(), ['Music:true', 'Archive:false', 'Music:true']);

  // A folder that is deselected leaves the selected folders, and with none selected a line says what to do.
  await page.click(`${treeRow('Music')} label.tick`);
  assert.deepEqual(await ticks(), ['Music:false', 'Archive:false']);
  await page.waitForSelector(`${picker} .selected >> text=Select the folders you want to import above.`);
  // With the saved folder deselected, Save stays on: nothing selected is how all of an account's tracks are removed.
  assert.equal(await page.isEnabled(`${picker} button:has-text("Save")`), true);
  await page.click(`${treeRow('Archive')} label.tick`);

  // A folder opens one level, with its folders under it.
  await page.click(`${treeRow('Archive')} button.opener[aria-expanded=false]`);
  await page.waitForSelector(treeRow('Live'));
  assert.deepEqual(await ticks(), ['Music:false', 'Archive:true', 'Live:true', 'Talk:true', 'Archive:true']);

  // A folder inside a selected one can be left out, which makes the selected one partly selected.
  await page.waitForSelector(`${treeRow('Talk')} input:enabled`);
  await page.click(`${treeRow('Talk')} label.tick`);
  assert.deepEqual(await ticks(), ['Music:false', 'Archive:part', 'Live:true', 'Talk:false', 'Archive:part']);
  assert.equal(await page.$eval(`${treeRow('Archive')} button.opener`, (key) => key.getAttribute('aria-expanded')), 'true');

  // Escape closes the picker and leaves Settings open.
  await page.keyboard.press('Escape');
  await page.waitForSelector(picker, { state: 'detached' });
  assert.ok(await page.$('[role=dialog][aria-label="Settings"]'));
  assert.deepEqual(problems, []);
  await close();
});

// A new link has no folders. The card says that nothing is added, and the picker's Save waits for a ticked folder,
// because saving nothing would add no music. Checked at desktop size and at phone size.
for (const [size, viewport] of [
  ['desktop', { width: 1440, height: 900 }],
  ['phone', { width: 390, height: 844 }],
]) {
  test(`a linked account with no folders says so, and Save waits for a folder (${size})`, async () => {
    const { page, problems, close } = await open({ viewport });
    const dropbox = { provider: 'dropbox', state: 'linked', accountName: 'Ann', folders: [], excluded: [], trackCount: 0, scanning: false };
    let saved = null;
    await linkedRoutes(page, (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ sources: [dropbox], access: 'allowed' }) }));
    await page.route(`${site}/api/cloud/linked/dropbox/folders`, (route) => {
      if (route.request().method() !== 'PUT') return route.fallback();
      saved = route.request().postDataJSON();
      return route.fulfill({ status: 202, body: '' });
    });

    if (size === 'phone') {
      await page.click('.tabs button:has-text("Account")');
      await page.click('[role=tab]:has-text("Cloud")');
    } else {
      await settings(page, 'Cloud');
    }
    await page.waitForSelector('text=Linked as Ann');
    const row = await page.$eval('.accounts li', (item) => item.textContent.replace(/\s+/g, ' ').trim());
    assert.match(row, /Dropbox.*Linked as Ann.*0 tracks.*No folders selected, so rpm adds no music from Dropbox\..*Folders.*Unlink/);
    assert.equal(await page.$eval('.accounts li .mark', (mark) => mark.classList.contains('warning')), true);

    await page.click('.accounts li >> nth=0 >> button:has-text("Folders")');
    const picker = '[role=dialog][aria-label="Dropbox"]';
    const save = `${picker} button:has-text("Save")`;
    const music = `${picker} .tree .row:has(input[aria-label="Music"])`;
    await page.waitForSelector(music);
    await page.waitForSelector(`${picker} >> text=No folder selected, so rpm adds no music from here.`);
    assert.equal(await page.isDisabled(save), true);

    // Save and Cancel stay on screen, also on a phone.
    const box = await page.$eval(save, (button) => button.getBoundingClientRect().toJSON());
    assert.ok(box.bottom <= viewport.height && box.right <= viewport.width && box.width > 0, JSON.stringify(box));

    // A ticked folder turns Save on, and with it unticked again Save is off.
    await page.click(`${music} label.tick`);
    await page.waitForSelector(`${save}:enabled`);
    await page.click(`${music} label.tick`);
    await page.waitForSelector(`${save}:disabled`);

    // Ticked again and saved, the folder is sent and the picker closes.
    await page.click(`${music} label.tick`);
    await page.click(`${save}:enabled`);
    await page.waitForSelector(picker, { state: 'detached' });
    assert.deepEqual(saved?.folders, [{ id: 'id:1', path: '/Music' }]);
    assert.deepEqual(problems, []);
    await close();
  });
}

test('the folder picker selects no folder past the limit of the cloud', async () => {
  const { page, problems, close } = await open();
  const folders = Array.from({ length: 50 }, (_, i) => ({ id: `id:f${i}`, path: `/F${i}` }));
  const dropbox = { provider: 'dropbox', state: 'linked', accountName: 'Ann', folders, trackCount: 12, scanning: false };
  await linkedRoutes(page, (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ sources: [dropbox], access: 'allowed' }) }));

  await settings(page, 'Cloud');
  await page.click('.accounts li >> nth=0 >> button:has-text("Folders")');
  const picker = '[role=dialog][aria-label="Dropbox"]';
  const music = `${picker} .tree .row:has(input[aria-label="Music"])`;
  await page.waitForSelector(music);

  await page.click(`${music} label.tick`);
  await page.waitForSelector(`${picker} >> text=You can choose up to 50 folders.`);
  assert.equal(await page.$eval(`${music} input`, (box) => box.checked), false);
  assert.deepEqual(problems, []);
  await close();
});

test('a linked storage list that cannot be read is an error, not "not linked"', async () => {
  const { page, problems, close } = await open();
  // First read: refused. Second read: allowed, with a scan running, so the card reads the list again.
  // Every read after that: refused.
  const dropbox = { provider: 'dropbox', state: 'linked', accountName: 'Ann', folders: [{ id: 'id:1', path: '/Music' }], trackCount: 12, scanning: true };
  let reads = 0;
  await linkedRoutes(page, (route) =>
    ++reads === 2
      ? route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ sources: [dropbox], access: 'allowed' }) })
      : route.fulfill({ status: 403, contentType: 'application/json', body: '{}' }),
  );

  // A list that cannot be read never shows the card to an account that was not shown it.
  const refused = page.waitForResponse((response) => new URL(response.url()).pathname === '/api/cloud/linked');
  await settings(page, 'Cloud');
  await refused;
  await page.evaluate(() => new Promise((drawn) => requestAnimationFrame(() => requestAnimationFrame(drawn))));
  assert.equal(reads, 1);
  assert.equal(await page.$('.accounts'), null);
  assert.equal(await page.$('text=Linked storage could not be loaded.'), null);

  // Shown once, a list that then cannot be read says so, with Try again.
  await page.click('[role=tab]:has-text("Display")');
  await page.click('[role=tab]:has-text("Cloud")');
  await page.waitForSelector('text=Linked as Ann');
  await page.waitForSelector('text=Linked storage could not be loaded.', { timeout: 12000 });
  assert.equal(await page.$('text=Not linked'), null);
  assert.ok(await page.$('.card button:has-text("Try again")'));
  assert.deepEqual(problems, []);
  await close();
});
