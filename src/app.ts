// The services of the app, made once.

import { CloudClient } from './api/cloud';
import { Community, type Song } from './api/community';
import { BadgeReporter } from './social/badge-report';
import { Faces } from './social/faces';
import { FavoritesPublisher } from './social/favorites-publisher';
import { FeedCovers } from './social/feed-covers';
import { changeOfHeart, everyHeart } from './social/hearts';
import { PresenceBeat } from './social/presence';
import { ListeningShare, type Playing } from './social/listening';
import { Api } from './api/http';
import { browserTransfers } from './api/transfers';
import type { LinkAccess } from './api/wire';
import { Profiles } from './api/profile';
import { Session } from './api/session';
import { LOCK_SCREEN_ART, Player } from './audio/player';
import { offerFor, settles, StreamQuality } from './audio/ladder';
import { Volume } from './audio/volume';
import { Importer } from './import/importer';
import { UploadLine } from './import/upload-line';
import { Articles } from './library/articles';
import { currentLanguage } from './strings/loc';
import { ArtistArt } from './library/artist-art';
import { Dossiers } from './library/dossier';
import { Lyrics } from './lyrics/lookup';
import { RadioDirectory } from './radio/directory';
import { RadioFavorites } from './radio/favorites';
import { RadioListens } from './radio/listens';
import { RadioRules } from './radio/rules';
import { StationLogos } from './radio/station-logos';
import { Tuner } from './radio/tuner';
import { CatalogEdits } from './library/edit';
import { Readings } from './library/analysis';
import { EncyclopediaCards } from './library/cards';
import { RemoteTags } from './library/credits';
import { Sidecars } from './library/sidecars';
import { Favorites } from './library/favorites';
import { AlbumRatings } from './library/ratings';
import { Recogniser } from './import/recognise';
import { browserQueue, QueueKeeper } from './import/saved-queue';
import { WorkerMedia } from './import/media';
import { ImportQueue } from './import/queue';
import { CoverSearch } from './import/cover-search';
import { ReleaseLookup } from './import/release';
import { Catalogue } from './library/catalogue';
import { Covers } from './library/covers';
import { ListPlays, listPlayKey, type CountedList } from './library/list-plays';
import { Playlists } from './library/playlists';
import { PlayLog } from './library/plays';
import { browserPlays } from './library/plays-store';
import { installId } from './report/report';
import { browserStore } from './library/store';

export const session = new Session('/accounts/');
export const api = new Api('/api/', session);
export const cloud = new CloudClient(api);
export const covers = new Covers(api);
export const catalogue = new Catalogue(
  cloud,
  browserStore,
  Date.now,
  () => covers.reread(),
  (() => {
    try {
      return localStorage;
    } catch {
      return null;
    }
  })(),
);
export const playLog = new PlayLog(browserPlays);
export const listPlays = new ListPlays(
  (() => {
    try {
      return localStorage;
    } catch {
      return null;
    }
  })(),
);

// Counts one start of a whole list: its Play key, Shuffle, Play in its menu, or a song pressed on its page. Null is
// a group of songs that is not a list (Now playing, a folder), and counts nothing. See list-plays.ts.
export function startedList(list: CountedList | null) {
  const key = list ? listPlayKey(list) : null;
  if (key) listPlays.note(key, Date.now());
}
catalogue.playsOf = (album) => {
  const plays = playLog.everythingPlayed();
  return album.tracks.reduce((sum, track) => sum + (plays.get(track.rpmId)?.plays ?? 0), 0);
};

const THROTTLE_SYNC_MS = 60_000;
let syncedAt = 0;

// Plays go out with the next pass. They are saved here first, so a closed tab loses none of them.
export function syncPlays() {
  if (Date.now() - syncedAt < THROTTLE_SYNC_MS) return;
  syncedAt = Date.now();
  // The lists' starts under the same device id as the listens, as every app sends them.
  void playLog.sync(cloud, `web-${installId()}`).then(() => listPlays.sync(cloud, `web-${installId()}`));
}

