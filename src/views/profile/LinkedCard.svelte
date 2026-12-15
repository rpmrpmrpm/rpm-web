<script lang="ts">
  // The linked storage card on the cloud page of Settings: a row for Dropbox, OneDrive and Google Drive, with
  // Link, Sign in, Refresh, Folders and Unlink, as on the desktop. The flow is in LinkedStorage.
  import { onDestroy } from 'svelte';

  import { cloud, linkedCardShown, session } from '../../app';
  import { icons } from '../../design/icons';
  import { entryFor, replacePrompt, say, unlinkPrompt } from '../../linked/card';
  import { LINKED_CHANNEL, takeKept } from '../../linked/hand-back';
  import { LinkedStorage } from '../../linked/linking.svelte';
  import { text } from '../../strings/loc';
  import Window from '../import/Window.svelte';
  import RecordSpinner from '../library/RecordSpinner.svelte';
  import LinkedFolders from './LinkedFolders.svelte';

  const channel = new BroadcastChannel(LINKED_CHANNEL);
  const card = new LinkedStorage(
    {
      signedIn: () => session.state === 'signed-in',
      list: () => cloud.linked(),
      unlink: (provider) => cloud.unlink(provider),
      scan: (provider) => cloud.scan(provider),
      start: (provider) => session.startStorage(provider),
      finish: (provider, state, code, replace) => session.finishStorage(provider, state, code, replace),
      openTab: () => window.open('', '_blank'),
      go: (url) => location.assign(url),
      shownBefore: () => linkedCardShown.get(),
      keepShown: (access) => linkedCardShown.set(access),
    },
    channel,
  );

  // A return this tab kept when it opened, because no other tab was waiting for it.
  const kept = takeKept();
  void card.load().then(() => kept && card.receive(kept));

  onDestroy(() => {
    card.close();
    channel.close();
  });

  const entryOf = (provider: string) => (card.view.kind === 'ready' ? entryFor(card.view.sources, provider) : null);

  function chooseFolders(provider: string) {
    const entry = entryOf(provider);
    if (entry) card.chooseFolders(entry);
  }

  function askUnlink(provider: string) {
    const entry = entryOf(provider);
    if (entry) card.askUnlink(entry);
  }
</script>

