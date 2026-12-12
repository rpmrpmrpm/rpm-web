<script lang="ts">
  // The cover of an album an import brought into rpm, as a square that fills its box, or an empty square while
  // the store holds no cover for it. A landed album is not in the catalogue yet, so its cover is asked for by
  // the keys it can be stored under (landedSpellings).
  //
  // The cover reaches the store a little after the album lands. The window raises epoch when it has read the
  // store's list again; a square that is still empty then asks again. A square that shows a cover keeps it.
  import { untrack } from 'svelte';

  import { covers } from '../../../app';
  import { landedSpellings } from '../../../migration/look';
  import type { LandedAlbum } from '../../../migration/run';

  let { album, edge, epoch }: { album: LandedAlbum | null; edge: number; epoch: number } = $props();

  // The cover shown, with the album it belongs to, so a cover that arrives after the album changed is not shown.
  let shown = $state<{ key: string; url: string } | null>(null);
  const picture = $derived(album && shown?.key === album.key ? shown.url : null);

  $effect(() => {
    const wanted = album;
    void epoch;
    if (!wanted || untrack(() => shown?.key) === wanted.key) return;
    let current = true;
    void landedSpellings(wanted)
      .then((spellings) => covers.urlOf(spellings, edge))
      .then((url) => {
        if (current && url) shown = { key: wanted.key, url };
      });
    return () => {
      current = false;
    };
  });
</script>

<span class="cover">{#if picture}<img src={picture} alt="" />{/if}</span>

<style>
  .cover {
    display: block;
    width: 100%;
    height: 100%;
    overflow: hidden;
    border-radius: inherit;
    background: rgb(255 255 255 / 0.08);
  }

  img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
</style>
