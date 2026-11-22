// The services of the app, made once.

import { CloudClient } from './api/cloud';
import { Community, type Song } from './api/community';
import { BadgeReporter } from './social/badge-report';
import { Faces } from './social/faces';
import { FeedCovers } from './social/feed-covers';
import { ListeningShare, type Playing } from './social/listening';
import { Api } from './api/http';
import { Profiles } from './api/profile';
import { Session } from './api/session';
import { LOCK_SCREEN_ART, Player } from './audio/player';
import { offerFor, settles, StreamQuality } from './audio/ladder';
import { Volume } from './audio/volume';
import { browserTransfers, Importer } from './import/importer';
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
  void playLog.sync(cloud, `web-${installId()}`);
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
export const catalogEdits = new CatalogEdits(api, covers, browserTransfers, favorites, sidecars);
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
export const importer = new Importer(api, importMedia, browserTransfers, catalogue, importQueue, undefined, releaseLookup);
export const recogniser = new Recogniser(api, importMedia, importQueue);
export const queueKeeper = new QueueKeeper(importQueue, browserQueue);

// During the closed beta the app opens for testers and supporters, and anyone else is asked for the
// code from their mail. The account itself can be made freely, so this is a gate on the page, and the
// real limit is the storage quota.
export const admitted = (): boolean => session.user?.supporter === true;

export const BETA_FORM = 'https://rpmrpmrpm.com/beta';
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
