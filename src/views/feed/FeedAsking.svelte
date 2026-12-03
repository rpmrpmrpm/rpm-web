<script lang="ts">
  // The Feed's questions in a window over the app: whether to post words that may offend, why something is reported
  // (one reason from the list and a note), whether to apply the edit page's changes, whether to block. Mounted by the
  // shell, so a question asked while the Feed pane is put away (a Recommend from the library) still shows.
  import { text } from '../../strings/loc';
  import Window from '../import/Window.svelte';
  import type { Asking } from './feed.svelte';

  let { asking }: { asking: Asking } = $props();

  let note = $state('');
  let choice = $state<string | null>(null);

  function answer(key: string | null) {
    asking.answered(key, note, choice);
  }

  const height = $derived(asking.choices ? 560 : asking.note ? 400 : 300);
</script>

<Window title={asking.title} glyph={asking.glyph} minWidth={420} maxWidth={540} minHeight={260} openHeight={height} onClose={() => answer(null)}>
  {#if asking.says}<p class="says">{asking.says}</p>{/if}
  {#if asking.choices}
    <div class="choices" role="radiogroup" aria-label={asking.title}>
      {#each asking.choices as option (option.value)}
        <label class="choice"><input type="radio" name="feed-asking" value={option.value} bind:group={choice} />{option.label}</label>
      {/each}
    </div>
  {/if}
  {#if asking.note}
    <!-- svelte-ignore a11y_autofocus -->
    <textarea class="field note" rows="4" maxlength="2000" spellcheck="true" autofocus={!asking.choices} placeholder={asking.note.placeholder} aria-label={asking.note.placeholder} bind:value={note}></textarea>
  {/if}
  {#snippet footer()}
    {#each asking.keys as key (key.answer)}
      <button class="glass-button" class:primary={key.tone === 'primary'} class:danger={key.tone === 'danger'} disabled={key.needsChoice && !choice} onclick={() => answer(key.answer)}>
        <i class="icon">{key.glyph}</i>{key.label}
      </button>
    {/each}
  {/snippet}
</Window>

<style>
  .says {
    margin: 0;
    color: var(--text-soft);
    font-size: 13px;
    line-height: 1.5;
  }

  .choices {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .choice {
    display: flex;
    gap: 10px;
    align-items: center;
    color: var(--text);
    font-size: 13px;
    cursor: pointer;
  }

  .note {
    flex: none;
    resize: vertical;
  }
</style>
