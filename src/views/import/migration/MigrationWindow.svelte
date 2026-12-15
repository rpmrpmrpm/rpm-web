<script lang="ts">
  // Import from another app: choose the app, connect, see what was found, follow the progress, read the
  // report. The desktop's MigrationDialog, face for face. The import belongs to migrating.svelte.ts, so Hide
  // closes the window and the import goes on.
  //
  // The list of apps has rpm's own look. Once an app is chosen, the band shows the app's logo over a tint of
  // its accent (migration/look.ts), and the accent marks the focused field and the current step. Everything
  // else keeps rpm's look. Only what the library carries is shown: a number that would be zero is left out.
  import { untrack, type Snippet } from 'svelte';
  import { flip } from 'svelte/animate';
  import { scale } from 'svelte/transition';

  import { covers } from '../../../app';
  import { icons } from '../../../design/icons';
  import { pickedFromHandles, pickedFromInput } from '../../../import/pick';
  import type { PickedFile } from '../../../import/queue';
  import { libraryFacts, type PlaylistFolder } from '../../../migration/facts';
  import { ibroadcastAccount, ibroadcastApproval, IBroadcastSession, type IBroadcastCode } from '../../../migration/ibroadcast';
  import { matchPicked, readITunesLibrary } from '../../../migration/itunes';
  import { finishQuickConnect, jellyfinWithPassword, startQuickConnect } from '../../../migration/jellyfin';
  import { headOf, lookOf, rgba, selectedOf } from '../../../migration/look';
  import type { SourceKind, SourceLibrary } from '../../../migration/model';
  import { readPlaylistFiles } from '../../../migration/playlist-files';
  import { plexFinish, plexPickConnection, plexServers, plexStart, type PlexServerChoice } from '../../../migration/plex';
  import { MigrationRecord, type RecordState } from '../../../migration/record';
  import { LANDED_SHOWN, type AlbumTrackNow } from '../../../migration/run';
  import { reachable, ServerBlocked, SignInExpired, SignInFailed } from '../../../migration/server';
  import { subsonicCheck } from '../../../migration/subsonic';
  import { text } from '../../../strings/loc';
  import RecordSpinner from '../../library/RecordSpinner.svelte';
  import Window from '../Window.svelte';
  import BrandMark from './BrandMark.svelte';
  import LandedCover from './LandedCover.svelte';
  import {
    cloudSpace, fetcher, jellyfinDevice, migrating, pauseMigration, plexClient, serverFor, size, startMigration, summaryOf, unfinished, unfinishedImport, otherImports, forgetImport,
    type Connection,
  } from './migrating.svelte';

  let { onClose }: { onClose: () => void } = $props();

  type Face = 'apps' | 'connect' | 'reading' | 'summary' | 'run';
  // A running or stopped import opens where it is; a finished one shows its report once, then the window starts
  // at the list of apps so another import can be started.
  let face = $state<Face>(migrating.running || (migrating.end && (migrating.end !== 'finished' || !migrating.reportSeen)) ? 'run' : 'apps');
  let kind = $state<SourceKind>('musicbee');
  let error = $state('');
  let note = $state('');
  let found = $state(0);
  // The read reports the tracks found as it goes (a server); a file is read in one go, so it has no count.
  let counting = $state(false);
  let address = $state('');
  let user = $state('');
  let password = $state('');
  let libraryFile = $state<File | null>(null);
  let playlistFiles = $state<File[]>([]);
  let musicFolder = $state<PickedFile[]>([]);
  let plexChoices = $state<PlexServerChoice[]>([]);
  let plexPick = $state(0);
  // The iBroadcast sign-in code that waits for approval, or null.
  let ibroadcastCode = $state<IBroadcastCode | null>(null);
  let library = $state.raw<SourceLibrary | null>(null);
  let connection = $state.raw<Connection | null>(null);
  let space = $state<{ used: number; quota: number; unlimited: boolean } | null>(null);
  // An earlier import of the library on the summary that did not finish, or null.
  let pastRun = $state<{ found: number; imported: number; alreadyInRpm: number; notImported: number } | null>(null);
  // Other libraries imported before: plays they share with this one are counted twice.
  let others = $state<string[]>([]);
  let open = $state<RecordState[]>([]);
  let work: AbortController | null = null;

  unfinished().then((records) => (open = records));

  async function forget(state: RecordState) {
    try {
      await forgetImport(state);
      open = open.filter((r) => r.key !== state.key);
    } catch (caught) {
      fail(caught);
    }
  }

  const chooseFolder = (window as { showDirectoryPicker?: () => Promise<FileSystemDirectoryHandle> }).showDirectoryPicker;
  const fileKind = $derived(kind === 'musicbee' || kind === 'itunes');
  const serverKind = $derived(kind === 'jellyfin' || kind === 'navidrome');

  // The apps in three groups, each with what it carries besides the tracks.
  const GROUPS: { kicker: string; sources: { kind: SourceKind; name: string; carries: string }[] }[] = [
    {
      kicker: 'Migration_GroupFile',
      sources: [
        { kind: 'musicbee', name: 'Migration_SourceMusicBee', carries: 'Migration_CarriesLibraryFile' },
        { kind: 'itunes', name: 'Migration_SourceITunes', carries: 'Migration_CarriesLibraryFile' },
        { kind: 'playlistfiles', name: 'Migration_SourcePlaylistFiles', carries: 'Migration_HintPlaylistFiles' },
      ],
    },
    {
      kicker: 'Migration_GroupServer',
      sources: [
        { kind: 'jellyfin', name: 'Migration_SourceJellyfin', carries: 'Migration_CarriesJellyfin' },
        { kind: 'plex', name: 'Migration_SourcePlex', carries: 'Migration_CarriesPlex' },
        { kind: 'navidrome', name: 'Migration_SourceNavidrome', carries: 'Migration_CarriesNavidrome' },
      ],
    },
    {
      kicker: 'Migration_GroupOnline',
      sources: [{ kind: 'ibroadcast', name: 'Migration_SourceIBroadcast', carries: 'Migration_CarriesIBroadcast' }],
    },
  ];
  const sourceName = (k: SourceKind) => text(GROUPS.flatMap((g) => g.sources).find((s) => s.kind === k)!.name);
  const labelOf = (lib: SourceLibrary) => (lib.kind !== 'playlistfiles' && lib.name ? lib.name : sourceName(lib.kind));
  const keeps = (lib: SourceLibrary) =>
    lib.kind === 'playlistfiles' ? text('Migration_KeepsOriginalsPlaylists')
    : lib.kind === 'ibroadcast' ? text('Migration_KeepsOriginalsIBroadcast')
    : lib.kind === 'musicbee' || lib.kind === 'itunes' ? text('Migration_KeepsOriginalsFile', labelOf(lib))
    : text('Migration_KeepsOriginalsServer', labelOf(lib));

  // The app the window is about, or null on the list of apps, which has rpm's own look.
  const shownKind = $derived<SourceKind | null>(face === 'apps' ? null : face === 'run' ? (migrating.library?.kind ?? kind) : kind);
  const look = $derived(shownKind ? lookOf(shownKind) : null);
  const accent = $derived(look ? `--accent: ${rgba(look.accent, 1)}; --selected: ${selectedOf(look)}` : undefined);

  const filesOf = (c: Connection | null): string[] => (c && 'files' in c ? c.files : []);
  const extensionOf = (name: string) => (/\.[^./\\]+$/.exec(name)?.[0] ?? '').toLowerCase();

  // The two lines at the right of the band: the library file or the server, and what it is. name is the
  // library's own name, '' before it is read.
  function whoOf(k: SourceKind, name: string, files: readonly string[]): [string, string] {
    switch (k) {
      case 'musicbee':
      case 'itunes':
        return [text('Migration_WhoLibraryFile'), files[0] ?? ''];
      case 'playlistfiles':
        if (files.length === 0) return ['', ''];
        return [
          files.length === 1 ? text('Migration_WhoPlaylistFilesOne') : text('Migration_WhoPlaylistFiles', count(files.length)),
          [...new Set(files.map(extensionOf).filter(Boolean))].join(', '),
        ];
      case 'ibroadcast':
        return [text('Migration_WhoYourLibrary'), text('Migration_SourceIBroadcast')];
      default:
        return name ? [name, text('Migration_WhoServer', sourceName(k))] : [text('Migration_WhoServer', sourceName(k)), ''];
    }
  }

  const who = $derived.by((): [string, string] => {
    if (face === 'apps') return ['', text('Migration_NothingChanged')];
    if (face === 'run' && migrating.library) return whoOf(migrating.library.kind, migrating.library.name, filesOf(migrating.connection));
    if (face === 'summary' && library) return whoOf(library.kind, library.name, filesOf(connection));
    return whoOf(kind, '', fileKind ? (libraryFile ? [libraryFile.name] : []) : kind === 'playlistfiles' ? playlistFiles.map((f) => f.name) : []);
  });

  // Stops a sign-in that waits (Plex, Quick Connect, iBroadcast), so it cannot write on another face.
  function stopWaiting() {
    work?.abort();
    work = null;
  }

  // A tab opened inside the click itself, which browsers allow; it is pointed at the sign-in page once that is
  // known. A tab opened after a wait for the server can be blocked. Null when the browser refused it.
  function blankTab(): WindowProxy | null {
    const tab = window.open('', '_blank');
    if (tab) tab.opener = null;
    return tab;
  }

  function choose(k: SourceKind) {
    stopWaiting();
    kind = k;
    error = note = '';
    libraryFile = null;
    playlistFiles = [];
    musicFolder = [];
    plexChoices = [];
    ibroadcastCode = null;
    face = 'connect';
  }

  function fail(caught: unknown) {
    error = text(
      caught instanceof SignInFailed || caught instanceof SignInExpired ? 'Migration_SignInFailed'
      : caught instanceof ServerBlocked ? 'Migration_ServerBlocked'
      : fileKind || kind === 'playlistfiles' ? 'Migration_FileUnreadable'
      : 'Migration_ServerUnreachable',
    );
  }

  function serverAddress(): string | null {
    let value = address.trim();
    if (value && !value.includes('://')) value = 'http://' + value;
    try {
      new URL(value);
    } catch {
      error = text('Migration_ServerUnreachable');
      return null;
    }
    if (reachable(value) === 'blocked') {
      error = text('Migration_ServerBlocked');
      return null;
    }
    return value;
  }

  async function pickMusicFolder() {
    try {
      if (chooseFolder) musicFolder = await pickedFromHandles([await chooseFolder.call(window)]);
    } catch (caught) {
      if (!(caught instanceof DOMException && caught.name === 'AbortError')) fail(caught);
    }
  }

  // next is the server connection, or null for a file: the file connection is made from what was read.
  async function read(next: Connection | null, reader: () => Promise<SourceLibrary>) {
    error = '';
    found = 0;
    counting = next !== null;
    face = 'reading';
    try {
      const lib = await reader();
      library = lib;
      connection = next ?? {
        kind: lib.kind as 'musicbee' | 'itunes' | 'playlistfiles',
        picked: matchPicked(lib, musicFolder),
        files: lib.kind === 'playlistfiles' ? playlistFiles.map((f) => f.name) : libraryFile ? [libraryFile.name] : [],
      };
      space = await cloudSpace();
      pastRun = await unfinishedImport(lib);
      others = await otherImports(lib);
      face = 'summary';
    } catch (caught) {
      face = 'connect';
      fail(caught);
    }
  }

  async function readFile() {
    if (fileKind && libraryFile && musicFolder.length > 0) {
      const xml = await libraryFile.text();
      await read(null, () => readITunesLibrary(xml, kind as 'musicbee' | 'itunes'));
    } else if (kind === 'playlistfiles' && playlistFiles.length > 0 && musicFolder.length > 0) {
      // Playlist files name paths a page cannot open; the music folder picked with them is where the tracks are.
      const files = await Promise.all(playlistFiles.map(async (f) => ({ path: '/' + (f.webkitRelativePath || f.name), bytes: new Uint8Array(await f.arrayBuffer()) })));
      await read(null, async () => readPlaylistFiles(files));
    }
  }

  async function signIn() {
    const server = serverAddress();
    if (!server) return;
    try {
      const next: Connection = kind === 'jellyfin'
        ? { kind: 'jellyfin', session: await jellyfinWithPassword(fetcher, server, jellyfinDevice(), user.trim(), password) }
        : { kind: 'navidrome', login: { server, user: user.trim(), password } };
      if (next.kind === 'navidrome') await subsonicCheck(fetcher, next.login);
      await read(next, () => serverFor(next)!.read((n) => (found = n)));
    } catch (caught) {
      fail(caught);
    }
  }

  async function quickConnect() {
    const server = serverAddress();
    if (!server) return;
    stopWaiting();
    const stop = (work = new AbortController());
    try {
      const { code, secret } = await startQuickConnect(fetcher, server, jellyfinDevice());
      if (stop.signal.aborted) return;
      note = text('Migration_QuickConnectCode', code);
      while (!stop.signal.aborted) {
        await new Promise((done) => setTimeout(done, 3000));
        const session = await finishQuickConnect(fetcher, server, jellyfinDevice(), secret);
        if (session && !stop.signal.aborted) {
          const next: Connection = { kind: 'jellyfin', session };
          await read(next, () => serverFor(next)!.read((n) => (found = n)));
          return;
        }
      }
    } catch (caught) {
      if (!stop.signal.aborted) fail(caught);
    }
  }

  async function plexSignIn() {
    stopWaiting();
    const stop = (work = new AbortController());
    const tab = blankTab();
    try {
      const pin = await plexStart(fetcher, plexClient());
      if (stop.signal.aborted) {
        tab?.close();
        return;
      }
      if (tab) tab.location.href = pin.authPage;
      note = text('Migration_PlexWaiting');
      let token: string | null = null;
      while (!token && !stop.signal.aborted) {
        await new Promise((done) => setTimeout(done, 2000));
        token = await plexFinish(fetcher, plexClient(), pin);
      }
      if (!token || stop.signal.aborted) return;
      note = '';
      plexChoices = await plexServers(fetcher, plexClient(), token);
      if (plexChoices.length === 0) error = text('Migration_PlexNoServer');
      else if (plexChoices.length === 1) await plexConnect(plexChoices[0]!);
    } catch (caught) {
      tab?.close();
      if (!stop.signal.aborted) fail(caught);
    }
  }

  // Signs in to iBroadcast with a device code: opens iBroadcast's page with the code filled in, shows the code, and
  // waits for the approval (ibroadcastApproval). A code that runs out is replaced by a new one without opening
  // another tab; while a code waits, the button opens its page again. Back and choosing another app stop it.
  async function ibroadcastSignIn() {
    if (ibroadcastCode && ibroadcastCode.expiresAt > Date.now()) {
      window.open(ibroadcastCode.page, '_blank', 'noopener');
      return;
    }
    stopWaiting();
    const stop = (work = new AbortController());
    const tab = blankTab();
    let first = true;
    try {
      const grant = await ibroadcastApproval(fetcher, stop.signal, (code) => {
        ibroadcastCode = code;
        note = text('Migration_IBroadcastWaiting', code.userCode);
        if (first && tab) tab.location.href = code.page;
        first = false;
      });
      if (!grant || stop.signal.aborted) return;
      ibroadcastCode = null;
      note = '';
      const session = new IBroadcastSession(fetcher, grant);
      const next: Connection = { kind: 'ibroadcast', session, account: await ibroadcastAccount(fetcher, session) };
      if (stop.signal.aborted) return;
      await read(next, () => serverFor(next)!.read((n) => (found = n)));
    } catch (caught) {
      tab?.close();
      if (stop.signal.aborted) return;
      ibroadcastCode = null;
      note = '';
      fail(caught);
    }
  }

  async function plexConnect(server: PlexServerChoice) {
    // A web page can only reach an https connection.
    const at = await plexPickConnection(fetcher, { ...server, connections: server.connections.filter((c) => c.startsWith('https:')) });
    if (!at) {
      error = text('Migration_PlexNoServer');
      return;
    }
    const next: Connection = { kind: 'plex', server, connection: at };
    await read(next, () => serverFor(next)!.read((n) => (found = n)));
  }

  function start(how: 'continue' | 'startover') {
    if (!library || !connection) return;
    face = 'run';
    void startMigration(library, connection, labelOf(library), how, []);
  }

  function continueRun() {
    if (!migrating.library || !migrating.connection) return;
    if (migrating.end === 'signin') {
      choose(migrating.library.kind);
      return;
    }
    void startMigration(migrating.library, migrating.connection, migrating.label, 'continue', []);
  }

  function retry() {
    if (!migrating.library || !migrating.connection || !migrating.report) return;
    void startMigration(migrating.library, migrating.connection, migrating.label, 'continue', migrating.report.notImported.map((n) => n.sourceId));
  }

  function close() {
    work?.abort();
    onClose();
  }

  // The report counts as seen once it is on screen.
  $effect(() => {
    if (face === 'run' && migrating.end === 'finished' && migrating.report) migrating.reportSeen = true;
  });

  // A count as people read it, with the separators of the browser's language ("24,993").
  const count = (n: number) => n.toLocaleString();
  const tracks = (n: number) => (n === 1 ? text('Migration_TrackCountOne') : text('Migration_TrackCount', count(n)));
  const playlistsCount = (n: number) => (n === 1 ? text('Migration_SummaryPlaylistsOne') : text('Migration_SummaryPlaylists', count(n)));

  // ── the summary ──

  const summary = $derived(library ? summaryOf(library) : null);
  const facts = $derived(library ? libraryFacts(library) : null);

  // The size of the library in big numbers.
  const hero = $derived.by(() => {
    const cells: { value: string; caption: string }[] = [];
    if (!facts) return cells;
    if (facts.tracks > 0) cells.push({ value: count(facts.tracks), caption: text('Migration_StatTracks') });
    if (facts.albums > 0) cells.push({ value: count(facts.albums), caption: text('Migration_StatAlbums') });
    if (facts.artists > 0) cells.push({ value: count(facts.artists), caption: text('Migration_StatArtists') });
    if (facts.seconds >= 3600) cells.push({ value: count(Math.round(facts.seconds / 3600)), caption: text('Migration_StatHours') });
    else if (facts.seconds >= 60) cells.push({ value: count(Math.round(facts.seconds / 60)), caption: text('Migration_StatMinutes') });
    if (facts.bytes > 0) cells.push({ value: size(facts.bytes), caption: facts.formats.join(', ') });
    return cells;
  });

  // What comes along with the tracks, two to a row.
  const along = $derived.by(() => {
    const items: { glyph: string; value: string; label: string }[] = [];
    if (!facts) return items;
    if (facts.rated > 0) items.push({ glyph: icons.star, value: count(facts.rated), label: text('Migration_StatRatings') });
    if (facts.favourites > 0) items.push({ glyph: icons.heart, value: count(facts.favourites), label: text('Migration_StatFavourites') });
    if (facts.plays > 0) items.push({ glyph: icons.play, value: count(facts.plays), label: text('Migration_StatPlays') });
    if (facts.lastPlayed > 0) items.push({ glyph: icons.clock, value: count(facts.lastPlayed), label: text('Migration_StatLastPlayed') });
    if (facts.playlists > 0) items.push({ glyph: icons.list, value: count(facts.playlists), label: text('Migration_StatPlaylists') });
    if (facts.added > 0) items.push({ glyph: icons.plus, value: count(facts.added), label: text('Migration_StatAdded') });
    return items;
  });

  // The artists played most, or with the most tracks when the library has no plays, each against the first.
  const artists = $derived.by(() => {
    if (!facts) return [];
    const valueOf = (a: { plays: number; tracks: number }) => (facts.topByPlays ? a.plays : a.tracks);
    const most = Math.max(1, ...facts.topArtists.map(valueOf));
    return facts.topArtists.map((a) => ({ name: a.name, value: valueOf(a), part: valueOf(a) / most }));
  });

  // The playlists in their folders, folders open, up to PLAYLIST_ROWS rows; the playlists past that are counted.
  const PLAYLIST_ROWS = 8;
  const playlistTree = $derived.by(() => {
    const rows: { glyph: string; name: string; folder: boolean; smart: boolean; count: string; depth: number }[] = [];
    if (!facts) return { rows, more: 0 };
    let listed = 0;
    const walk = (folder: PlaylistFolder, depth: number) => {
      for (const inner of folder.folders) {
        if (rows.length >= PLAYLIST_ROWS) return;
        rows.push({ glyph: icons.folder, name: inner.name, folder: true, smart: false, count: playlistsCount(inner.count), depth });
        walk(inner, depth + 1);
      }
      for (const playlist of folder.playlists) {
        if (rows.length >= PLAYLIST_ROWS) return;
        rows.push({ glyph: playlist.smart ? icons.magic : icons.list, name: playlist.name, folder: false, smart: playlist.smart, count: count(playlist.trackIds.length), depth });
        listed++;
      }
    };
    walk(facts.playlistFolders, 0);
    return { rows, more: facts.playlists - listed };
  });

  // A column for each decade from the first to the last with music, as tall as its share of the busiest one.
  const DECADE_TALLEST = 62;
  const decades = $derived.by(() => {
    if (!facts) return [];
    const most = Math.max(1, ...facts.decades.map((d) => d.tracks));
    return facts.decades.map((d) => ({ label: text('Migration_Decade', String(d.decade % 100).padStart(2, '0')), height: (DECADE_TALLEST * d.tracks) / most }));
  });

  const spaceLine = $derived.by(() => {
    if (!summary || !space || space.unlimited) return '';
    const free = Math.max(0, space.quota - space.used);
    return text(free >= summary.aboutBytesNeeded ? 'Migration_SpaceCloud' : 'Migration_SpaceCloudShort', size(summary.aboutBytesNeeded), size(free));
  });

  // ── the run ──

  const progress = $derived(migrating.progress);
  const done = $derived(progress ? progress.counts.imported + progress.counts.alreadyInRpm + progress.counts.notImported : 0);
  const part = $derived.by(() => {
    if (!progress) return 0;
    const share = progress.bytesTotal > 0 ? progress.bytesDone / progress.bytesTotal : progress.counts.found > 0 ? done / progress.counts.found : 0;
    return Math.min(1, Math.max(0, share));
  });
  const timeLeft = (secondsLeft: number) => {
    if (secondsLeft < 60) return text('Migration_ProgressUnderAMinute');
    const minutes = Math.round(secondsLeft / 60);
    return text('Migration_ProgressTimeLeft', minutes < 60 ? text('Stats_Minutes', minutes) : text('Stats_HoursMinutes', Math.floor(minutes / 60), minutes % 60));
  };
  const stopped = $derived(
    migrating.end === 'signin' ? text('Migration_StoppedSignIn')
      : migrating.end === 'cloudfull' ? text('Migration_StoppedCloudFull')
      : migrating.end === 'failed' ? text('Migration_StoppedError')
      : text('Migration_Paused'),
  );

  // The album being imported, and its cover once its first track is in rpm, because the cover is read from there.
  const album = $derived(progress?.album && progress.album.tracks.length > 0 ? progress.album : null);
  const albumCover = $derived(album && progress ? (progress.landed.find((l) => l.title === album.title && l.artist === album.artist) ?? null) : null);
  const albumLine = $derived(
    !album ? ''
      : album.artist && album.year > 0 ? text('Migration_ArtistAndYear', album.artist, String(album.year))
      : album.artist || (album.year > 0 ? String(album.year) : ''),
  );
  // The rows around the one being worked on, so it stays in view in a long album.
  const ALBUM_ROWS = 7;
  const albumRows = $derived.by(() => {
    if (!album) return [];
    const working = Math.max(0, album.tracks.findIndex((t) => t.state === 'working'));
    const first = Math.min(Math.max(0, working - 3), Math.max(0, album.tracks.length - ALBUM_ROWS));
    return album.tracks.slice(first, first + ALBUM_ROWS);
  });
  const handled = $derived(album ? album.tracks.filter((t) => t.state === 'done' || t.state === 'already' || t.state === 'notimported').length : 0);
  const stateGlyph = (state: AlbumTrackNow['state']) =>
    state === 'done' || state === 'already' ? icons.check
      : state === 'notimported' ? icons.close
      : state === 'working' ? icons.arrowUp
      : icons.dot;

  // The wall: the albums in rpm, newest first, as squares WALL_COLUMNS to a row, as many rows as fit.
  const WALL_COLUMNS = 7;
  const WALL_GAP = 7;
  let wallWidth = $state(0);
  let wallHeight = $state(0);
  const wallEdge = $derived(Math.max(0, Math.floor((wallWidth - WALL_GAP * (WALL_COLUMNS - 1)) / WALL_COLUMNS)));
  const wallCells = $derived(wallEdge > 0 ? Math.min(LANDED_SHOWN, WALL_COLUMNS * Math.max(1, Math.floor((wallHeight + WALL_GAP) / (wallEdge + WALL_GAP)))) : 0);
  const wall = $derived((progress?.landed ?? []).slice(0, wallCells));

  // A cover reaches the store a little after its album lands. While the run is on screen the store's list is
  // read again now and then, and the squares still empty ask again; the report asks once more for the last
  // ones. Squares that show a cover do not ask, so a list read again costs nothing when all covers are shown.
  const COVER_REREAD_MS = 10_000;
  let coverEpoch = $state(0);
  function rereadCovers() {
    covers.reread();
    coverEpoch++;
  }
  $effect(() => {
    if (face !== 'run' || !migrating.running) return;
    const timer = setInterval(rereadCovers, COVER_REREAD_MS);
    return () => clearInterval(timer);
  });
  $effect(() => {
    if (face === 'run' && migrating.report) untrack(rereadCovers);
  });

  const still = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

  // ── the report ──

  // The lists of the report show this many lines; the rest is counted.
  const SHOWN = 500;
  const MOSAIC_COLUMNS = 16;
  // The columns from this one on fade out, so the row reads as a part of a longer one.
  const MOSAIC_FADE = 11;
  const report = $derived(migrating.end === 'finished' ? migrating.report : null);
  const reportCounts = $derived.by(() => {
    if (!report) return '';
    const parts: string[] = [];
    if (report.counts.imported > 0) parts.push(text('Migration_CountImported', count(report.counts.imported)));
    if (report.counts.alreadyInRpm > 0) parts.push(text('Migration_CountAlready', count(report.counts.alreadyInRpm)));
    if (report.counts.notImported > 0) parts.push(text('Migration_CountNotImported', count(report.counts.notImported)));
    return parts.join(' · ');
  });
  const came = $derived.by(() => {
    const boxes: { value: string; label: string }[] = [];
    if (!report) return boxes;
    if (report.cameAlong.rated > 0) boxes.push({ value: count(report.cameAlong.rated), label: text('Migration_StatRatings') });
    if (report.cameAlong.favourites > 0) boxes.push({ value: count(report.cameAlong.favourites), label: text('Migration_StatFavourites') });
    if (report.cameAlong.plays > 0) boxes.push({ value: count(report.cameAlong.plays), label: text('Migration_StatPlays') });
    if (report.playlists.length > 0) boxes.push({ value: count(report.playlists.length), label: text('Migration_StatPlaylistsAdded') });
    return boxes;
  });
  const playlistNotes = $derived(
    (report?.playlists ?? [])
      .filter((p) => p.unmatched > 0 || p.wasSmart)
      .map((p) =>
        p.wasSmart && p.unmatched === 0 ? text('Migration_ReportSmart', p.name)
          : p.unmatched === 1 ? text('Migration_ReportPlaylistUnmatchedOne', p.name)
          : text('Migration_ReportPlaylistUnmatched', p.name, count(p.unmatched)),
      ),
  );