// One level for the player and the radio. Reading localStorage throws where the browser blocks site data.
const volume = new Volume(
  (() => {
    try {
      return localStorage;
    } catch {
      return null;
    }
  })(),
);

export const player = new Player(
  cloud,
  volume,
  async (track) => {
    const album = catalogue.albums.find((a) => a.tracks.some((t) => t.rpmId === track.rpmId));
    return album ? covers.address(album, LOCK_SCREEN_ART) : null;
  },
  (heard) => {
    playLog.noteListen(heard);
    if (heard.counted) playLog.note(heard.rpmId, heard.at);
    syncPlays();
  },
);

// The quality the listener chose, kept in this browser.
export const streamQuality = new StreamQuality(
  (() => {
    try {
      return localStorage;
    } catch {
      return null;
    }
  })(),
);

// The rate the player asks for: the listener's choice, as far as the account's plan allows. Settled again whenever
// either changes, so a free account that becomes a supporter or a tester streams the original from that moment.
function settleTheRate() {
  const user = session.user;
  player.kilobits = settles(offerFor(user ? user.supporter : null), streamQuality.choice);
}
settleTheRate();
session.onChange(settleTheRate);
streamQuality.onChange(settleTheRate);

export const playlists = new Playlists(api, browserTransfers);
export const favorites = new Favorites(api);
export const profiles = new Profiles(api);
export const sidecars = new Sidecars(api, browserTransfers);
export const readings = new Readings(api);
export const catalogEdits = new CatalogEdits(api, covers, browserTransfers, favorites, sidecars, cloud);
export const albumRatings = new AlbumRatings(() => localStorage);
export const releaseLookup = new ReleaseLookup(api);
export const coverSearch = new CoverSearch(api);
export const artistArt = new ArtistArt(api, (address) => coverSearch.shown(address));
const languages = () => [currentLanguage().split('-')[0], 'en'].join(',');
export const articles = new Articles(api, languages);
export const dossiers = new Dossiers(api, languages);
export const encyclopediaCards = new EncyclopediaCards(api, languages);
export const remoteTags = new RemoteTags(sidecars);
export const lyrics = new Lyrics(api);
export const importMedia = new WorkerMedia();
export const importQueue = new ImportQueue();
// A phone has less memory and a weaker radio than a computer.
const PHONE = /Mobi|Android|iPhone|iPad/.test(navigator.userAgent);
export const uploadLine = new UploadLine(api, browserTransfers, PHONE ? { start: 1, most: 3, bytes: 100e6 } : { start: 3, most: 10, bytes: 400e6 });
export const importer = new Importer(api, importMedia, uploadLine, catalogue, importQueue, Infinity, undefined, releaseLookup);
export const recogniser = new Recogniser(api, importMedia, importQueue);
export const queueKeeper = new QueueKeeper(importQueue, browserQueue);

export const WEBSITE = 'https://rpmrpmrpm.com';
export const HELP = 'https://rpmrpmrpm.com/support';
export const CREDITS = 'https://rpmrpmrpm.com/credits';
export const FORGOT_PASSWORD = 'https://rpmrpmrpm.com/forgot-password';
export const TERMS = 'https://rpmrpmrpm.com/terms';
export const PRIVACY = 'https://rpmrpmrpm.com/privacy';

export const radioDirectory = new RadioDirectory(api);
export const radioRules = new RadioRules(api);
export const stationLogos = new StationLogos(api, () => radioRules.logoStamp);
export const radioFavorites = new RadioFavorites(api);
const radioListens = new RadioListens(api, () => `web-${installId()}`);

export const tuner = new Tuner({
  starting: () => player.stop(),
  tuned: (station) => radioDirectory.reportPlayed(station.uuid),
  heard: (part) => void radioListens.note(part),
}, volume);

// Each stops the other. The keys on the lock screen go to whichever is playing.
player.onStarting = () => tuner.stop();
tuner.onChange(() => (player.remote = tuner.station ? tuner : null));

