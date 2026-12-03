// The Feed: everyone's posts and reviews, a person's page with its tabs, a thread, the notifications, the edit page,
// recommendations, @mentions and reports, against a mock of the community routes.

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { after, test } from 'node:test';

import { chromium } from 'playwright';

import { serve } from './fixture.mjs';

const port = 8141;
const site = `http://localhost:${port}`;
const root = new URL('../..', import.meta.url).pathname;
const server = spawn('npx', ['vite', '--port', String(port), '--strictPort'], { cwd: root, stdio: 'ignore', detached: true });
await new Promise((done) => setTimeout(done, 2500));
after(() => process.kill(-server.pid));

const browser = await chromium.launch();
after(() => browser.close());

// Where the screenshots go, for a person to look at. Not checked.
const shots = process.env.FEED_SHOTS;

const now = Date.now();
const json = (route, status, body = {}) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
const picture = (colour) => `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="300"><rect width="600" height="300" fill="${colour}"/></svg>`;

const post = (over) => ({
  ownerId: 'ann',
  postId: 'p1',
  authorName: 'Ann Listener',
  hasAvatar: true,
  body: 'Found my old copy of this one in the attic. Still sounds great.',
  song: { artist: 'Radiohead', title: 'Everything in Its Right Place', album: 'Kid A' },
  createdAt: now - 5 * 60_000,
  ups: 3,
  downs: 0,
  score: 3,
  myVote: 0,
  replyCount: 2,
  authorSupporter: true,
  ...over,
});

const LONG_REVIEW =
  'A record that rewards patience. The first side drifts and the second side pulls everything together, and by the last track you understand why the opening was so quiet. '.repeat(4);

const review = (over) => ({
  albumId: 'kid-a',
  userId: 'bob',
  authorName: 'Bob',
  hasAvatar: false,
  rating: 9,
  body: LONG_REVIEW,
  createdAt: now - 3 * 3600_000,
  updatedAt: now,
  ups: 1,
  downs: 1,
  score: 0,
  myVote: 0,
  albumArtist: 'Radiohead',
  albumTitle: 'Kid A',
  albumYear: 2000,
  ...over,
});

const EVERYONE = [
  { kind: 'post', createdAt: now - 5 * 60_000, post: post() },
  { kind: 'review', createdAt: now - 3 * 3600_000, review: review() },
  { kind: 'review', createdAt: now - 2 * 86_400_000, review: review({ albumId: 'x', userId: 'cy', authorName: 'Cy', albumTitle: 'A Record Nobody Here Owns', albumArtist: 'Someone Else', albumYear: 1971, rating: 6, body: 'Short and good.' }) },
];

const RECOMMENDATION = {
  kind: 'recommendation',
  createdAt: now - 60_000,
  post: post({ postId: 'p2', body: 'Play it loud. Ask @bob about the vinyl.', song: null, replyCount: 0, recommend: { kind: 'album', album: { artist: 'Radiohead', title: 'Kid A', year: 2000 } } }),
};

const FAVORITES = {
  shown: true,
  songs: { items: [{ artist: 'Radiohead', title: 'Idioteque', album: 'Kid A', addedAt: now }], next: now - 1000 },
  albums: { items: [{ artist: 'Radiohead', title: 'Kid A', year: 2000, addedAt: now }], next: null },
  stations: { items: [], next: null },
};

const REPLIES = [
  { postId: 'p1', replyId: 'r1', parentId: 'p1', userId: 'bob', authorName: 'Bob', hasAvatar: false, body: 'Which pressing?', createdAt: now - 4 * 60_000, ups: 0, downs: 0, score: 0, myVote: 0 },
  { postId: 'p1', replyId: 'r2', parentId: 'r1', userId: 'ann', authorName: 'Ann Listener', hasAvatar: true, body: 'The first one, 2000.', createdAt: now - 3 * 60_000, ups: 1, downs: 0, score: 1, myVote: 0, authorSupporter: true },
];

