<script lang="ts">
  // The window. Three shells over one set of views, chosen by the width available: the desktop's panes,
  // one pane at a time, and the phone apps' tabs.
  import '../../state.svelte';
  import { importQueue, session } from '../../app';
  import { art, library, now, onAir, settingsAsked } from '../../state.svelte';
  import { text } from '../../strings/loc';
  import { icons } from '../../design/icons';
  import Deck from '../deck/Deck.svelte';
  import MiniPlayer from '../deck/MiniPlayer.svelte';
  import NowPlaying from '../deck/NowPlaying.svelte';
  import ImportPane from '../import/ImportPane.svelte';
  import Window from '../import/Window.svelte';
  import FeedbackWindow from '../profile/FeedbackWindow.svelte';
  import Settings from '../profile/Settings.svelte';
  import FeedAsking from '../feed/FeedAsking.svelte';
  import { feed } from '../feed/feed.svelte';
  import FeedPane from '../feed/FeedPane.svelte';
  import RecommendWindow from '../feed/RecommendWindow.svelte';
  import Library from '../library/Library.svelte';
  import { toWall, type LibraryMode } from '../library/pages.svelte';
  import RecordActions from '../library/RecordActions.svelte';
  import ContextMenu from '../menu/ContextMenu.svelte';
  import TrackInfo from '../library/TrackInfo.svelte';
  import RadioPane from '../radio/RadioPane.svelte';
  import { openSearchBar } from '../search/search-bar';
  import SearchOverlay from '../search/SearchOverlay.svelte';
  import AboutWindow from './AboutWindow.svelte';
  import AppMenu from './AppMenu.svelte';
  import DesktopOffer from './DesktopOffer.svelte';
  import Header from './Header.svelte';
  import Mark from './Mark.svelte';
  import Room from './Room.svelte';
  import Setup from '../setup/Setup.svelte';
  import { browserStores, endSetup, openingStep, type SetupStep } from '../setup/setup';

  type Left = 'info' | 'radio' | 'feed' | 'import' | null;

  // The desktop's gesture: the content fades out, the width moves, and the content fades in.
  const FADE_MS = 110;
  const GLIDE_MS = 240;

  let width = $state(innerWidth);
  let tab = $state<'home' | 'library' | 'radio' | 'feed' | 'import' | 'profile'>('home');

  // left is where the pane is going. drawer is what stands in it: it stays until the pane has closed.
  // On a computer the window opens as the desktop's does, with Track info out.
  const WIDE = 1100;
  const SMALLEST_HOME = 25;
  const opensOut: Left = innerWidth >= WIDE ? 'info' : null;
  let left = $state<Left>(opensOut);
  let drawer = $state<Left>(opensOut);
  let drawerClear = $state(opensOut !== null);
  let lastLeft: Exclude<Left, null> = 'info';
  // What stood in the left pane before Import was opened over the row, to go back to when it closes.
  let beneath: Left = opensOut;
  let moving: ReturnType<typeof setTimeout> | undefined;

  // mode is what was asked for. shownMode changes when the old view has faded.
  let mode = $state<LibraryMode>('home');
  let shownMode = $state<LibraryMode>('home');
  let modeClear = $state(true);
  let swapping: ReturnType<typeof setTimeout> | undefined;

  let settingsOpen = $state(false);
  let feedbackOpen = $state(false);
  let aboutOpen = $state(false);

  // Home is not on the rail: it asks the records a different question. Its key is on the deck.
  const RIGHT: [LibraryMode, string, string][] = [
    ['albums', icons.album, 'RightNav_Albums'],
    ['artists', icons.artist, 'RightNav_Artists'],
    ['genres', icons.genre, 'RightNav_Genres'],
    ['playlists', icons.playlist, 'Playlists_Title'],
  ];
  let playerOpen = $state(false);

  // Something on the band: a station, or a track that is not stopped. The same as the band's own onStage.
  const playing = $derived(onAir.station !== null || (now.track !== null && !now.stopped));

  const layout = $derived(width >= WIDE ? 'wide' : width >= 700 ? 'medium' : 'narrow');

  // Where the app lands once the library has first been read. An empty library starts at Import, which is
  // what there is to do, and a collection too small for Home opens on the library, where the music is. Decided
  // once, so it never undoes a choice. On a phone the tab moves only from the tab the app opens on: a tab the
  // person chose, or the Account tab opened for Settings, stays.
  let landed = false;

  $effect(() => {
    if (landed || library.state !== 'ready') return;
    landed = true;
    const albums = library.albums.length;
    if (albums >= SMALLEST_HOME) return;
    mode = 'albums';
    shownMode = 'albums';
    if (albums === 0) moveLeft('import');
    if (tab === 'home') tab = albums === 0 ? 'import' : 'library';
  });

  function moveLeft(next: Left) {
    clearTimeout(moving);
    if (next === 'import' && left !== 'import') beneath = left;
    if (next) {
      lastLeft = next;
      drawer = next;
    }
    left = next;
    drawerClear = false;
    moving = setTimeout(() => {
      drawer = next;
      drawerClear = next !== null;
    }, FADE_MS + GLIDE_MS);
  }

  const pickLeft = (view: Left) => moveLeft(left === view ? null : view);

  // Back to what stood in the left pane before Import was opened over the row.
  const closeImport = () => moveLeft(beneath);

  // Whether the library is hidden by the left pane. Import lies over the whole row, because a grid of tags needs
  // every column. Track info, the radio and the Feed stand beside the library at every width that has two panes.
  const covered = $derived(left === 'import');

  function pickMode(next: LibraryMode) {
    if (next === mode) return;
    clearTimeout(swapping);
    mode = next;
    modeClear = false;
    swapping = setTimeout(() => {
      shownMode = next;
      modeClear = true;
    }, FADE_MS);
  }

  // A press on Home or on one of the library's keys always shows that view, as on the desktop: what covers the
  // library steps aside, and a page open in the view closes. Without this a press can change a view that is
  // hidden, and seem to do nothing.
  function press(next: LibraryMode) {
    if (covered) closeImport();
    toWall(next);
    pickMode(next);
  }

  // An answer chosen in the search over the window: what it opens is brought up wherever the reader is. A
  // record's page stands over every view (and over every tab on a phone, in RecordActions), so for a record only
  // the import, which lies over the library, steps aside.
  function shownFromSearch(where: LibraryMode | 'record') {
    if (layout === 'narrow') {
      if (where !== 'record') {
        tab = 'library';
        pickMode(where === 'home' ? 'albums' : where);
      }
      return;
    }
    if (covered) closeImport();
    if (where !== 'record') pickMode(where);
  }

  // The setup, once per account in this browser, over a library that is still empty. Decided once, when the
  // library has first been read.
  let setupAt = $state<SetupStep | 'hello' | null>(null);
  let setupDecided = false;
  $effect(() => {
    if (setupDecided || library.state !== 'ready' || !session.user) return;
    setupDecided = true;
    const { store, tab } = browserStores();
    setupAt = openingStep(store, tab, session.user.userId, library.albums.length === 0);
  });

  // After the setup: the Import pane when music was put in it, so the import can be followed, and the library
  // otherwise.
  function setupFinished() {
    const { store, tab: kept } = browserStores();
    if (session.user) endSetup(store, kept, session.user.userId);
    setupAt = null;
    if (importQueue.rows.length > 0) {
      if (layout === 'narrow') tab = 'import';
      else if (left !== 'import') moveLeft('import');
    } else if (library.albums.length > 0) {
      if (layout === 'narrow') tab = 'library';
      else press('albums');
    }
  }

  // Settings asked for from outside opens where Settings is on this layout: a window, or the Account tab.
  $effect(() => {
    if (!settingsAsked.page) return;
    if (layout === 'narrow') tab = 'profile';
    else settingsOpen = true;
  });
