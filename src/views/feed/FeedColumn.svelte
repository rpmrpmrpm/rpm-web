<script lang="ts">
  // A scrolling column of the Feed: what the page puts in it (a person's page top, the post box, the cards). The next
  // page of the shown list is asked for when the foot of the column comes near, or is already on screen.
  import type { Snippet } from 'svelte';
  import { onMount } from 'svelte';

  import type { Pager } from './person-view.svelte';

  // How close to the foot of the column the next page is asked for.
  const MORE_WITHIN = 600;

  // pager: the list the column reads further into; null when nothing in it pages (Favourites).
  let { pager, active, children }: { pager: Pager | null; active: boolean; children: Snippet } = $props();

  let scroller = $state<HTMLElement | null>(null);
  let column = $state<HTMLElement | null>(null);

  // A list behind another page asks for no pages.
  function moreIfShort() {
    if (!active || !pager || !scroller || !pager.hasMore || pager.count === 0) return;
    if (scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop < MORE_WITHIN) void pager.more();
  }

  // A page that does not fill the pane gives no scroll to ask for the next one, so a change in the column's height
  // asks too.
  onMount(() => {
    const watch = new ResizeObserver(moreIfShort);
    watch.observe(column!);
    return () => watch.disconnect();
  });
</script>

<div class="scroll" bind:this={scroller} onscroll={moreIfShort}>
  <div class="column" bind:this={column}>
    {@render children()}
  </div>
</div>

<style>
  .scroll {
    height: 100%;
    overflow-y: auto;
    overscroll-behavior: contain;
  }

  .column {
    display: flex;
    flex-direction: column;
    gap: 12px;
    padding: 7px 16px 40px;
  }
</style>
