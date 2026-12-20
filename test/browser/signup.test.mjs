// A new person's way in, with the accounts service answered here, so no account is made and no mail
// is sent: sign-up, the empty library, and the way to Import.

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { after, test } from 'node:test';

import { chromium } from 'playwright';

const port = 8127;
const root = new URL('../..', import.meta.url).pathname;
const server = spawn('npx', ['vite', '--port', String(port), '--strictPort'], { cwd: root, stdio: 'ignore', detached: true });
await new Promise((done) => setTimeout(done, 2500));
after(() => process.kill(-server.pid));

const browser = await chromium.launch();
after(() => browser.close());

// One fake service for one page. A tester carries the supporter mark, as the service gives it.
async function open(path, { signedIn = false, tester = false, viewport = { width: 1440, height: 900 } } = {}) {
  const page = await browser.newPage({ viewport });
  // The library is empty here, and the setup over an empty library is tested in setup.test.mjs.
  await page.addInitScript(() => localStorage.setItem('rpm-setup-done:new-user', '1'));
  const account = { signedIn, tester, sent: [] };
  const answer = (route, status, body = {}) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

  await page.route(`http://localhost:${port}/accounts/**`, (route) => {
    const path = new URL(route.request().url()).pathname.replace('/accounts/', '');
    account.sent.push(path);
    if (path === 'auth/refresh') return account.signedIn ? answer(route, 200, { accessToken: 'token', expiresIn: 3600 }) : answer(route, 401);
    if (path === 'auth/register' || path === 'auth/confirm') return answer(route, 200, { status: 'confirm_required' });
    if (path === 'auth/login') {
      account.signedIn = true;
      return answer(route, 200, { accessToken: 'token', expiresIn: 3600 });
    }
    if (path === 'auth/me') return answer(route, 200, { userId: 'new-user', email: 'a@b.c', displayName: 'A', grSupporter: account.tester, grTester: account.tester, grStorageStop: 'free' });
    return answer(route, 404);
  });
  await page.route(`http://localhost:${port}/api/**`, (route) => answer(route, 200, { files: [], art: {}, nextCursor: null }));

  await page.goto(`http://localhost:${port}${path}`);
  return { page, account };
}

// The code sends itself at its sixth digit, so nothing is clicked after it.
async function signUp(page) {
  await page.fill('input[autocomplete=name]', 'New Person');
  await page.fill('input[type=email]', 'a@b.c');
  await page.fill('input[type=password]', 'A good long password 1');
  await page.click('button[type=submit]');
  await page.fill('input[autocomplete=one-time-code]', '123456');
}

test('a new person goes from sign-up to an empty library, with no code to type', async () => {
  const { page, account } = await open('/');

  await page.click('button:has-text("Create account")');
  await page.waitForSelector('input[autocomplete=name]');
  assert.equal(await page.$('text=closed beta'), null);
  await signUp(page);
  await page.waitForSelector('.rail');

  // A first run on an empty library starts at Import.
  await page.waitForSelector('text=Add files');
  assert.ok(!account.sent.includes('auth/beta-code'));
  await page.close();
});

test('Create account takes the email and password typed on the sign-in card, and Sign in takes them back', async () => {
  const { page } = await open('/');

  await page.fill('input[type=email]', 'a@b.c');
  await page.fill('input[type=password]', 'Typed1234');
  await page.click('button:has-text("Create account")');
  await page.waitForSelector('input[autocomplete=name]');
  assert.equal(await page.inputValue('input[type=email]'), 'a@b.c');
  assert.equal(await page.inputValue('input[type=password]'), 'Typed1234');

  await page.fill('input[type=email]', 'other@b.c');
  await page.click('.have button:has-text("Sign in")');
  await page.waitForSelector('input[autocomplete=current-password]');
  assert.equal(await page.inputValue('input[type=email]'), 'other@b.c');
  assert.equal(await page.inputValue('input[type=password]'), 'Typed1234');
  await page.close();
});

