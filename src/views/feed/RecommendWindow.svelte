<script lang="ts">
  // The Recommend window (RecommendDraft): the item as its card draws it, a note (optional) and Recommend. Mounted by
  // the shell, so a Recommend from a menu of the library or the radio opens over whatever is shown.
  import { icons } from '../../design/icons';
  import { text } from '../../strings/loc';
  import Window from '../import/Window.svelte';
  import { feed } from './feed.svelte';
  import type { RecommendDraft } from './recommend.svelte';
  import RecommendBlock from './RecommendBlock.svelte';

  let { draft }: { draft: RecommendDraft } = $props();
</script>

<Window title={text('Rpm_Profile_Recommend')} glyph={icons.bullhorn} minWidth={380} maxWidth={520} minHeight={340} openHeight={440} onClose={() => feed.closeRecommend(draft)}>
  <div class="feed-type item"><RecommendBlock what={draft.what} pressable={false} /></div>
  {#if draft.sent}
    <p class="said" role="status">{text('Rpm_Profile_RecommendSent')}</p>
  {:else}
    <!-- svelte-ignore a11y_autofocus -->
    <textarea class="field note" rows="4" maxlength={draft.longest} spellcheck="true" autofocus placeholder={text('Rpm_Profile_RecommendNote')} aria-label={text('Rpm_Profile_RecommendNote')} bind:value={draft.note}></textarea>
    {#if draft.trouble}<p class="trouble" role="alert">{text(draft.trouble)}</p>{/if}
  {/if}
  {#snippet footer()}
    <button class="glass-button" onclick={() => feed.closeRecommend(draft)}><i class="icon">{icons.close}</i>{text('Common_Cancel')}</button>
    <button class="glass-button primary" disabled={draft.sending || draft.sent} onclick={() => void draft.send()}><i class="icon">{icons.bullhorn}</i>{text('Rpm_Profile_RecommendSend')}</button>
  {/snippet}
</Window>

<style>
  .item {
    padding: 12px 14px;
    border-radius: 12px;
    background: rgb(255 255 255 / 0.071);
  }

  .note {
    flex: none;
    resize: vertical;
  }

  .said {
    margin: 0;
    color: var(--text);
    font-size: 13px;
  }

  .trouble {
    margin: 0;
    color: var(--error);
    font-size: 13px;
  }
</style>
