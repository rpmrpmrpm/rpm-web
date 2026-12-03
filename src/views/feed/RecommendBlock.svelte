<script lang="ts">
  // The block a recommendation card draws: the kicker ("Recommends a song"), then the cover or the station's logo
  // beside the item's names. A press plays the reader's own copy of a song (or opens its record when the song is not
  // on it), opens the reader's copy of a record, or tunes a station. Where the reader has no copy, the block does
  // nothing and draws no key. A station's menu saves it among the reader's own stations.
  import type { Recommend } from '../../api/community';
  import { player, radioFavorites, tuner } from '../../app';
  import { icons } from '../../design/icons';
  import { ownCopy } from '../../social/feed-covers';
  import { linesOf, ownSong } from '../../social/recommend-of';
  import { library } from '../../state.svelte';
  import { text } from '../../strings/loc';
  import { asked } from '../library/record-menu.svelte';
  import { openMenu } from '../menu/menu.svelte';
  import { playable } from '../radio/playable';
  import StationLogo from '../radio/StationLogo.svelte';
  import FeedCover from './FeedCover.svelte';
  import { kickerOf } from './recommend.svelte';

  const EDGE = 56;

  // pressable: false in the Recommend window, where the block only shows what is sent.
  let { what, pressable }: { what: Recommend; pressable: boolean } = $props();

  const lines = $derived(linesOf(what));

  // What a press does for this reader, or null when it does nothing.
  const press = $derived.by((): (() => void) | null => {
    if (!pressable) return null;
    switch (what.kind) {
      case 'station': {
        const station = what.station;
        return playable(station) ? () => tuner.tune(station, [station]) : null;
      }
      case 'album': {
        const own = ownCopy(library.albums, what.album.title, what.album.artist);
        return own ? () => (asked.opening = own) : null;
      }
      case 'song': {
        const own = ownSong(library.albums, what.song);
        if (!own) return null;
        const { album, track } = own;
        return track ? () => player.play([track], 0) : () => (asked.opening = album);
      }
    }
  });

  function stationMenu(event: MouseEvent) {
    if (what.kind !== 'station' || !pressable) return;
    event.preventDefault();
    const station = what.station;
    if (radioFavorites.has(station.uuid)) return;
    openMenu([{ label: text('Radio_Save'), glyph: icons.heart, run: () => radioFavorites.toggle(station) }], event.clientX, event.clientY);
  }
</script>

{#snippet face()}
  <span class="kicker"><i class="icon">{icons.bullhorn}</i>{text(kickerOf(what))}</span>
  <span class="row">
    {#if what.kind === 'station'}
      <StationLogo station={what.station} size={EDGE} />
    {:else if what.kind === 'album'}
      <FeedCover artist={what.album.artist} album={what.album.title} edge={EDGE} />
    {:else}
      <FeedCover artist={what.song.artist} album={what.song.album} edge={EDGE} />
    {/if}
    <span class="names">
      <span class="title">{lines[0]}</span>
      {#if lines[1]}<span class="second">{lines[1]}</span>{/if}
      {#if lines[2]}<span class="third">{lines[2]}</span>{/if}
    </span>
  </span>
{/snippet}

{#if press}
  <button class="plain block presses" aria-label={lines[0]} onclick={press} oncontextmenu={stationMenu}>{@render face()}</button>
{:else}
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class="block" oncontextmenu={stationMenu}>{@render face()}</div>
{/if}

<style>
  .block {
    display: flex;
    flex-direction: column;
    gap: 6px;
    min-width: 0;
  }

  /* Not .key: that is the global class of a 40 px control key. */
  .presses {
    box-sizing: border-box;
    width: calc(100% + 8px);
    margin: -4px;
    padding: 4px;
    border-radius: 10px;
  }

  @media (hover: hover) {
    .presses:hover {
      background: rgb(255 255 255 / 0.06);
    }
  }

  .kicker {
    display: flex;
    gap: 6px;
    align-items: center;
    color: rgb(255 255 255 / 0.667);
    font-size: var(--feed-meta);
  }

  .kicker .icon {
    font-size: 10px;
  }

  .row {
    display: flex;
    gap: 10px;
    align-items: center;
    min-width: 0;
  }

  .names {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }

  .names span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .title {
    color: #fff;
    font-size: var(--feed-subject);
    font-weight: 600;
  }

  .second {
    color: rgb(255 255 255 / 0.6);
    font-size: var(--feed-body);
  }

  .third {
    color: rgb(255 255 255 / 0.467);
    font-size: var(--feed-meta);
  }
</style>