</script>

<svelte:window bind:innerWidth={width} />

<Room />
<ContextMenu />
<SearchOverlay onShow={shownFromSearch} />
<RecordActions compact={layout === 'narrow'} />

{#if layout === 'narrow'}
  <div class="narrow">
    <header class="top"><Mark size={1.33} /></header>

    <main>
      {#if tab === 'home'}
        <Library compact mode="home" onImport={() => (tab = 'import')} />
      {:else if tab === 'library'}
        <Library compact mode={mode === 'home' ? 'albums' : mode} picker onPick={pickMode} onImport={() => (tab = 'import')} />
      {:else if tab === 'radio'}
        <RadioPane />
      {:else if tab === 'feed'}
        <FeedPane />
      {:else if tab === 'import'}
        <ImportPane
          onClose={() => {
            tab = 'library';
            toWall(mode === 'home' ? 'albums' : mode);
          }}
        />
      {:else}
        <div class="account">
          <Settings />
          <AppMenu onFeedback={() => (feedbackOpen = true)} onAbout={() => (aboutOpen = true)} />
        </div>
      {/if}
    </main>

    {#if now.track || onAir.station}
      <MiniPlayer onOpen={() => (onAir.station ? (tab = 'radio') : (playerOpen = true))} />
    {/if}

    <nav class="tabs">
      <button
        class:on={tab === 'home'}
        onclick={() => {
          tab = 'home';
          toWall('home');
        }}
      >
        <i class="icon">{icons.home}</i>{text('Rpm_Tab_Home')}
      </button>
      <!-- Not a tab of its own: it opens the search over the window, as the deck's search key does. -->
      <button onclick={openSearchBar}>
        <i class="icon">{icons.search}</i>{text('Lookup_SearchButton')}
      </button>
      <button
        class:on={tab === 'library'}
        onclick={() => {
          tab = 'library';
          toWall(mode === 'home' ? 'albums' : mode);
        }}
      >
        <i class="icon">{icons.album}</i>{text('RightNav_Albums')}
      </button>
      <button class:on={tab === 'radio'} onclick={() => (tab = 'radio')}>
        <i class="icon">{icons.radio}</i>{text('Rpm_Tab_Radio')}
      </button>
      <button class:on={tab === 'feed'} onclick={() => (tab = 'feed')}>
        <i class="icon">{icons.feed}</i>{text('Rpm_Tab_Feed')}
      </button>
      <button class:on={tab === 'import'} onclick={() => (tab = 'import')}>
        <i class="icon">{icons.import}</i>{text('Queue_Title')}
      </button>
      <button class:on={tab === 'profile'} onclick={() => (tab = 'profile')}>
        <i class="icon">{icons.artist}</i>{text('Rpm_Profile_Account')}
      </button>
    </nav>

    {#if playerOpen}
      <NowPlaying onClose={() => (playerOpen = false)} />
    {/if}
  </div>
{:else}
  <div class="window">
    <Header />
    <!-- The offer of the desktop app stands on the band only while nothing plays: the record has it then. -->
    {#if !playing}<DesktopOffer />{/if}

    <div class="panes" class:leftOpen={left !== null} class:bench={left === 'import'}>
      <section class="pane left">
        <nav class="rail">
          <button class:on={left === 'info'} onclick={() => pickLeft('info')}>
            <i class="icon">{icons.info}</i>{text('LeftNav_TrackInfo')}
          </button>
          <button class:on={left === 'radio'} onclick={() => pickLeft('radio')}>
            <i class="icon">{icons.radio}</i>{text('LeftNav_Radio')}
          </button>
          <button class:on={left === 'feed'} onclick={() => pickLeft('feed')}>
            <i class="icon">{icons.feed}</i>{text('Rpm_Tab_Feed')}
          </button>
          <button class:on={left === 'import'} onclick={() => pickLeft('import')}>
            <i class="icon">{icons.import}</i>{text('Queue_Title')}
          </button>
          <button class="fold" class:open={left !== null} title={text('Playlists_Close')} aria-label={text('Playlists_Close')} onclick={() => moveLeft(left ? null : lastLeft)}>
            <i class="icon">{icons.back}</i>
          </button>
        </nav>
        {#if drawer === 'info'}
          <div class="view" class:clear={drawerClear}><TrackInfo /></div>
        {:else if drawer === 'radio'}
          <div class="view" class:clear={drawerClear}><RadioPane /></div>
        {:else if drawer === 'feed'}
          <div class="view" class:clear={drawerClear}><FeedPane /></div>
        {:else if drawer === 'import'}
          <div class="view" class:clear={drawerClear}><ImportPane onClose={closeImport} /></div>
        {/if}
      </section>

      {#if !covered}
        <section class="pane right">
          <div class="view" class:clear={modeClear}><Library mode={shownMode} onPick={pickMode} onImport={() => moveLeft('import')} /></div>
          <nav class="rail right">
            {#each RIGHT as [id, icon, label]}
              <button class:on={mode === id} onclick={() => press(id)}><i class="icon">{icon}</i>{text(label)}</button>
            {/each}
          </nav>
        </section>
      {/if}
    </div>

    <Deck
      atHome={mode === 'home' && !covered}
      onHome={() => press('home')}
      onSearch={openSearchBar}
      onSettings={() => (settingsOpen = true)}
      onFeedback={() => (feedbackOpen = true)}
      onAbout={() => (aboutOpen = true)}
    />
  </div>
{/if}

{#if settingsOpen}
  <Window title={text('Settings_Title')} glyph={icons.settings} minWidth={760} maxWidth={1280} openWidth={1000} minHeight={520} openHeight={660} onClose={() => (settingsOpen = false)}>
    <Settings />
    {#snippet footer()}
      <button class="glass-button" onclick={() => (settingsOpen = false)}><i class="icon">{icons.close}</i>{text('Settings_Close')}</button>
    {/snippet}
  </Window>
{/if}
{#if feedbackOpen}
  <FeedbackWindow onClose={() => (feedbackOpen = false)} />
{/if}
{#if aboutOpen}
  <AboutWindow onClose={() => (aboutOpen = false)} />
{/if}
{#if setupAt}
  <Setup opening={setupAt} onDone={setupFinished} />
{/if}
<!-- The Feed's windows: Recommend, and over it the question it may ask (words that may offend). Keyed, so a new
     window starts with an empty note. -->
{#if feed.recommending}
  {#key feed.recommending}<RecommendWindow draft={feed.recommending} />{/key}
{/if}
{#if feed.asking}
  {#key feed.asking}<FeedAsking asking={feed.asking} />{/key}
{/if}

<style>
  .window {
    position: relative;
    display: grid;
    grid-template-rows: auto minmax(0, 1fr) auto;
    grid-template-columns: minmax(0, 1fr);
    gap: 12px;
    height: 100dvh;
    padding: 0 24px 24px;
  }

  /* The band above ends at 78, and the panes stand at 94: 12 of the gap, and these 4. */
  .panes {
    display: flex;
    gap: 16px;
    min-height: 0;
    margin-top: 4px;
  }

  .pane {
    display: flex;
    min-width: 0;
    min-height: 0;
    overflow: hidden;
  }

  /* The column moves after the content has faded, and the rail stays where it is. */
  .pane.left {
    flex: 0 0 84px;
    transition: flex-basis 240ms var(--move) 110ms;
  }

  .panes.leftOpen .pane.left {
    flex-basis: min(520px, 40%);
  }

  /* The bench takes the window, because a grid of tags needs every column it can have. */
  .panes.bench .pane.left {
    flex: 1 1 100%;
  }

  .pane.right {
    flex: 1;
  }

  .view {
    flex: 1;
    min-width: 0;
    opacity: 0;
    transition: opacity 110ms linear;
  }

  .view.clear {
    opacity: 1;
  }

  .account {
    display: flex;
    flex-direction: column;
    gap: 18px;
    height: 100%;
    padding: 14px 16px;
    overflow-y: auto;
  }

  /* The page scrolls as a whole, so nothing in it may be squeezed to fit. */
  .account > :global(*) {
    flex: none;
  }

  @media (prefers-reduced-motion: reduce) {
    .pane.left,
    .view {
      transition: none;
    }
  }

  .rail {
    display: flex;
    flex: none;
    flex-direction: column;
    width: 82px;
    border-right: 1px solid rgb(255 255 255 / 0.094);
    background: rgb(0 0 0 / 0.133);
  }

  .rail.right {
    border-right: 0;
    border-left: 1px solid rgb(255 255 255 / 0.094);
  }

  .rail button {
    display: grid;
    align-content: center;
    gap: 5px;
    justify-items: center;
    height: 71px;
    padding: 2px;
    border: 0;
    background: none;
    color: rgb(255 255 255 / 0.8);
    font-size: 10px;
    line-height: 12px;
    cursor: pointer;
  }

  .rail button .icon {
    font-size: 16px;
  }

  @media (hover: hover) {
    .rail button:hover {
      background: rgb(255 255 255 / 0.094);
      color: #fff;
    }
  }

  .rail button.on {
    background: var(--selected);
    color: #fff;
  }

  /* Closes the pane. The chevron turns to say which way it will go. */
  .rail .fold {
    align-self: center;
    width: 34px;
    height: 30px;
    margin: auto 0 8px;
    color: rgb(255 255 255 / 0.67);
    border-radius: 4px;
  }

  .fold .icon {
    font-size: 12px;
    transform: rotate(180deg);
    transition: transform 240ms var(--move);
  }

  .fold.open .icon {
    transform: none;
  }

  .narrow {
    position: relative;
    display: grid;
    grid-template-rows: auto minmax(0, 1fr) auto auto;
    grid-template-columns: minmax(0, 1fr);
    height: 100dvh;
  }

  .top {
    padding: max(8px, env(safe-area-inset-top)) 16px 6px;
  }

  .narrow main {
    min-height: 0;
  }

  .tabs {
    display: grid;
    grid-auto-columns: 1fr;
    grid-auto-flow: column;
    padding-bottom: env(safe-area-inset-bottom);
    border-top: 1px solid var(--hairline);
    background: rgb(0 0 0 / 0.35);
    backdrop-filter: blur(30px);
  }

  .tabs button {
    display: grid;
    align-content: center;
    gap: 5px;
    justify-items: center;
    height: 56px;
    padding: 8px 0 6px;
    border: 0;
    background: none;
    color: var(--text-faint);
    font-size: 11px;
  }

  .tabs button.on {
    color: #fff;
  }

  .tabs .icon {
    font-size: 18px;
  }
</style>
