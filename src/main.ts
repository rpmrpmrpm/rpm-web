import { mount } from 'svelte';

import App from './App.svelte';
import { api, catalogue, covers, favorites, importQueue, listPlays, playLog, presence, queueKeeper, session, socialAccountChanged, syncPlays } from './app';
import './design/base.css';
import { announce, ANSWER_WAIT_MS, keep, LINKED_CHANNEL, readReturn } from './linked/hand-back';
import { endOpening } from './opening';
import { captureCrashes, sendHeldCrashes } from './report/report';
import { settingsAsked } from './state.svelte';
import { chooseLanguage, loadStrings, pickedLanguage } from './strings/loc';
import { asksForPlan, PlanAsk } from './views/profile/supporter-ask';
import { browserStores } from './views/setup/setup';

captureCrashes();

// The loopback return is always on 127.0.0.1. A sign-in started on localhost, which is another site to the browser
// with its own storage and cookies, is passed back there before anything else runs.
if (import.meta.env.DEV && location.pathname === '/auth' && location.hostname === '127.0.0.1' && !session.socialPending) {
  location.replace(`http://localhost:${location.port}/auth${location.search}`);
  await new Promise(() => {});
}

// The supporter pages of the website open the app at /?supporter, for the plan card in Settings. The ask is
// taken off the address and kept for this tab until the person is signed in.
const planAsk = new PlanAsk(location.search, browserStores().tab);
if (asksForPlan(location.search)) history.replaceState(null, '', '/');

// Discogs sends the browser back here, to a tab of its own. The tab the person came from hears about it.
if (new URLSearchParams(location.search).has('discogs')) {
  new BroadcastChannel('rpm-discogs').postMessage('changed');
  history.replaceState(null, '', '/');
  window.close();
}

// Dropbox and OneDrive send the browser back here with a code, to the tab the link opened. The tab that
// started the link finishes it, and this tab closes. When no tab is waiting, this tab keeps the code, and
// Settings finishes it once the session is open.
const linkReturn = readReturn(location.search);
let linkKept = false;
if (linkReturn) {
  history.replaceState(null, '', '/');
  const channel = new BroadcastChannel(LINKED_CHANNEL);
  const how = await announce(linkReturn, channel, ANSWER_WAIT_MS);
  channel.close();
  if (how === 'taken') window.close();
  else {
    keep(linkReturn);
    linkKept = true;
  }
}

await loadStrings(pickedLanguage() ?? chooseLanguage(navigator.languages));

mount(App, { target: document.getElementById('app')! });

// The library belongs to the account: it opens on sign-in and is gone on sign-out.
let opened = '';
function accountChanged() {
  const userId = session.user?.userId ?? '';
  if (userId === opened) return;
  opened = userId;
  socialAccountChanged();
  if (userId) {
    void catalogue.open(userId);
    listPlays.open(userId);
    void playLog.open(userId).then(syncPlays);
    void queueKeeper.open(userId);
    void favorites.readAlbums();
  } else {
    catalogue.close();
    playLog.close();
    listPlays.close();
    covers.forget();
    favorites.forget();
    queueKeeper.close();
    importQueue.remove([...importQueue.rows]);
  }
}
session.onChange(accountChanged);

// Opens the plan card the first time the person is signed in, at once or after a sign-in.
const openPlanWhenSignedIn = () => {
  if (planAsk.signedIn(session.state === 'signed-in')) settingsAsked.page = 'plan';
};
session.onChange(openPlanWhenSignedIn);

// The address of the page that finishes a social sign-in carries the one-time code in its fragment.
// It is taken off the address straight away, so it does not stay in the history.
if (location.pathname === '/signed-in') {
  const fragment = location.hash.slice(1);
  history.replaceState(null, '', '/');
  await session.finishSocialSignIn(fragment);
}

// On the dev server a social sign-in comes back to http://127.0.0.1:{port}/auth, with the one-time code in the
// query (see SocialReturn). The same steps finish it.
if (import.meta.env.DEV && location.pathname === '/auth') {
  const query = location.search.slice(1);
  history.replaceState(null, '', '/');
  await session.finishSocialSignIn(query);
}

if (session.state === 'restoring') await session.restore();
if (session.state === 'signed-in') void sendHeldCrashes(api);
if (linkKept && session.state === 'signed-in') settingsAsked.page = 'cloud';
openPlanWhenSignedIn();

// The interface fades in once it has something to show: the sign-in, or the records.
const libraryShown = () => session.state !== 'signed-in' || (catalogue.state !== 'opening' && catalogue.state !== 'reading');
if (libraryShown()) endOpening();
else {
  const stop = catalogue.onChange(() => {
    if (!libraryShown()) return;
    stop?.();
    endOpening();
  });
}

// Closing the tab takes the online dot away at once. A tab brought back from the browser's page history beats again.
addEventListener('pagehide', () => void presence.leave());
addEventListener('pageshow', (event) => {
  if (event.persisted && presence.shares) presence.learn(true);
});

addEventListener('focus', () => {
  catalogue.focused();
  syncPlays();
});
