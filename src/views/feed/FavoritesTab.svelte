<script lang="ts">
  // The Favourites tab of a person's page: their hearted songs, albums and saved stations, each section with its
  // first page and Show all for the rest. A press plays the reader's own copy of a song, opens their copy of a record,
  // or tunes a station; a row the reader has no copy of draws no key. On the reader's own page the switch that shares
  // them stands at the top while off and under the sections while on.
  import type { Snippet } from 'svelte';

  import type { FavoriteAlbum, FavoriteSong, FavoriteStation } from '../../api/community';
  import { player, radioFavorites, tuner } from '../../app';
  import { icons } from '../../design/icons';
  import { ownCopy } from '../../social/feed-covers';
  import { ownSong } from '../../social/recommend-of';
  import { library } from '../../state.svelte';
  import { text } from '../../strings/loc';
  import { asked } from '../library/record-menu.svelte';
  import { openMenu } from '../menu/menu.svelte';
  import { playable } from '../radio/playable';
  import StationLogo from '../radio/StationLogo.svelte';
  import type { FavoritesView } from './favorites-view.svelte';
  import FeedCover from './FeedCover.svelte';

  // name: the person's display name, for "{0} hasn't shared their favourites."
  let { tab, name }: { tab: FavoritesView; name: string } = $props();

  function songPress(song: FavoriteSong): (() => void) | null {
    const own = ownSong(library.albums, song);
    if (!own) return null;
    const { album, track } = own;
    return track ? () => player.play([track], 0) : () => (asked.opening = album);
  }

  function albumPress(album: FavoriteAlbum): (() => void) | null {
    const own = ownCopy(library.albums, album.title, album.artist);
    return own ? () => (asked.opening = own) : null;
  }

  function stationPress(favorite: FavoriteStation): (() => void) | null {
    const station = favorite.station;
    return playable(station) ? () => tuner.tune(station, [station]) : null;
  }

  function stationMenu(event: MouseEvent, favorite: FavoriteStation) {
    event.preventDefault();
    const station = favorite.station;
    if (radioFavorites.has(station.uuid)) return;
    openMenu([{ label: text('Radio_Save'), glyph: icons.heart, run: () => radioFavorites.toggle(station) }], event.clientX, event.clientY);
  }
</script>

