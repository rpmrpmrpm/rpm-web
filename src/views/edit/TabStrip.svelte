<script lang="ts">
  // The tabs of an edit window: the left pane's function rail laid on its side, as the desktop's RailTabStrip.
  // The tabs sit edge to edge, and the chosen one wears the azure wash of a chosen segment.
  //
  // compact: only the chosen tab shows its label; the others show their glyph and name themselves on hover and to a
  // screen reader. For more tabs than a narrow column has room to label, as on a person's page.
  // fills: the strip is as wide as its column, so it lines up with the cards under it. The chosen tab takes the width
  // of its label in compact mode, and the other tabs share the rest.
  import { text } from '../../strings/loc';
  import type { Tab } from './form';

  let {
    tabs,
    current = $bindable(),
    compact = false,
    fills = false,
  }: { tabs: readonly Tab[]; current: string; compact?: boolean; fills?: boolean } = $props();

  const columns = $derived(tabs.map((tab) => (compact && tab.id === current ? 'auto' : 'minmax(0, 1fr)')).join(' '));
</script>

<div class="strip" class:fills role="tablist" style:grid-template-columns={fills ? columns : undefined}>
  {#each tabs as tab (tab.id)}
    {@const labelled = !compact || current === tab.id}
    <button
      role="tab"
      aria-selected={current === tab.id}
      aria-label={labelled ? undefined : text(tab.label)}
      title={labelled ? undefined : text(tab.label)}
      class:on={current === tab.id}
      class:bare={!labelled}
      onclick={() => (current = tab.id)}
    >
      <i class="icon">{tab.glyph}</i>{#if labelled}{text(tab.label)}{/if}
    </button>
  {/each}
</div>

<style>
  .strip {
    display: inline-flex;
    flex-wrap: wrap;
    align-self: flex-start;
    overflow: hidden;
    border: 1px solid rgb(255 255 255 / 0.094);
    border-radius: 8px;
    background: rgb(0 0 0 / 0.133);
  }

  button {
    display: inline-flex;
    gap: 8px;
    align-items: center;
    height: 36px;
    padding: 0 14px;
    border: 0;
    background: transparent;
    color: rgb(255 255 255 / 0.8);
    font: inherit;
    font-size: 11.5px;
    font-weight: 600;
    cursor: pointer;
  }

  button .icon {
    font-size: 13px;
  }

  button.bare {
    padding: 0 12px;
  }

  .strip.fills {
    display: grid;
    align-self: stretch;
  }

  .fills button {
    justify-content: center;
    min-width: 0;
  }

  button.on {
    background: var(--selected);
    color: #fff;
  }

  @media (hover: hover) {
    button:not(.on):hover {
      background: rgb(255 255 255 / 0.094);
      color: #fff;
    }
  }

  @media (max-width: 699px) {
    .strip:not(.fills) {
      flex-wrap: nowrap;
      max-width: 100%;
      overflow-x: auto;
    }

    button {
      flex: none;
      padding: 0 11px;
    }
  }
</style>