test('the sign-in and sign-up fields carry what autofill and password managers read', async () => {
  const { page } = await open('/');
  const fields = () =>
    page.$$eval('form input', (inputs) => inputs.map((input) => [input.id, input.name, input.autocomplete, input.getAttribute('passwordrules')]));

  await page.waitForSelector('form#sign-in');
  assert.deepEqual(await fields(), [
    ['email', 'email', 'username', null],
    ['current-password', 'current-password', 'current-password', null],
  ]);

  await page.click('button:has-text("Create account")');
  await page.waitForSelector('form#sign-up');
  assert.deepEqual(await fields(), [
    ['full-name', 'full-name', 'name', null],
    ['sign-up-email', 'sign-up-email', 'username', null],
    ['new-password', 'new-password', 'new-password', 'minlength: 8; required: upper; required: lower; required: digit;'],
  ]);
  await page.close();
});

test('the sign-up card has Apple and Google, labels, and a line that links the terms', async () => {
  const { page } = await open('/');

  await page.click('button:has-text("Create account")');
  await page.waitForSelector('form#sign-up');
  assert.ok(await page.$('button:has-text("Apple")'));
  assert.ok(await page.$('button:has-text("Google")'));
  assert.deepEqual(await page.$$eval('form#sign-up label', (labels) => labels.map((label) => [label.textContent, label.htmlFor])), [
    ['Name', 'full-name'],
    ['Email', 'sign-up-email'],
    ['Password', 'new-password'],
  ]);
  const agree = await page.$eval('.agree', (line) => line.textContent.replace(/\s+/g, ' ').trim());
  assert.equal(agree, 'By creating an account, you agree to the Terms of Use and the Privacy policy.');
  assert.deepEqual(await page.$$eval('.agree a', (links) => links.map((link) => link.textContent)), ['Terms of Use', 'Privacy policy']);
  await page.close();
});

test('the password checklist ticks as the password is typed, and a password that misses a rule is not sent', async () => {
  const { page, account } = await open('/');
  const ticked = () => page.$$eval('.rules li.met', (rules) => rules.map((rule) => rule.firstChild.nextSibling.textContent.trim()));

  await page.click('button:has-text("Create account")');
  await page.waitForSelector('form#sign-up');
  assert.deepEqual(await ticked(), []);
  await page.fill('#new-password', 'vinyl123');
  assert.deepEqual(await ticked(), ['8 or more characters', 'A lowercase letter', 'A number']);

  await page.fill('#full-name', 'New Person');
  await page.fill('#sign-up-email', 'a@b.c');
  await page.click('button[type=submit]');
  await page.waitForSelector('text=That password is too easy to guess');
  assert.ok(!account.sent.includes('auth/register'));

  await page.fill('#new-password', 'Vinyl123');
  assert.equal((await ticked()).length, 4);
  await page.close();
});

test('Show puts the password in plain text, and Hide puts it back', async () => {
  const { page } = await open('/');

  await page.fill('#current-password', 'Typed1234');
  await page.click('button:has-text("Show")');
  assert.equal(await page.getAttribute('#current-password', 'type'), 'text');
  assert.equal(await page.getAttribute('button.show', 'aria-label'), 'Hide password');
  await page.click('button:has-text("Hide")');
  assert.equal(await page.getAttribute('#current-password', 'type'), 'password');
  assert.equal(await page.inputValue('#current-password'), 'Typed1234');
  await page.close();
});

test('the code card names the address, and Change email goes back with everything typed kept', async () => {
  const { page, account } = await open('/');

  await page.click('button:has-text("Create account")');
  await page.fill('#full-name', 'New Person');
  await page.fill('#sign-up-email', 'a@b.c');
  await page.fill('#new-password', 'Vinyl1234');
  await page.click('button[type=submit]');
  await page.waitForSelector('text=Check your email');
  assert.equal(await page.textContent('#sign-up-code strong'), 'a@b.c');

  await page.click('button:has-text("Change email")');
  await page.waitForSelector('form#sign-up');
  assert.equal(await page.inputValue('#full-name'), 'New Person');
  assert.equal(await page.inputValue('#new-password'), 'Vinyl1234');
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'sign-up-email');

  await page.fill('#sign-up-email', 'right@b.c');
  await page.click('button[type=submit]');
  await page.waitForSelector('text=Check your email');
  // A pasted code with a space in it is whole at its sixth digit, and is sent without a click.
  await page.fill('#code', '123 456');
  await page.waitForSelector('.rail');
  assert.ok(account.sent.includes('auth/confirm'));
  await page.close();
});