async function open(width = 1440) {
  const context = await browser.newContext({ viewport: { width, height: 900 } });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  const problems = [];
  page.on('pageerror', (error) => problems.push(String(error)));
  await serve(page, site);

  const sent = [];
  let friendship = 'none';
  let unread = 2;
  let posts = 0;
  // Registered after the fixture, so these answer first, and anything else falls through to it.
  await page.route(`${site}/api/**`, async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace('/api/', '');
    const method = request.method();
    if (method !== 'GET') sent.push(`${method} ${path} ${request.postData() ?? ''}`);
    if (path === 'feed') return json(route, 200, { items: EVERYONE, next: null });
    if (path === 'profiles/ann') return json(route, 200, { userId: 'ann', displayName: 'Ann Listener', hasAvatar: true, avatarUpdatedAt: 3, createdAt: Date.UTC(2025, 2, 1), supporter: true, hasBanner: true, bannerUpdatedAt: 4, listening: { artist: 'Radiohead', title: 'Idioteque', album: 'Kid A', at: now }, counts: { albums: 1610, tracks: 23329 }, friendship, badge: 'rock', badgeColour: '#2563EB', pageGround: 'backdrop:vinyl' });
    if (path === 'profiles/screens' || (path === 'profile' && method === 'GET'))
      return json(route, 200, { userId: 'screens', displayName: 'A Listener', hasAvatar: true, avatarUpdatedAt: 7, createdAt: Date.UTC(2024, 9, 1), friendship: 'self', badges: ['first-spin'], badge: '', pageGround: 'color:#0B1E4A' });
    if (path === 'profiles/ann/feed') return json(route, 200, { items: [RECOMMENDATION, EVERYONE[0], { kind: 'review', createdAt: now, review: review({ userId: 'ann', authorName: 'Ann Listener' }) }], next: null });
    if (path === 'profiles/ann/favorites') return json(route, 200, FAVORITES);
    if (path === 'profiles/ann/favorites/songs') return json(route, 200, { items: [{ artist: 'Radiohead', title: 'Optimistic', album: 'Kid A', addedAt: now - 2000 }], next: null });
    if (path === 'profiles/ann/replies')
      return json(route, 200, { items: [{ reply: { ...REPLIES[1], userId: 'ann' }, ownerId: 'ann', post: post(), parent: { userId: 'bob', authorName: 'Bob', authorDeleted: false } }], next: null });
    if (path === 'profiles/screens/favorites') return json(route, 200, { shown: false });
    if (path === 'profile/favorites-sharing') return json(route, 200, { userId: 'screens', displayName: 'A Listener', sharesFavorites: true, favoritesSince: now });
    if (path === 'profile/favorites' && method === 'PUT') return json(route, 200, { stored: 0 });
    if (path === 'people/by-username/bob') return json(route, 200, { userId: 'bob', username: 'bob', displayName: 'Bob', hasAvatar: false });
    if (path === 'profiles/bob') return json(route, 200, { userId: 'bob', displayName: 'Bob', username: 'bob', developer: true, bio: 'Records, mostly. Ask @ann.', online: true, friendship: 'none' });
    if (path === 'profiles/bob/feed') return json(route, 200, { items: [], next: null });
    if (path === 'profile/username-available') return json(route, 200, { available: true });
    if (path === 'profile/username') return json(route, 200, {});
    if (path === 'reports') return json(route, 200, {});
    if (path === 'profile/posts' && method === 'POST') {
      const body = JSON.parse(request.postData());
      // The first send of a post with "rude" in it is held back, as the server does for words that may offend.
      if (body.check && body.body.includes('rude')) return json(route, 422, { mayOffend: true, words: ['rude'] });
      posts += 1;
      return json(route, 200, post({ ownerId: 'screens', postId: `new${posts}`, authorName: 'A Listener', body: body.body, song: body.song, recommend: body.recommend ?? null, replyCount: 0, createdAt: Date.now() }));
    }
    if (path === 'profiles/screens/feed') return json(route, 200, { items: [], next: null });
    if (path.endsWith('/avatar')) return route.fulfill({ status: 200, contentType: 'image/svg+xml', body: picture('#5a2a0c') });
    if (path.endsWith('/banner')) return route.fulfill({ status: 200, contentType: 'image/svg+xml', body: picture('#0e4b4f') });
    if (path === 'profiles/ann/posts/p1/vote') return json(route, 200, post({ ups: 4, score: 4, myVote: 1 }));
    if (path === 'profiles/ann/posts/p1/replies' && method === 'GET') return json(route, 200, { items: REPLIES });
    if (path === 'profiles/ann/posts/p1/replies') return json(route, 200, { postId: 'p1', replyId: 'r3', parentId: 'p1', userId: 'screens', authorName: 'A Listener', hasAvatar: true, body: JSON.parse(request.postData()).body, createdAt: now });
    if (path === 'friends/ann') {
      friendship = 'requested';
      return json(route, 200, {});
    }
    if (path === 'notifications/unread') return json(route, 200, { unread });
    if (path === 'notifications/read') {
      unread = 0;
      return json(route, 200, {});
    }
    if (path === 'notifications')
      return json(route, 200, {
        items: [
          { id: 'n2', kind: 'reply', fromUserId: 'bob', fromName: 'Bob', fromHasAvatar: false, ownerId: 'ann', postId: 'p1', createdAt: now - 60_000, read: false },
          { id: 'n1', kind: 'friendRequest', fromUserId: 'cy', fromName: 'Cy', fromHasAvatar: false, createdAt: now - 3600_000, read: true },
        ],
        unread,
        next: null,
      });
    if (path === 'artwork/search') return json(route, 200, { results: [{ thumbUrl: 'https://elsewhere.test/cover.jpg', fullUrl: '' }] });
    return route.fallback();
  });

  await page.goto(site);
  await page.waitForSelector('.rail, .tabs');
  await page.waitForSelector('#opening', { state: 'detached' });
  return { page, problems, sent, close: () => context.close() };
}

