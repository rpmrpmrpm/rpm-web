<script lang="ts">
  // The words of a post, a reply or a description, with every @mention in the mention colour and semibold. A press on
  // a mention opens the page of the person it names; the rest of the text passes its presses on, so the card under it
  // still opens.
  import { runsOf } from '../../social/names';

  let {
    body,
    onMention,
    large = false,
  }: {
    body: string;
    // Opens a person's page by username; null leaves the mentions coloured but not pressable.
    onMention: ((username: string) => void) | null;
    // The description on a person's page: a size larger and centred, as the phones draw it.
    large?: boolean;
  } = $props();

  const runs = $derived(runsOf(body));
</script>

<!-- One line of markup: white space between the runs would show, because the text keeps its line breaks. -->
<p class="words" class:large>{#each runs as run, index (index)}{#if run.kind === 'words'}{run.text}{:else if onMention}<button class="mention" onclick={() => onMention?.(run.username)}>{run.text}</button>{:else}<span class="mention">{run.text}</span>{/if}{/each}</p>

<style>
  .words {
    margin: 0;
    color: rgb(255 255 255 / 0.9);
    font-size: var(--feed-body);
    line-height: var(--feed-line);
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }

  .words.large {
    margin: 10px 16px 2px;
    color: rgb(255 255 255 / 0.85);
    font-size: var(--feed-subject);
    line-height: 1.45;
    text-align: center;
  }

  .mention {
    display: inline;
    padding: 0;
    border: 0;
    background: none;
    color: var(--feed-mention);
    font: inherit;
    font-weight: 600;
    cursor: pointer;
  }

  @media (hover: hover) {
    button.mention:hover {
      text-decoration: underline;
    }
  }
</style>