{#snippet sharing(on: boolean)}
  <div class="card switch-card">
    <div class="words">
      <p class="what">{text('Rpm_Profile_FavoritesShare')}</p>
      <p class="hint">{text('Rpm_Profile_FavoritesShareHint')}</p>
      {#if tab.trouble}<p class="trouble" role="alert">{text(tab.trouble)}</p>{/if}
    </div>
    <input
      type="checkbox"
      role="switch"
      class="switch"
      checked={on}
      disabled={tab.switching}
      aria-label={text('Rpm_Profile_FavoritesShare')}
      onchange={(event) => {
        const want = event.currentTarget.checked;
        // The box shows what the server holds; it moves when the answer comes.
        event.currentTarget.checked = on;
        void tab.setSharing(want);
      }}
    />
  </div>
{/snippet}

{#snippet more(hasMore: boolean, reading: boolean, showAll: () => Promise<void>)}
  {#if hasMore}
    <button class="feed-link" disabled={reading} onclick={() => void showAll()}>{text('Rpm_Profile_ShowAll')}</button>
  {/if}
{/snippet}

{#snippet names(title: string, second: string, third: string)}
  <span class="names">
    <span class="title">{title}</span>
    {#if second}<span class="second">{second}</span>{/if}
    {#if third}<span class="third">{third}</span>{/if}
  </span>
{/snippet}

{#snippet pressed(press: (() => void) | null, label: string, face: Snippet, menu: ((event: MouseEvent) => void) | undefined)}
  {#if press}
    <button class="plain item presses" aria-label={label} onclick={press} oncontextmenu={menu}>{@render face()}</button>
  {:else}
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div class="item" oncontextmenu={menu}>{@render face()}</div>
  {/if}
{/snippet}

{#snippet songRow(song: FavoriteSong)}
  {#snippet face()}<FeedCover artist={song.artist} album={song.album} edge={40} />{@render names(song.title, song.artist, '')}{/snippet}
  {@render pressed(songPress(song), song.title, face, undefined)}
{/snippet}

{#snippet albumTile(album: FavoriteAlbum)}
  {#snippet face()}<FeedCover artist={album.artist} album={album.title} edge={96} />{@render names(album.title, album.artist, album.year > 0 ? String(album.year) : '')}{/snippet}
  {@render pressed(albumPress(album), album.title, face, undefined)}
{/snippet}

{#snippet stationRow(favorite: FavoriteStation)}
  {#snippet face()}<StationLogo station={favorite.station} size={40} />{@render names(favorite.station.name, favorite.station.country ?? '', '')}{/snippet}
  {@render pressed(stationPress(favorite), favorite.station.name, face, (event) => stationMenu(event, favorite))}
{/snippet}

{#if tab.own && tab.sharing === false}{@render sharing(false)}{/if}
{#if tab.quiet}<p class="quiet">{tab.quiet === 'Rpm_Profile_FavoritesHidden' ? text(tab.quiet, name) : text(tab.quiet)}</p>{/if}
{#if tab.sections}
  {@const { songs, albums, stations } = tab.sections}
  {#if songs.items.length}
    <section class="section">
      <h3>{text('Rpm_Profile_FavoritesSongs')}</h3>
      <div class="rows">{#each songs.items as song, index (index)}{@render songRow(song)}{/each}</div>
      {@render more(songs.hasMore, songs.reading, () => songs.showAll())}
    </section>
  {/if}
  {#if albums.items.length}
    <section class="section">
      <h3>{text('Rpm_Profile_FavoritesAlbums')}</h3>
      <div class="tiles">{#each albums.items as album, index (index)}{@render albumTile(album)}{/each}</div>
      {@render more(albums.hasMore, albums.reading, () => albums.showAll())}
    </section>
  {/if}
  {#if stations.items.length}
    <section class="section">
      <h3>{text('Rpm_Profile_FavoritesStations')}</h3>
      <div class="rows">{#each stations.items as favorite, index (index)}{@render stationRow(favorite)}{/each}</div>
      {@render more(stations.hasMore, stations.reading, () => stations.showAll())}
    </section>
  {/if}
{/if}
{#if tab.own && tab.sharing === true}{@render sharing(true)}{/if}

<style>
  p {
    margin: 0;
  }

  .section {
    display: flex;
    flex-direction: column;
    gap: 8px;
    align-items: flex-start;
  }

  h3 {
    margin: 0;
    color: rgb(255 255 255 / 0.867);
    font-size: var(--feed-section);
    font-weight: 600;
  }

  .rows {
    display: flex;
    flex-direction: column;
    gap: 6px;
    align-self: stretch;
  }

  .tiles {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 12px 10px;
    align-self: stretch;
  }

  .item {
    display: flex;
    gap: 10px;
    align-items: center;
    min-width: 0;
    border-radius: 10px;
  }

  .tiles .item {
    flex-direction: column;
    gap: 4px;
    align-items: flex-start;
    width: 96px;
  }

  @media (hover: hover) {
    /* Not .key: that is the global class of a 40 px control key. */
    .presses:hover {
      background: rgb(255 255 255 / 0.06);
    }
  }

  .names {
    display: flex;
    flex-direction: column;
    min-width: 0;
    max-width: 100%;
  }

  .names span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .title {
    color: rgb(255 255 255 / 0.933);
    font-size: var(--feed-body);
    font-weight: 600;
  }

  .second {
    color: rgb(255 255 255 / 0.6);
    font-size: var(--feed-meta);
  }

  .third {
    color: rgb(255 255 255 / 0.467);
    font-size: var(--feed-meta);
  }

  .switch-card {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    gap: 12px;
    align-items: center;
    padding: 12px 10px 12px 14px;
  }

  .words {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .what {
    color: rgb(255 255 255 / 0.933);
    font-size: var(--feed-body);
    font-weight: 600;
  }

  .hint {
    color: rgb(255 255 255 / 0.6);
    font-size: var(--feed-meta);
  }

  .trouble {
    color: rgb(255 255 255 / 0.667);
    font-size: var(--feed-body);
  }

  /* A switch drawn on the checkbox: the track, and the knob that moves to the right when on. */
  .switch {
    position: relative;
    width: 40px;
    height: 22px;
    margin: 0;
    border-radius: 11px;
    background: rgb(255 255 255 / 0.2);
    cursor: pointer;
    appearance: none;
    transition: background 0.15s;
  }

  .switch::after {
    position: absolute;
    top: 3px;
    left: 3px;
    width: 16px;
    height: 16px;
    border-radius: 50%;
    background: #fff;
    content: '';
    transition: transform 0.15s;
  }

  .switch:checked {
    background: var(--accent);
  }

  .switch:checked::after {
    transform: translateX(18px);
  }

  .switch:disabled {
    opacity: 0.5;
    cursor: default;
  }
</style>