// The page on top of the Feed's stack; the ones under it stay laid out, hidden.
const shown = '.feed .page:not(.under)';

async function feedPane(page) {
  await page.click('.rail button:has-text("Feed")');
  await page.waitForSelector('.feed .card');
}

// After the pane's fade and the pictures have come.
async function shot(page, name) {
  if (!shots) return;
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${shots}/${name}.png` });
}

test('the Feed shows everyone posts and reviews, and a vote redraws the counts', async () => {
  const { page, problems, sent, close } = await open();
  await feedPane(page);
  assert.equal(await page.textContent('.feed .heading'), 'Feed');
  assert.match(await page.textContent('.feed .card >> nth=0'), /Found my old copy/);
  assert.match(await page.textContent('.feed .card >> nth=0'), /Everything in Its Right Place by Radiohead/);
  assert.match(await page.textContent('.feed .card >> nth=1'), /Kid A/);
  assert.match(await page.textContent('.feed .card >> nth=1'), /Radiohead, 2000/);
  // A record the reader does not own shows the cover the search found.
  await page.waitForSelector('.feed .card >> nth=2 >> .cover img');
  await page.waitForSelector('.round .dot');
  await shot(page, 'feed');

  await page.click('.feed .card >> nth=0 >> .votes button >> nth=0');
  await page.waitForSelector('.feed .card >> nth=0 >> button[aria-pressed="true"]');
  assert.match(await page.textContent('.feed .card >> nth=0 >> button[aria-pressed="true"]'), /4/);
  assert.ok(sent.some((line) => line.startsWith('POST profiles/ann/posts/p1/vote {"value":1}')));
  assert.deepEqual(problems, []);
  await close();
});

test('a review opens in full, and Open album opens the record that is in the collection', async () => {
  const { page, problems, close } = await open();
  await feedPane(page);
  await page.click('.feed .card >> nth=1 >> text=Read full review');
  await page.waitForSelector('.feed .full');
  assert.match(await page.textContent('.feed .full'), /understand why the opening was so quiet/);
  await shot(page, 'review');
  await page.click('.feed button:has-text("Open album")');
  await page.waitForSelector('.feed .full', { state: 'detached' });
  await page.waitForSelector('.sheet');
  assert.deepEqual(problems, []);
  await close();
});

test('a name opens the person page with its banner, badge and ground, and Add friend asks', async () => {
  const { page, problems, sent, close } = await open();
  await feedPane(page);
  await page.click('.feed .card >> nth=0 >> button:has-text("Ann Listener")');
  await page.waitForSelector('.feed .top .name');
  assert.equal(await page.textContent('.feed .heading'), 'Profile');
  assert.match(await page.textContent('.feed .top'), /1,610 albums, 23,329 tracks/);
  assert.match(await page.textContent('.feed .top'), /Idioteque by Radiohead/);
  await page.waitForSelector('.feed .banner img');
  await page.waitForSelector('.feed .ground img');
  await shot(page, 'person');

  await page.click('.feed button:has-text("Add friend")');
  await page.waitForSelector('.feed button:has-text("Request sent")');
  assert.ok(sent.includes('POST friends/ann '));

  await page.click('.feed button[aria-label="Close"]');
  await page.waitForSelector('.feed .heading:has-text("Feed")');
  assert.deepEqual(problems, []);
  await close();
});

test('a post opens its thread, with the replies under their parents and a reply that can be sent', async () => {
  const { page, problems, sent, close } = await open();
  await feedPane(page);
  await page.click('.feed .card >> nth=0 >> .words');
  await page.waitForSelector('.feed .reply >> nth=1');
  const indents = await page.$$eval('.feed .reply', (rows) => rows.map((row) => getComputedStyle(row).marginLeft));
  assert.deepEqual(indents, ['0px', '16px']);
  await shot(page, 'thread');

  await page.fill('.feed .lines > .composer textarea', 'Mine too.');
  await page.click('.feed .lines > .composer button:has-text("Post")');
  await page.waitForSelector('.feed .reply:has-text("Mine too.")');
  assert.ok(sent.some((line) => line.startsWith('POST profiles/ann/posts/p1/replies {"body":"Mine too.","parentId":null,"check":true}')));
  assert.deepEqual(problems, []);
  await close();
});

test('the profile key opens the reader page, and its menu the notifications and the edit page', async () => {
  const { page, problems, close } = await open();
  await feedPane(page);
  await page.click('.feed button[aria-label="2 unread notifications"]');
  await page.waitForSelector(`${shown} .composer`);
  await page.waitForSelector('.feed .ground');

  await page.click('.feed button[aria-label="Menu"]');
  await page.click('[role=menu] button:has-text("Notifications")');
  await page.waitForSelector('.feed .notice >> nth=1');
  assert.match(await page.textContent('.feed .notice >> nth=0'), /Bob replied to you/);
  await page.waitForSelector('.feed .dot', { state: 'detached' });
  await shot(page, 'notices');

  await page.click('.feed button[aria-label="Close"]');
  await page.click('.feed button[aria-label="Menu"]');
  await page.click('[role=menu] button:has-text("Edit page")');
  await page.waitForSelector('.feed .save');
  await shot(page, 'edit');
  await page.fill('.feed input[aria-label="Display name"]', 'A New Name');
  await page.click('.feed button[aria-label="Close"]');
  await page.waitForSelector('text=Apply your changes?');
  await page.click('button:has-text("Discard")');
  await page.waitForSelector('.feed .save', { state: 'detached' });
  assert.deepEqual(problems, []);
  await close();
});

test('on a phone the Feed is a tab', async () => {
  const { page, problems, close } = await open(390);
  await page.click('.tabs button:has-text("Feed")');
  await page.waitForSelector('.feed .card');
  await shot(page, 'phone');
  assert.deepEqual(problems, []);
  await close();
});

test('a person page has its tabs: Reviews, Favourites with Show all, Replies and Recommendations', async () => {
  const { page, problems, close } = await open();
  await feedPane(page);
  await page.click('.feed .card >> nth=0 >> button:has-text("Ann Listener")');
  await page.waitForSelector('.feed [role=tablist]');
  // All posts: the recommendation with its kicker and record, then the post and the review.
  await page.waitForSelector(`${shown} .card:has-text("Recommends an album")`);
  assert.match(await page.textContent(`${shown} .card:has-text("Recommends an album")`), /Kid A/);
  // The note stands under the record, not over it, and the album tiles keep their whole cover.
  const record = await page.locator(`${shown} .card:has-text("Recommends an album") .block .row`).boundingBox();
  const note = await page.locator(`${shown} .card:has-text("Recommends an album") .words`).boundingBox();
  assert.ok(note.y >= record.y + record.height, `the note starts at ${note.y}, over the record that ends at ${record.y + record.height}`);
  await shot(page, 'tab-all');

  await page.click('.feed [role=tab][aria-label="Reviews"]');
  await page.waitForSelector('.feed [role=tab][aria-selected="true"]:has-text("Reviews")');
  await page.waitForSelector(`${shown} .card`);
  assert.equal(await page.locator(`${shown} .card`).count(), 1);
  assert.match(await page.textContent(`${shown} .card`), /Kid A/);

  await page.click('.feed [role=tab][aria-label="Favourites"]');
  await page.waitForSelector('.feed h3:has-text("Songs")');
  assert.match(await page.textContent(shown), /Idioteque/);
  const tile = await page.locator(`${shown} .tiles .item`).first().boundingBox();
  assert.ok(tile.height >= 96, `the album tile is ${tile.height} high, less than its cover`);
  await page.click('.feed button:has-text("Show all")');
  await page.waitForSelector(`${shown} :text("Optimistic")`);
  await page.waitForSelector('.feed button:has-text("Show all")', { state: 'detached' });
  await shot(page, 'tab-favourites');

  await page.click('.feed [role=tab][aria-label="Replies"]');
  await page.waitForSelector('.feed :text("Replied to Bob")');

  await page.click('.feed [role=tab][aria-label="Recommendations"]');
  await page.waitForSelector('.feed [role=tab][aria-selected="true"]:has-text("Recommendations")');
  await page.waitForSelector(`${shown} .card`);
  assert.equal(await page.locator(`${shown} .card`).count(), 1);
  assert.deepEqual(problems, []);
  await close();
});

test('an @mention opens the page of the person it names, with their dot, username, pill and description', async () => {
  const { page, problems, close } = await open();
  await feedPane(page);
  await page.click('.feed .card >> nth=0 >> button:has-text("Ann Listener")');
  await page.click(`${shown} .mention:has-text("@bob")`);
  await page.waitForSelector(`${shown} .top .username:has-text("@bob")`);
  assert.match(await page.textContent(`${shown} .top`), /rpm developer/);
  assert.match(await page.textContent(`${shown} .top`), /Records, mostly/);
  await page.waitForSelector(`${shown} .top .dot.online`);
  await shot(page, 'mention');
  assert.deepEqual(problems, []);
  await close();
});

test('a post on someone else page is reported with a reason, and Send waits for one', async () => {
  const { page, problems, sent, close } = await open();
  await feedPane(page);
  await page.click('.feed .card >> nth=0 >> button:has-text("Ann Listener")');
  await page.waitForSelector(`${shown} .card:has-text("Found my old copy")`);
  await page.click(`${shown} .card:has-text("Found my old copy") >> button[aria-label="More options"]`);
  await page.click('[role=menu] button:has-text("Report this post")');
  await page.waitForSelector('text=Why are you reporting this?');
  assert.ok(await page.isDisabled('button:has-text("Send report")'));
  await page.click('label:has-text("Spam or a scam")');
  await page.fill('textarea[placeholder="Anything else we should know? (optional)"]', 'Same text on every page.');
  await page.click('button:has-text("Send report")');
  await page.waitForSelector('.feed .line:has-text("Thanks for letting us know")');
  const report = sent.find((line) => line.startsWith('POST reports '));
  assert.ok(report);
  assert.deepEqual(JSON.parse(report.slice('POST reports '.length)), { targetType: 'post', ownerId: 'ann', postId: 'p1', targetId: 'p1', reason: 'spam', note: 'Same text on every page.' });
  assert.deepEqual(problems, []);
  await close();
});

test('a post held back for words that may offend is posted after Post anyway', async () => {
  const { page, problems, sent, close } = await open();
  await feedPane(page);
  await page.fill('.feed .composer textarea', 'A rude word.');
  await page.click('.feed .composer button:has-text("Post")');
  await page.waitForSelector('text=This might come across as offensive');
  await page.click('button:has-text("Post anyway")');
  await page.waitForSelector('.feed .card:has-text("A rude word.")');
  const posted = sent.filter((line) => line.startsWith('POST profile/posts '));
  assert.equal(posted.length, 2);
  assert.match(posted[0], /"check":true/);
  assert.doesNotMatch(posted[1], /"check"/);
  assert.equal(await page.inputValue('.feed .composer textarea'), '');
  assert.deepEqual(problems, []);
  await close();
});

test('a record is recommended from its menu, and the post goes on the reader page', async () => {
  const { page, problems, sent, close } = await open();
  await page.locator('article, .card, .album').first().click({ button: 'right' });
  await page.click('[role=menu] button:has-text("Recommend")');
  await page.waitForSelector('text=Recommends an album');
  await page.fill('textarea[placeholder="Tell people why (optional)"]', 'Start here.');
  await shot(page, 'recommend');
  await page.click('.window button:has-text("Recommend") >> nth=-1');
  await page.waitForSelector('text=Recommended. It\'s on your page now.');
  const posted = sent.find((line) => line.startsWith('POST profile/posts '));
  const body = JSON.parse(posted.slice('POST profile/posts '.length));
  assert.equal(body.body, 'Start here.');
  assert.equal(body.recommend.kind, 'album');
  assert.equal(body.check, true);
  assert.deepEqual(problems, []);
  await close();
});

test('the edit page asks whether a username is free, and Save sends it first', async () => {
  const { page, problems, sent, close } = await open();
  await feedPane(page);
  await page.click('.feed button[aria-label="2 unread notifications"]');
  await page.click('.feed button[aria-label="Menu"]');
  await page.click('[role=menu] button:has-text("Edit page")');
  await page.fill('.feed input[aria-label="Username"]', 'New Name!');
  assert.equal(await page.inputValue('.feed input[aria-label="Username"]'), 'newname');
  await page.waitForSelector('.feed .note:has-text("@newname is all yours!")');
  await page.click('.feed .save');
  await page.waitForSelector('.feed .save', { state: 'detached' });
  assert.ok(sent.some((line) => line.startsWith('PUT profile/username {"username":"newname"}')));
  assert.deepEqual(problems, []);
  await close();
});