test('the same, at phone width', async () => {
  const { page } = await open('/', { viewport: { width: 390, height: 844 } });

  await page.click('button:has-text("Create account")');
  await page.waitForSelector('input[autocomplete=name]');
  await signUp(page);
  await page.waitForSelector('text=Add files');
  await page.close();
});

test('a free account opens the library', async () => {
  const { page } = await open('/', { signedIn: true });

  await page.waitForSelector('.rail');
  assert.equal(await page.$('text=Your code'), null);
  await page.close();
});

test('on a computer the deck menu leads to the account and to feedback, and feedback is sent', async () => {
  const { page } = await open('/', { signedIn: true, tester: true });
  const sent = [];
  await page.route(`http://localhost:${port}/api/errors/feedback`, async (route) => {
    sent.push(route.request().postDataJSON());
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ticketId: 'ticket-1', number: 1 }) });
  });

  await page.waitForSelector('.rail');
  await page.click('button[title="Open menu"], .deck .side.end button:last-child');
  await page.click('.menu button:has-text("Settings")');
  await page.waitForSelector('[role=dialog] h3:has-text("Profile")');
  await page.click('[role=tab]:has-text("Cloud")');
  await page.waitForSelector('h4:has-text("rpm cloud storage")');
  await page.keyboard.press('Escape');

  await page.click('.deck .side.end button:last-child');
  await page.click('.menu button:has-text("Send feedback")');
  await page.waitForSelector('[role=dialog] select');
  await page.click('[role=dialog] button[type=submit]');
  await page.waitForSelector('[role=alert]');
  assert.deepEqual(sent, [], 'an empty report went out');

  await page.fill('textarea', 'The queue forgets its place.');
  await page.click('[role=dialog] button[type=submit]');
  // The account has an email address, so the answer is promised by mail.
  await page.waitForSelector("text=We'll answer by email");
  assert.equal(sent[0].message, 'The queue forgets its place.');
  assert.equal(sent[0].head, 'web');
  assert.equal(sent[0].replyTo, 'a@b.c');
  await page.close();
});

test('on a phone the account has a tab, with a way to sign out', async () => {
  const { page } = await open('/', { signedIn: true, tester: true, viewport: { width: 390, height: 844 } });

  await page.click('nav.tabs button:has-text("Account")');
  await page.waitForSelector('h3:has-text("Profile")');
  await page.waitForSelector('.account a:has-text("Terms of Use")');
  await page.click('.account button:has-text("Sign out") >> nth=0');
  await page.waitForSelector('button:has-text("Create account")');
  await page.close();
});

test('the wordmark and the line under it sit where the desktop has them', async () => {
  const { page } = await open('/', { signedIn: true, tester: true });

  await page.waitForSelector('.rest svg');
  const place = await page.evaluate(() => {
    const box = (selector) => document.querySelector(selector).getBoundingClientRect();
    return { mark: box('.rest svg'), line: box('.tagline'), head: box('.head'), panes: box('.panes') };
  });
  assert.deepEqual([place.mark.x, place.mark.y, place.mark.width, place.mark.height], [25, 25, 93, 36]);
  assert.equal(place.line.y, place.mark.bottom + 1);
  assert.ok(Math.abs(place.line.x - (25 + (114 / 507) * 93)) < 0.05, 'the d stands on the stem of the p');
  assert.ok(Math.abs(place.head.right - place.line.x) < 0.05, 'the head hangs left of the stem');
  assert.equal(place.panes.y, 94);
  await page.close();
});