</script>

{#snippet logo()}
  {#if look}<BrandMark mark={look.mark} size={56} />{/if}
{/snippet}

{#snippet kicker(key: string)}
  <h4 class="kicker">{text(key)}</h4>
{/snippet}

<!-- What the single button below it is for. Once the sign-in has started, note says what to do next. -->
{#snippet signInFirst()}
  {#if !note && plexChoices.length === 0}<p class="line">{text('Migration_SignInFirst', sourceName(kind))}</p>{/if}
{/snippet}

{#snippet keepsRow(lib: SourceLibrary)}
  <p class="keeps"><span class="tick"><i class="icon">{icons.check}</i></span><span>{keeps(lib)}</span></p>
{/snippet}

{#snippet more(left: number)}
  {#if left > 0}<p class="quiet">{text('Migration_ReportMore', count(left))}</p>{/if}
{/snippet}

{#snippet section(key: string, number: string, opened: boolean, body: Snippet)}
  <details class="section" open={opened}>
    <summary><i class="icon arrow">{icons.forward}</i><span class="name">{text(key)}</span><span class="number">{number}</span></summary>
    {@render body()}
  </details>
{/snippet}

<Window
  title={shownKind ? sourceName(shownKind) : text('Migration_Title')}
  glyph={shownKind ? undefined : icons.swap}
  tint={look ? headOf(look) : undefined}
  mark={look ? logo : undefined}
  minWidth={560}
  maxWidth={980}
  openWidth={860}
  minHeight={480}
  openHeight={700}
  onClose={close}
>
  {#snippet trailing()}
    <div class="who">
      {#if who[0]}<b>{who[0]}</b>{/if}
      {#if who[1]}<span>{who[1]}</span>{/if}
    </div>
  {/snippet}

  <div class="migration" style={accent}>
    {#if face === 'apps'}
      {#each open as record (record.key)}
        {@const counts = MigrationRecord.countsOf(record)}
        {@const handledNow = counts.imported + counts.alreadyInRpm + counts.notImported}
        <div class="resume">
          <BrandMark mark={lookOf(record.kind).mark} size={36} />
          <div class="resume-text">
            <strong>{text('Migration_ContinueImport', record.name || sourceName(record.kind))}</strong>
            <span class="quiet">{text('Migration_TracksOf', count(handledNow), count(counts.found))}</span>
            <span class="meter small"><span style:width="{counts.found > 0 ? (100 * handledNow) / counts.found : 0}%"></span></span>
          </div>
          <button class="glass-button" title={text('Migration_ForgetHint')} onclick={() => forget(record)}>{text('Migration_Forget')}</button>
          <button class="glass-button primary" onclick={() => choose(record.kind)}>{text('Migration_Continue')}</button>
        </div>
      {/each}
      {#each GROUPS as group (group.kicker)}
        <section class="group">
          {@render kicker(group.kicker)}
          <div class="tiles">
            {#each group.sources as source (source.kind)}
              <button class="tile" onclick={() => choose(source.kind)}>
                <BrandMark mark={lookOf(source.kind).mark} size={44} />
                <span class="tile-text"><strong>{text(source.name)}</strong><span>{text(source.carries)}</span></span>
              </button>
            {/each}
          </div>
        </section>
      {/each}
    {:else if face === 'connect'}
      <div class="connect">
        {#if fileKind || kind === 'playlistfiles'}
          <p class="line">{text(kind === 'musicbee' ? 'Migration_HowMusicBee' : kind === 'itunes' ? 'Migration_HowITunes' : 'Migration_HowPlaylistFiles')}</p>
          <div class="row">
            {#if fileKind}
              <label class="glass-button">{text('Migration_ChooseFile')}<input type="file" accept=".xml" hidden onchange={(e) => (libraryFile = (e.currentTarget as HTMLInputElement).files?.[0] ?? null)} /></label>
              {#if libraryFile}<span class="soft clip">{libraryFile.name}</span>{/if}
            {:else}
              <label class="glass-button">{text('Migration_ChoosePlaylists')}<input type="file" multiple accept=".m3u,.m3u8,.pls" hidden onchange={(e) => (playlistFiles = [...((e.currentTarget as HTMLInputElement).files ?? [])])} /></label>
              {#if playlistFiles.length}<span class="soft clip">{playlistFiles.map((f) => f.name).join(', ')}</span>{/if}
            {/if}
          </div>
          <p class="quiet">{text('Migration_MusicFolderHint')}</p>
          <div class="row">
            {#if chooseFolder}
              <button class="glass-button" onclick={pickMusicFolder}>{text('Migration_ChooseMusicFolder')}</button>
            {:else}
              <label class="glass-button">{text('Migration_ChooseMusicFolder')}<input type="file" webkitdirectory hidden onchange={(e) => (musicFolder = pickedFromInput((e.currentTarget as HTMLInputElement).files!))} /></label>
            {/if}
            {#if musicFolder.length}<span class="soft">{count(musicFolder.length)}</span>{/if}
          </div>
        {:else if serverKind}
          <!-- "field" is the app's style for an input box (base.css); the label around it is "labelled". -->
          <label class="labelled">{text('Migration_ServerAddress')}<input class="field" type="url" bind:value={address} autocomplete="url" /></label>
          <label class="labelled">{text('Migration_UserName')}<input class="field" type="text" bind:value={user} autocomplete="username" /></label>
          <label class="labelled">{text('Migration_Password')}<input class="field" type="password" bind:value={password} autocomplete="current-password" /></label>
          {#if kind === 'jellyfin'}<div><button class="glass-button" onclick={quickConnect}>{text('Migration_QuickConnect')}</button></div>{/if}
        {:else if kind === 'ibroadcast'}
          {@render signInFirst()}
          <div><button class="glass-button" onclick={ibroadcastSignIn}>{text(ibroadcastCode ? 'Migration_IBroadcastOpenAgain' : 'Migration_IBroadcastSignIn')}</button></div>
        {:else}
          {@render signInFirst()}
          <div><button class="glass-button" onclick={plexSignIn}>{text('Migration_PlexSignIn')}</button></div>
          {#if plexChoices.length > 1}
            <label class="labelled">{text('Migration_PlexServer')}
              <select class="field" bind:value={plexPick}>{#each plexChoices as server, index (server.machineId)}<option value={index}>{server.name}</option>{/each}</select>
            </label>
          {/if}
        {/if}
        {#if note}<p class="soft">{note}</p>{/if}
        {#if error}<p class="warn" role="alert">{error}</p>{/if}
      </div>
    {:else if face === 'reading'}
      <div class="reading">
        <div class="disc">
          <RecordSpinner size={104} />
          <span class="on-disc">{@render logo()}</span>
        </div>
        {#if counting}
          <b class="found">{count(found)}</b>
          <span class="quiet">{text('Migration_TracksFound')}</span>
        {:else}
          <span class="quiet">{text('Migration_StageReading')}</span>
        {/if}
      </div>
    {:else if face === 'summary' && library && summary && facts}
      {#if pastRun}<p class="warn">{text('Migration_UnfinishedNote', count(pastRun.imported + pastRun.alreadyInRpm + pastRun.notImported), count(pastRun.found))}</p>{/if}

      {#if hero.length}
        <div class="card hero">
          {#each hero as cell, index (cell.caption)}
            <div class="hero-cell" class:first={index === 0}><b>{cell.value}</b><span>{cell.caption}</span></div>
          {/each}
        </div>
      {/if}

      <div class="columns">
        <div class="column">
          {#if along.length}
            <div class="card">
              {@render kicker('Migration_AlsoImported')}
              <div class="along">
                {#each along as item (item.label)}
                  <span class="along-item"><i class="icon">{item.glyph}</i><b>{item.value}</b> {item.label}</span>
                {/each}
              </div>
            </div>
          {/if}
          {#if artists.length}
            <div class="card">
              {@render kicker(facts.topByPlays ? 'Migration_MostPlayed' : 'Migration_MostTracks')}
              {#each artists as artist, index (artist.name)}
                <div class="artist">
                  <span class="artist-name"><span class="clip">{artist.name}</span><span class="bar grow-x" style:width="{artist.part * 100}%" style:animation-delay="{index * 80}ms"></span></span>
                  <span class="number">{count(artist.value)}</span>
                </div>
              {/each}
            </div>
          {/if}
        </div>
        <div class="column">
          {#if facts.playlists > 0}
            <div class="card">
              {@render kicker('Migration_StatPlaylists')}
              {#each playlistTree.rows as row, index (index)}
                <div class="playlist" class:striped={index % 2 === 0} style:padding-left="{6 + row.depth * 20}px">
                  <i class="icon">{row.glyph}</i>
                  <span class="clip" class:folder={row.folder}>{row.name}</span>
                  {#if row.smart}<span class="chip">{text('Migration_Smart')}</span>{/if}
                  <span class="number">{row.count}</span>
                </div>
              {/each}
              {@render more(playlistTree.more)}
              {#if library.playlists.some((p) => p.smart)}<p class="quiet">{text('Migration_SmartNote')}</p>{/if}
            </div>
          {/if}
          {#if decades.length}
            <div class="card">
              {@render kicker('Migration_ByDecade')}
              <div class="decades">
                {#each decades as decade, index (decade.label)}
                  <div class="decade">
                    <span class="column-bar grow-y" style:height="{decade.height}px" style:animation-delay="{index * 50}ms"></span>
                    <span class="decade-label">{decade.label}</span>
                  </div>
                {/each}
              </div>
            </div>
          {/if}
        </div>
      </div>

      {#if summary.aboutAlreadyInRpm > 0 || spaceLine}
        <div class="card space">
          {#if summary.aboutAlreadyInRpm > 0}<span class="line">{text('Migration_SummaryAlready', count(summary.aboutAlreadyInRpm))}</span>{/if}
          {#if spaceLine}<span class="quiet">{spaceLine}</span>{/if}
        </div>
      {/if}

      <div class="notes">
        {#if library.skipped.length}<p class="quiet">{text(library.kind === 'ibroadcast' ? 'Migration_SummarySkippedIBroadcast' : 'Migration_SummarySkipped', count(library.skipped.length))}</p>{/if}
        {#if others.length}<p class="quiet">{text('Migration_SummaryOtherImports', others.join(', '))}</p>{/if}
        {#if connection?.kind === 'ibroadcast' && !connection.account.premium}<p class="warn">{text('Migration_IBroadcastFree')}</p>{/if}
        {#if library.kind === 'ibroadcast'}<p class="quiet">{text('Migration_IBroadcastNotCarried')}</p>{/if}
      </div>
      {@render keepsRow(library)}
    {:else if face === 'run' && report}
      <div class="arrive">
        {#if look}<BrandMark mark={look.mark} size={52} />{/if}
        <svg class="dashes" width="70" height="2" aria-hidden="true"><line x1="0" y1="1" x2="70" y2="1" /></svg>
        <!-- A record, where the tracks are now. -->
        <svg class="record" viewBox="0 0 52 52" width="52" height="52" aria-hidden="true">
          <circle cx="26" cy="26" r="26" fill="#111" />
          {#each [22, 18, 14] as radius (radius)}<circle cx="26" cy="26" r={radius} fill="none" stroke="#262626" />{/each}
          <circle cx="26" cy="26" r="9" fill="#e9e4da" />
          <circle cx="26" cy="26" r="1.5" fill="#111" />
        </svg>
        <div class="arrive-text">
          {#if report.counts.imported + report.counts.alreadyInRpm === 1}
            <h3>{text('Migration_ReportInRpmOne')}</h3>
          {:else}
            <h3>{text('Migration_ReportInRpm', count(report.counts.imported + report.counts.alreadyInRpm))}</h3>
          {/if}
          {#if reportCounts}<p class="soft">{reportCounts}</p>{/if}
        </div>
      </div>

      {#if came.length}
        <div class="came">
          {#each came as box (box.label)}
            <div class="came-box"><b>{box.value}</b><span>{box.label}</span></div>
          {/each}
        </div>
      {/if}

      {#if report.arrived.length}
        <div class="mosaic" style:grid-template-columns="repeat({MOSAIC_COLUMNS}, 1fr)">
          {#each report.arrived as arrived, index (arrived.key)}
            {@const column = index % MOSAIC_COLUMNS}
            <div class="mosaic-cell" style:opacity={column < MOSAIC_FADE ? 1 : 1 - (column - MOSAIC_FADE + 1) / 6}>
              <LandedCover album={arrived} edge={128} epoch={coverEpoch} />
            </div>
          {/each}
        </div>
        {@const moreAlbums = report.cameAlong.albums - report.arrived.length}
        {#if moreAlbums > 0}
          <p class="soft right">{moreAlbums === 1 ? text('Migration_MoreAlbumsOne') : text('Migration_MoreAlbums', count(moreAlbums))}</p>
        {/if}
      {/if}

      {#if report.notImported.length}
        {#snippet notImported()}
          <ul class="list">{#each report!.notImported.slice(0, SHOWN) as item (item.sourceId)}<li>{item.what}: {text(item.reasonKey)}{item.detail ? ` (${item.detail})` : ''}</li>{/each}</ul>
          {@render more(report!.notImported.length - SHOWN)}
        {/snippet}
        {@render section('Migration_ReportNotImported', tracks(report.notImported.length), true, notImported)}
      {/if}
      {#if report.lowerQuality.length}
        {#snippet lowerQuality()}
          <p class="quiet indent">{text('Migration_ReportLowerQualityHint')}</p>
          <ul class="list">{#each report!.lowerQuality.slice(0, SHOWN) as path (path)}<li>{path}</li>{/each}</ul>
          {@render more(report!.lowerQuality.length - SHOWN)}
        {/snippet}
        {@render section('Migration_ReportLowerQuality', tracks(report.lowerQuality.length), false, lowerQuality)}
      {/if}
      {#if playlistNotes.length}
        {#snippet notes()}
          <ul class="list">{#each playlistNotes.slice(0, SHOWN) as line, index (index)}<li>{line}</li>{/each}</ul>
          {@render more(playlistNotes.length - SHOWN)}
        {/snippet}
        {@render section('Migration_PlaylistNotes', playlistsCount(playlistNotes.length), false, notes)}
      {/if}
      {#if report.skipped.length}
        {#snippet skipped()}
          <ul class="list">{#each report!.skipped.slice(0, SHOWN) as item, index (index)}<li>{item.what}: {text(item.reasonKey)}</li>{/each}</ul>
          {@render more(report!.skipped.length - SHOWN)}
        {/snippet}
        {@render section('Migration_ReportSkipped', report.skipped.length === 1 ? text('Migration_ItemCountOne') : text('Migration_ItemCount', count(report.skipped.length)), false, skipped)}
      {/if}
    {:else if face === 'run'}
      <div class="steps">
        <span class="step" class:on={progress?.stage !== 'playlists' && progress?.stage !== 'finishing'}>{text('Migration_StageTracks')}</span>
        <span class="step" class:on={progress?.stage === 'playlists'}>{text('Migration_StagePlaylists')}</span>
        <span class="step" class:on={progress?.stage === 'finishing'}>{text('Migration_StageFinishing')}</span>
        {#if progress?.stage === 'waiting'}<span class="quiet">{text('Migration_StageWaiting')}</span>{/if}
      </div>

      <div class="stage">
        <div class="card now">
          {@render kicker('Migration_Now')}
          {#if album}
            <div class="now-head">
              <span class="now-cover"><LandedCover album={albumCover} edge={256} epoch={coverEpoch} /></span>
              <div class="now-text">
                <b class="now-title">{album.title}</b>
                {#if albumLine}<span class="soft clip">{albumLine}</span>{/if}
                {#if album.tracks.length > 1}<span class="quiet">{text('Migration_TracksOf', count(handled), count(album.tracks.length))}</span>{/if}
              </div>
            </div>
            {#each albumRows as track, index (index)}
              <div class="track {track.state}">
                <i class="icon state">{stateGlyph(track.state)}</i>
                <span class="track-title">
                  <span class="clip">{track.title}</span>
                  {#if track.state === 'already'}<span class="chip">{text('Migration_TrackAlready')}</span>{/if}
                  {#if track.state === 'notimported'}<span class="chip">{text('Migration_ReportNotImported')}</span>{/if}
                  {#if track.state === 'working'}<span class="moving"></span>{/if}
                </span>
                <span class="number">{track.state === 'already' || track.bytes <= 0 ? '' : size(track.bytes)}</span>
              </div>
            {/each}
          {:else}
            <p class="soft">{text(progress?.stage === 'playlists' ? 'Migration_StagePlaylists' : progress?.stage === 'finishing' ? 'Migration_StageFinishing' : progress?.stage === 'waiting' ? 'Migration_StageWaiting' : 'Migration_StageReading')}</p>
          {/if}
        </div>

        <div class="card wall-card">
          {@render kicker('Migration_InRpmNow')}
          <div class="wall" bind:clientWidth={wallWidth} bind:clientHeight={wallHeight}>
            <div class="wall-grid" style:grid-template-columns="repeat({WALL_COLUMNS}, {wallEdge}px)" style:grid-auto-rows="{wallEdge}px">
              {#each wall as landed, index (landed.key)}
                <div class="wall-cell" class:newest={index === 0} animate:flip={{ duration: still ? 0 : 300 }} in:scale={{ start: 0.6, duration: still ? 0 : 350 }}>
                  <LandedCover album={landed} edge={128} epoch={coverEpoch} />
                </div>
              {/each}
            </div>
          </div>
        </div>
      </div>

      <span class="meter"><span style:width="{part * 100}%"></span></span>

      {#if progress}
        <div class="figures">
          <b>{text('Migration_TracksOf', count(done), count(progress.counts.found))}</b>
          {#if progress.bytesTotal > 0}<span class="soft">{text('Migration_SizeOf', size(progress.bytesDone), size(progress.bytesTotal))}</span>{/if}
          {#if progress.timeLeft && migrating.running}<span class="soft">{timeLeft(progress.timeLeft)}</span>{/if}
          <span class="pills">
            {#if progress.counts.imported > 0}<span class="pill"><span class="dot done"></span>{text('Migration_CountImported', count(progress.counts.imported))}</span>{/if}
            {#if progress.counts.alreadyInRpm > 0}<span class="pill"><span class="dot"></span>{text('Migration_CountAlready', count(progress.counts.alreadyInRpm))}</span>{/if}
            {#if progress.counts.notImported > 0}<span class="pill"><span class="dot warn"></span>{text('Migration_CountNotImported', count(progress.counts.notImported))}</span>{/if}
          </span>
        </div>
      {/if}
      {#if !migrating.running && migrating.end}<p class="warn">{stopped}</p>{/if}
      <p class="quiet">{text('Web_ImportKeepOpen')}</p>
      {#if migrating.library}{@render keepsRow(migrating.library)}{/if}
    {/if}
  </div>

  {#snippet leading()}
    {#if face === 'connect' || face === 'summary'}
      <button class="glass-button" onclick={() => { stopWaiting(); face = face === 'summary' ? 'connect' : 'apps'; }}>{text('Migration_Back')}</button>
    {:else if face === 'run' && migrating.running}
      <span class="quiet">{text('Migration_HideNote')}</span>
    {/if}
  {/snippet}

  {#snippet footer()}
    {#if face === 'run' && migrating.running}
      <button class="glass-button" onclick={close}>{text('Migration_Hide')}</button>
      <button class="glass-button" onclick={pauseMigration}>{text('Migration_Pause')}</button>
    {:else if face === 'run' && report}
      {#if report.notImported.length}<button class="glass-button" onclick={retry}>{text('Migration_TryAgain')}</button>{/if}
      <button class="glass-button primary" onclick={close}>{text('Migration_Close')}</button>
    {:else}
      <button class="glass-button" onclick={close}>{text('Migration_Close')}</button>
    {/if}
    {#if face === 'connect' && serverKind}
      <button class="glass-button primary" onclick={signIn}>{text('Migration_SignIn')}</button>
    {:else if face === 'connect' && kind === 'plex' && plexChoices.length > 1}
      <button class="glass-button primary" onclick={() => plexConnect(plexChoices[plexPick]!)}>{text('Migration_Continue')}</button>
    {:else if face === 'connect' && (fileKind || kind === 'playlistfiles')}
      <button class="glass-button primary" disabled={musicFolder.length === 0 || (fileKind ? !libraryFile : playlistFiles.length === 0)} onclick={readFile}>{text('Migration_Continue')}</button>
    {:else if face === 'summary' && pastRun}
      <button class="glass-button" title={text('Migration_StartOverHint')} onclick={() => start('startover')}>{text('Migration_StartOver')}</button>
      <button class="glass-button primary" onclick={() => start('continue')}>{text('Migration_ContinueStopped')}</button>
    {:else if face === 'summary'}
      <button class="glass-button primary" onclick={() => start('continue')}>{text('Migration_Start')}</button>
    {:else if face === 'run' && !migrating.running && migrating.end && migrating.end !== 'finished'}
      <button class="glass-button primary" onclick={continueRun}>{text('Migration_Continue')}</button>
    {/if}
  {/snippet}
</Window>

<style>
  /* The colours of the desktop's MigrationDialog: text, soft and faint whites, green for done, pink for not
     imported. */
  .migration {
    --soft: rgb(255 255 255 / 0.72);
    --faint: rgb(255 255 255 / 0.45);
    --done: #4cd964;
    --warn: #ff8b96;
    display: flex;
    flex-direction: column;
    gap: 12px;
    padding: 4px 0;
    color: rgb(255 255 255 / 0.94);
  }

  p {
    margin: 0;
  }

  .kicker {
    margin: 0 0 8px;
    text-transform: uppercase;
  }

  .line {
    font-size: 13px;
  }

  .soft {
    color: var(--soft);
    font-size: 12.5px;
  }

  .quiet {
    color: var(--faint);
    font-size: 12px;
  }

  .warn {
    color: var(--warn);
    font-size: 12px;
  }

  .right {
    text-align: right;
  }

  .clip {
    overflow: hidden;
    min-width: 0;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .number {
    flex: none;
    margin-left: auto;
    color: var(--faint);
    font-size: 11px;
    font-variant-numeric: tabular-nums;
  }

  .chip {
    flex: none;
    padding: 1px 6px;
    border-radius: 4px;
    background: rgb(255 255 255 / 0.1);
    color: var(--soft);
    font-size: 10px;
  }

  .who {
    display: flex;
    flex-direction: column;
    gap: 2px;
    color: var(--soft, rgb(255 255 255 / 0.72));
    font-size: 12px;
    line-height: 1.35;
  }

  /* Two lines at most each, so a long line still fits the band on a phone. */
  .who b,
  .who span {
    display: -webkit-box;
    overflow: hidden;
    overflow-wrap: anywhere;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
  }

  .who b {
    color: rgb(255 255 255 / 0.94);
    font-size: 13px;
  }

  /* ── the list of apps ── */

  .resume {
    display: flex;
    gap: 12px;
    align-items: center;
    padding: 10px 12px;
    border: 1px solid rgb(255 255 255 / 0.1);
    border-radius: 10px;
    background: rgb(255 255 255 / 0.05);
  }

  .resume-text {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }

  .resume-text strong {
    overflow: hidden;
    font-size: 13.5px;
    font-weight: 600;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .tiles {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 10px;
  }

  @media (max-width: 640px) {
    .tiles {
      grid-template-columns: 1fr;
    }
  }

  /* A source tile: the logo, the name and what the app carries, on muted glass, with the buttons' own wash
     under the pointer. */
  .tile {
    display: flex;
    gap: 12px;
    align-items: center;
    min-height: 68px;
    padding: 12px;
    border: 1px solid rgb(255 255 255 / 0.1);
    border-radius: 10px;
    background: rgb(255 255 255 / 0.05);
    color: inherit;
    font: inherit;
    text-align: left;
    cursor: pointer;
  }

  @media (hover: hover) {
    .tile:hover {
      background: rgb(255 255 255 / 0.094);
    }
  }

  .tile:active {
    background: rgb(255 255 255 / 0.157);
  }

  .tile-text {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }

  .tile-text strong {
    overflow: hidden;
    font-size: 14px;
    font-weight: 600;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .tile-text span {
    color: var(--faint);
    font-size: 11px;
  }

  /* ── connect ── */

  .connect {
    display: flex;
    flex-direction: column;
    gap: 10px;
    max-width: 560px;
  }

  .row {
    display: flex;
    flex-wrap: wrap;
    gap: 10px;
    align-items: center;
  }

  .row .clip {
    max-width: 380px;
  }

  .labelled {
    display: flex;
    flex-direction: column;
    gap: 4px;
    color: var(--soft);
    font-size: 12px;
  }

  /* ── reading ── */

  .reading {
    display: flex;
    flex-direction: column;
    gap: 6px;
    align-items: center;
    padding: 24px 0 8px;
  }

  .disc {
    position: relative;
    display: grid;
    place-items: center;
    width: 104px;
    height: 104px;
  }

  .on-disc {
    position: absolute;
    inset: 0;
    display: grid;
    place-items: center;
  }

  .found {
    margin-top: 8px;
    font-size: 34px;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
  }

  /* ── the summary ── */

  .card {
    padding: 12px 14px;
    border: 1px solid rgb(255 255 255 / 0.06);
    border-radius: 12px;
    background: rgb(0 0 0 / 0.22);
  }

  .hero {
    display: flex;
    padding: 14px 4px;
  }

  .hero-cell {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-width: 0;
    padding: 0 14px;
    border-left: 1px solid rgb(255 255 255 / 0.12);
  }

  .hero-cell.first {
    border-left: 0;
  }

  .hero-cell b {
    overflow: hidden;
    color: rgb(255 255 255 / 0.94);
    font-size: 28px;
    font-weight: 700;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .hero-cell.first b {
    color: #fff;
  }

  .hero-cell span {
    color: var(--faint);
    font-size: 11.5px;
  }

  .columns {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 12px;
    align-items: start;
  }

  @media (max-width: 640px) {
    .columns {
      grid-template-columns: 1fr;
    }

    /* Five numbers do not fit in one row: three to a row, each row starting without a rule. */
    .hero {
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      row-gap: 12px;
    }

    .hero-cell:nth-child(3n + 1) {
      border-left: 0;
    }

    .hero-cell b {
      font-size: 24px;
    }
  }

  .column {
    display: flex;
    flex-direction: column;
    gap: 12px;
    min-width: 0;
  }

  .along {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 6px 12px;
  }

  .along-item {
    overflow: hidden;
    color: var(--soft);
    font-size: 12.5px;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .along-item .icon {
    display: inline-block;
    width: 16px;
    margin-right: 6px;
    color: var(--faint);
    font-size: 11px;
  }

  .along-item b {
    color: rgb(255 255 255 / 0.94);
    font-size: 15px;
    font-weight: 600;
  }

  .artist {
    display: flex;
    gap: 10px;
    align-items: center;
    height: 30px;
  }

  .artist-name {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: 3px;
    min-width: 0;
    font-size: 12.5px;
  }

  .bar {
    display: block;
    height: 3px;
    border-radius: 2px;
    background: rgb(255 255 255 / 0.8);
  }

  .artist .number {
    width: 64px;
    text-align: right;
  }

  .playlist {
    display: flex;
    gap: 8px;
    align-items: center;
    height: 26px;
    padding-right: 6px;
    border-radius: 6px;
    font-size: 12.5px;
  }

  .playlist.striped {
    background: rgb(255 255 255 / 0.03);
  }

  .playlist .icon {
    flex: none;
    width: 14px;
    color: var(--faint);
    font-size: 11px;
  }

  .playlist .folder {
    font-weight: 600;
  }

  .card .quiet {
    margin-top: 6px;
  }

  .decades {
    display: flex;
    gap: 8px;
    height: 86px;
  }

  .decade {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: 4px;
    justify-content: flex-end;
    align-items: stretch;
    min-width: 0;
  }

  .column-bar {
    display: block;
    border-radius: 3px 3px 0 0;
    background: rgb(255 255 255 / 0.55);
  }

  .decade-label {
    color: var(--faint);
    font-size: 10.5px;
    text-align: center;
  }

  .space {
    display: flex;
    flex-wrap: wrap;
    gap: 6px 12px;
    justify-content: space-between;
    align-items: baseline;
  }

  .notes {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .keeps {
    display: flex;
    gap: 8px;
    align-items: flex-start;
    color: var(--soft);
    font-size: 12.5px;
  }

  .tick {
    display: grid;
    flex: none;
    place-items: center;
    width: 18px;
    height: 18px;
    border-radius: 50%;
    background: rgb(255 255 255 / 0.12);
    color: var(--done);
    font-size: 9px;
  }

  /* Bars grow from nothing when the summary opens, one after the other. */
  .grow-x {
    transform-origin: left;
    animation: grow-x 500ms cubic-bezier(0.2, 0.8, 0.2, 1) both;
  }

  .grow-y {
    transform-origin: bottom;
    animation: grow-y 500ms cubic-bezier(0.2, 0.8, 0.2, 1) both;
  }

  @keyframes grow-x {
    from {
      transform: scaleX(0);
    }
  }

  @keyframes grow-y {
    from {
      transform: scaleY(0);
    }
  }

  /* ── the run ── */

  .steps {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    align-items: center;
  }

  .step {
    padding: 4px 12px;
    border-radius: 6px;
    background: rgb(255 255 255 / 0.06);
    color: var(--faint);
    font-size: 12px;
  }

  .step.on {
    background: var(--selected, rgb(255 255 255 / 0.16));
    color: rgb(255 255 255 / 0.94);
  }

  .stage {
    display: grid;
    grid-template-columns: 300px 1fr;
    gap: 12px;
    height: 316px;
  }

  @media (max-width: 640px) {
    .stage {
      grid-template-columns: 1fr;
      height: auto;
    }

    .wall-card {
      height: 220px;
    }
  }

  .now {
    overflow: hidden;
  }

  .now-head {
    display: flex;
    gap: 12px;
    align-items: flex-end;
    margin-bottom: 8px;
  }

  .now-cover {
    flex: none;
    width: 96px;
    height: 96px;
    border-radius: 6px;
  }

  .now-text {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }

  .now-title {
    display: -webkit-box;
    overflow: hidden;
    font-size: 16px;
    font-weight: 600;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
  }

  .track {
    display: flex;
    gap: 8px;
    align-items: center;
    height: 22px;
    font-size: 12px;
  }

  .track .state {
    flex: none;
    width: 18px;
    font-size: 10px;
    text-align: center;
  }

  .track.done .state {
    color: var(--done);
  }

  .track.already .state {
    color: var(--soft);
  }

  .track.notimported .state {
    color: var(--warn);
    font-size: 11px;
  }

  .track.working .state {
    color: #fff;
  }

  .track.waiting .state {
    color: var(--faint);
    font-size: 4px;
  }

  .track.waiting .track-title {
    color: var(--faint);
  }

  .track-title {
    position: relative;
    display: flex;
    flex: 1;
    gap: 6px;
    align-items: center;
    min-width: 0;
  }

  .track .number {
    width: 48px;
    text-align: right;
  }

  /* The track being imported: a short bar that runs under its title. */
  .moving {
    position: absolute;
    right: 0;
    bottom: -4px;
    left: 0;
    overflow: hidden;
    height: 3px;
    border-radius: 2px;
    background: rgb(255 255 255 / 0.12);
  }

  .moving::after {
    position: absolute;
    top: 0;
    bottom: 0;
    width: 30%;
    border-radius: 2px;
    background: rgb(255 255 255 / 0.8);
    animation: run 1.2s ease-in-out infinite;
    content: '';
  }

  @keyframes run {
    from {
      left: -30%;
    }

    to {
      left: 100%;
    }
  }

  .wall-card {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }

  .wall {
    flex: 1;
    min-height: 0;
    overflow: hidden;
  }

  .wall-grid {
    display: grid;
    gap: 7px;
  }

  .wall-cell {
    border-radius: 4px;
  }

  .wall-cell.newest {
    box-shadow: 0 0 0 2px rgb(255 255 255 / 0.8);
  }

  .meter {
    display: block;
    overflow: hidden;
    height: 4px;
    border-radius: 2px;
    background: rgb(255 255 255 / 0.15);
  }

  .meter > span {
    display: block;
    height: 100%;
    border-radius: 2px;
    background: rgb(255 255 255 / 0.8);
    transition: width 300ms ease;
  }

  .meter.small {
    width: 180px;
    margin-top: 5px;
  }

  .figures {
    display: flex;
    flex-wrap: wrap;
    gap: 6px 14px;
    align-items: center;
  }

  .figures > b {
    font-size: 14px;
    font-weight: 600;
  }

  .pills {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin-left: auto;
  }

  .pill {
    display: inline-flex;
    gap: 6px;
    align-items: center;
    padding: 3px 9px;
    border-radius: 11px;
    background: rgb(255 255 255 / 0.07);
    color: var(--soft);
    font-size: 11.5px;
  }

  .dot {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: rgb(255 255 255 / 0.5);
  }

  .dot.done {
    background: var(--done);
  }

  .dot.warn {
    background: var(--warn);
  }

  /* ── the report ── */

  .arrive {
    display: flex;
    gap: 16px;
    align-items: center;
    padding: 6px 0 2px;
  }

  .dashes line {
    stroke: rgb(255 255 255 / 0.45);
    stroke-dasharray: 3 2.5;
    stroke-width: 2;
  }

  .arrive-text {
    margin-left: 8px;
  }

  .arrive-text h3 {
    margin: 0;
    font-size: 26px;
    font-weight: 600;
  }

  @media (max-width: 640px) {
    .dashes {
      display: none;
    }

    .arrive-text h3 {
      font-size: 20px;
    }
  }

  .came {
    display: grid;
    grid-auto-columns: 1fr;
    grid-auto-flow: column;
    gap: 8px;
  }

  .came-box {
    display: flex;
    flex-direction: column;
    padding: 10px 12px;
    border-radius: 10px;
    background: rgb(0 0 0 / 0.22);
  }

  .came-box b {
    font-size: 20px;
    font-weight: 600;
  }

  .came-box span {
    color: var(--faint);
    font-size: 11.5px;
  }

  .mosaic {
    display: grid;
    gap: 4px;
  }

  .mosaic-cell {
    aspect-ratio: 1;
    border-radius: 3px;
  }

  .section {
    border-top: 1px solid rgb(255 255 255 / 0.12);
  }

  .section summary {
    display: flex;
    gap: 10px;
    align-items: center;
    height: 34px;
    padding: 0 2px;
    border-radius: 6px;
    list-style: none;
    cursor: pointer;
  }

  .section summary::-webkit-details-marker {
    display: none;
  }

  @media (hover: hover) {
    .section summary:hover {
      background: rgb(255 255 255 / 0.06);
    }
  }

  .section .arrow {
    width: 10px;
    color: var(--faint);
    font-size: 9px;
    transition: transform 150ms ease;
  }

  .section[open] .arrow {
    transform: rotate(90deg);
  }

  .section .name {
    font-size: 13px;
  }

  .section .number {
    font-size: 12px;
  }

  .indent {
    margin-left: 20px;
  }

  .list {
    max-height: 200px;
    margin: 0 0 8px;
    padding-left: 20px;
    overflow: auto;
    color: rgb(255 255 255 / 0.8);
    font-size: 12px;
    list-style: none;
  }

  .list li {
    overflow: hidden;
    padding: 2px 0;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  @media (prefers-reduced-motion: reduce) {
    .grow-x,
    .grow-y,
    .moving::after {
      animation: none;
    }

    .meter > span,
    .section .arrow {
      transition: none;
    }
  }
</style>