{#if card.visible || card.loading}
  <section class="card">
    <h4><i class="icon">{icons.link}</i>{text('Linked_Heading')}</h4>
    <p class="dim">{text('Linked_Intro')}</p>

    {#if card.loading}
      <p class="loading" role="status"><RecordSpinner size={28} />{text('Linked_Loading')}</p>
    {:else if card.view.kind === 'failed'}
      <p class="error">{text('Linked_LoadFailed')}</p>
      <div class="row">
        <button class="glass-button" disabled={card.busy} onclick={() => card.load()}><i class="icon">{icons.refresh}</i>{text('Linked_Retry')}</button>
      </div>
    {:else if card.view.kind === 'ready'}
      <ul class="accounts">
        {#each card.rows as row (row.provider)}
          <li>
            <i class="icon mark {row.mark}">{icons.dot}</i>
            <div class="lines">
              <p class="head"><strong>{row.name}</strong><span class="dim">{say(row.status)}</span></p>
              {#if row.count}<p class="dim">{say(row.count)}</p>{/if}
              {#if row.warning}<p class="warn">{say(row.warning)}</p>{/if}
              {#if card.note?.provider === row.provider}<p class="error" role="alert">{say(card.note.said)}</p>{/if}
            </div>
            <div class="row keys">
              {#if row.canLink}
                <button class="glass-button primary" disabled={card.busy} onclick={() => card.link(row.provider)}><i class="icon">{icons.link}</i>{text('Linked_Link')}</button>
              {/if}
              {#if row.canSignIn}
                <button class="glass-button primary" disabled={card.busy} onclick={() => card.link(row.provider)}><i class="icon">{icons.signIn}</i>{text('Linked_SignIn')}</button>
              {/if}
              {#if row.canRefresh}
                <button class="glass-button" disabled={card.busy} onclick={() => card.refresh(row.provider)}><i class="icon">{icons.refresh}</i>{text('Linked_Refresh')}</button>
              {/if}
              {#if row.canChooseFolders}
                <button class="glass-button" disabled={card.busy} onclick={() => chooseFolders(row.provider)}><i class="icon">{icons.folderClosed}</i>{text('Linked_Folders')}</button>
              {/if}
              {#if row.canUnlink}
                <button class="glass-button" disabled={card.busy} onclick={() => askUnlink(row.provider)}><i class="icon">{icons.unlink}</i>{text('Linked_Unlink')}</button>
              {/if}
              {#if row.canRetry}
                <button class="glass-button" disabled={card.busy} onclick={() => card.load()}><i class="icon">{icons.refresh}</i>{text('Linked_Retry')}</button>
              {/if}
            </div>
          </li>
        {/each}
      </ul>
    {/if}
  </section>
{/if}

{#if card.asking?.kind === 'replace'}
  {@const asked = replacePrompt(card.asking)}
  <Window title={say(asked.title)} glyph={icons.link} minWidth={420} maxWidth={520} minHeight={240} openHeight={280} onClose={() => card.answer(false)}>
    <p class="said">{say(asked.body)}</p>
    {#snippet footer()}
      <button class="glass-button" onclick={() => card.answer(false)}><i class="icon">{icons.close}</i>{text('Common_Cancel')}</button>
      <button class="glass-button danger" onclick={() => card.answer(true)}><i class="icon">{icons.link}</i>{text('Linked_Replace')}</button>
    {/snippet}
  </Window>
{:else if card.asking?.kind === 'unlink'}
  {@const asked = unlinkPrompt(card.asking.entry)}
  <Window title={say(asked.title)} glyph={icons.unlink} minWidth={420} maxWidth={520} minHeight={240} openHeight={280} onClose={() => card.answer(false)}>
    <p class="said">{say(asked.body)}</p>
    {#snippet footer()}
      <button class="glass-button" onclick={() => card.answer(false)}><i class="icon">{icons.close}</i>{text('Common_Cancel')}</button>
      <button class="glass-button danger" onclick={() => card.answer(true)}><i class="icon">{icons.unlink}</i>{text('Linked_Unlink')}</button>
    {/snippet}
  </Window>
{/if}

{#if card.choosing}
  <LinkedFolders entry={card.choosing} onClose={() => card.foldersClosed()} />
{/if}

<style>
  /* The card has the look of the other cards in Settings. */
  .card {
    display: flex;
    flex-direction: column;
    gap: 12px;
    padding: 18px;
    border: 1px solid rgb(255 255 255 / 0.12);
    border-radius: 8px;
    background: rgb(0 0 0 / 0.2);
  }

  h4 {
    display: flex;
    gap: 10px;
    align-items: center;
    margin: 0;
    color: #fff;
    font-size: 15px;
    font-weight: 600;
  }

  h4 .icon {
    color: rgb(255 255 255 / 0.4);
    font-size: 12px;
  }

  p {
    margin: 0;
    font-size: 13px;
  }

  .loading {
    display: flex;
    gap: 12px;
    align-items: center;
    min-height: 60px;
    color: rgb(255 255 255 / 0.72);
  }

  .dim {
    color: rgb(255 255 255 / 0.53);
    font-size: 12px;
  }

  .warn {
    color: var(--warning);
    font-size: 12px;
  }

  .error {
    color: var(--error);
    font-size: 12px;
  }

  .accounts {
    display: flex;
    flex-direction: column;
    gap: 16px;
    margin: 4px 0 0;
    padding: 0;
    list-style: none;
  }

  li {
    display: grid;
    grid-template-columns: auto 1fr auto;
    gap: 12px;
    align-items: start;
  }

  .mark {
    margin-top: 4px;
    font-size: 12px;
  }

  .mark.off {
    color: rgb(255 255 255 / 0.4);
  }

  .mark.linked {
    color: var(--found);
  }

  .mark.warning {
    color: var(--warning);
  }

  .lines {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }

  /* The account name wraps instead of running off the card. */
  .head {
    display: flex;
    flex-wrap: wrap;
    gap: 2px 10px;
    align-items: baseline;
    overflow-wrap: anywhere;
  }

  .head strong {
    color: #fff;
    font-size: 15px;
    font-weight: 600;
  }

  .row {
    display: flex;
    flex-wrap: wrap;
    gap: 10px;
    align-items: center;
  }

  .keys {
    justify-content: flex-end;
  }

  /* On a phone the keys go under the name. */
  @media (max-width: 699px) {
    li {
      grid-template-columns: auto 1fr;
    }

    .keys {
      grid-column: 2;
      justify-content: flex-start;
    }
  }

  .said {
    color: var(--text-soft);
  }
</style>