export const community = new Community(api);
export const faces = new Faces(api);
export const feedCovers = new FeedCovers(api, () => {
  try {
    return localStorage;
  } catch {
    return null;
  }
});

// The song playing in this browser, for a post and for the profile's "listening to". A radio station is not a song,
// so it gives none, and neither does a track without a title.
export function playingNow(): Playing | null {
  const track = player.current;
  if (!track || player.stopped || tuner.station || !track.title) return null;
  const song: Song = { artist: track.artist ?? track.tags?.albumArtist ?? '', title: track.title, album: track.album ?? '' };
  return { identity: track.rpmId, song, paused: !player.wantsToPlay };
}

const listening = new ListeningShare(community, () => session.user !== null);
const noteListening = () => listening.note(playingNow());
player.onChange(noteListening);
tuner.onChange(noteListening);

// The badges are counted once the library is read, and again when its albums change. The count waits a few seconds,
// so it never stands in front of the first wall being drawn.
const BADGES_AFTER_MS = 3000;
export const badgeReporter = new BadgeReporter(community, () => session.user !== null);
let badgesDue: ReturnType<typeof setTimeout> | undefined;
catalogue.onChange(() => {
  if (catalogue.state !== 'ready' || badgesDue !== undefined) return;
  badgesDue = setTimeout(() => {
    badgesDue = undefined;
    badgeReporter.note(catalogue.albums);
  }, BADGES_AFTER_MS);
});

const signedIn = (): string | null => session.user?.userId || null;

// The access the linked storage card was last shown with in this browser, per account, or null when it was
// hidden. With it, Settings knows before the cloud answers that the card will be there.
const LINKED_CARD_PREFIX = 'rpm-linked-card-';
export const linkedCardShown = {
  get(): LinkAccess | null {
    try {
      const kept = localStorage.getItem(LINKED_CARD_PREFIX + signedIn());
      return kept === 'allowed' || kept === 'refused' || kept === 'unknown' ? kept : null;
    } catch {
      return null;
    }
  },
  set(access: LinkAccess | null) {
    try {
      if (access) localStorage.setItem(LINKED_CARD_PREFIX + signedIn(), access);
      else localStorage.removeItem(LINKED_CARD_PREFIX + signedIn());
    } catch {
      // The card then appears once the list is read.
    }
  },
};

// What this browser last published the hearts under, per account: the profile's favoritesSince.
const PUBLISHED_PREFIX = 'rpm.favoritesPublishedFor.';
const published = {
  get(userId: string): number {
    try {
      return Number(localStorage.getItem(PUBLISHED_PREFIX + userId)) || 0;
    } catch {
      return 0;
    }
  },
  set(userId: string, since: number) {
    try {
      localStorage.setItem(PUBLISHED_PREFIX + userId, String(since));
    } catch {
      // Published again on the next visit.
    }
  },
};

// The hearts the collection holds, for the first publish. The record marks are read again first: a publish without
// them would leave the records off the page for good, so a failed read stops it until the next visit.
async function heartsNow() {
  if (!(await favorites.readAlbums())) throw new Error('The record marks could not be read.');
  return everyHeart(catalogue.albums, (track) => favorites.marks.markOf(track.rpmId), (albums) => favorites.albumsMarked(albums), Date.now());
}

export const favoritesPublisher = new FavoritesPublisher(community, heartsNow, published, signedIn);
favorites.onHeart((heart) => {
  const change = changeOfHeart(heart, Date.now());
  if (change) favoritesPublisher.changed(change);
});

// The first publish runs once the library of an account is read.
let heartsCheckedFor = '';
catalogue.onChange(() => {
  const userId = signedIn();
  if (catalogue.state !== 'ready' || !userId || heartsCheckedFor === userId) return;
  heartsCheckedFor = userId;
  void favoritesPublisher.check();
});

export const presence = new PresenceBeat(community, signedIn);
session.onLeaving(() => presence.leave());

// A sign-in or a sign-out: nothing learned about the last account holds.
export function socialAccountChanged() {
  favoritesPublisher.forget();
  heartsCheckedFor = '';
  presence.accountChanged();
}
