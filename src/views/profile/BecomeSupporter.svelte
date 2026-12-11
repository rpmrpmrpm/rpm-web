<script lang="ts">
  import { settingsAsked } from '../../state.svelte';
  import { text } from '../../strings/loc';
  import SupporterStops from './SupporterStops.svelte';

  // The way to become a supporter. kind is the look of the place it sits in: slider is the slider of
  // storage stops in place, and link is a small tool link next to other text, which opens Settings at the
  // plan card, where the slider is.
  let { kind }: { kind: 'slider' | 'link' } = $props();
</script>

{#if kind === 'slider'}
  <SupporterStops />
{:else}
  <button class="tool" type="button" onclick={() => (settingsAsked.page = 'profile')}>{text('Cloud_BecomeSupporter')}</button>
{/if}
