<script lang="ts">
  // Chooses the folders rpm reads in a linked Dropbox or OneDrive, as the desktop's picker does.
  //
  // The top list holds the folders rpm reads now, then the folders the cloud suggests because they hold
  // music. The suggestions can take 10 seconds on OneDrive, so they arrive after the window opens. Below is
  // the whole drive as a tree that reads one level each time a folder is opened.
  //
  // A folder can be on screen twice, in the top list and in the tree. Both boxes read the same tick from
  // the choice, by folder id.
  //
  // Save sends the whole list. When the change removes tracks from the library, it asks first, with the
  // number from the cloud.
  //
  // What arrives on its own schedule: the suggestions, each level of the tree, the counts and the save.
  // Each changes only its own part of the window (suggested, levels, question). An answer that arrives
  // after the window closed is dropped (gone).
  import { onDestroy, untrack } from 'svelte';

  import type { DriveFolder, LinkedSourceEntry } from '../../api/wire';
  import { cloud } from '../../app';
  import { icons } from '../../design/icons';
  import { providerName } from '../../library/linked';
  import { say, type Sentence } from '../../linked/card';
  import { flatten, FolderChoice, MAX_FOLDERS, saveFolders, shortlist } from '../../linked/folders';
  import { text } from '../../strings/loc';
  import Window from '../import/Window.svelte';

  let { entry, onClose }: { entry: LinkedSourceEntry; onClose: (saved: boolean) => void } = $props();

  // The picker is made for one account and is closed before another is chosen.
  const account = untrack(() => entry);
  const name = providerName(account.provider);
  const choice = new FolderChoice(account.folders);
  // The choice is not reactive. A box reads this as well, so it reads the choice again after each change.
  let changes = $state(0);
  function ticked(id: string): boolean {
    void changes;
    return choice.isTicked(id);
  }

  let suggested = $state.raw<DriveFolder[] | null>(null);
  let suggestFailed = $state(false);
  // The folders of each folder read so far, by its id. The root is under null.
  let levels = $state.raw(new Map<string | null, DriveFolder[]>());
  let open = $state.raw(new Set<string>());
  let reading = $state.raw(new Set<string | null>());
  // The reads that failed. Retry runs them again.
  let failed: (() => Promise<void>)[] = [];
  let failure = $state<{ said: string; retry: boolean } | null>(null);
  let saving = $state(false);
  // The question Save asks before it removes tracks, and the answer it waits for.
  let question = $state.raw<{ said: Sentence; answer: (yes: boolean) => void } | null>(null);
  let gone = false;

  onDestroy(() => {
    gone = true;
    question?.answer(false);
  });

  const listed = $derived(shortlist(account.folders, suggested ?? []));
  const rows = $derived(flatten(levels, open));

  function adding<T>(set: ReadonlySet<T>, item: T): Set<T> {
    return new Set(set).add(item);
  }

  function without<T>(set: ReadonlySet<T>, item: T): Set<T> {
    const next = new Set(set);
    next.delete(item);
    return next;
  }

  function readFailed(again: () => Promise<void>) {
    failed.push(again);
    failure = { said: text('Linked_FoldersFailed'), retry: true };
  }

  async function readSuggested() {
    suggestFailed = false;
    suggested = null;
    try {
      const read = await cloud.suggestFolders(account.provider);
      if (!gone) suggested = read;
    } catch {
      if (gone) return;
      suggestFailed = true;
      readFailed(readSuggested);
    }
  }

  async function readLevel(parent: string | null) {
    if (reading.has(parent)) return;
    reading = adding(reading, parent);
    try {
      const read = await cloud.linkedFolders(account.provider, parent);
      if (!gone) levels = new Map(levels).set(parent, read);
    } catch {
      if (gone) return;
      if (parent === null) readFailed(() => readLevel(null));
      else {
        open = without(open, parent);
        readFailed(() => openFolder(parent));
      }
    } finally {
      reading = without(reading, parent);
    }
  }

  function openFolder(id: string): Promise<void> {
    open = adding(open, id);
    return levels.has(id) ? Promise.resolve() : readLevel(id);
  }

  function toggle(folder: DriveFolder) {
    if (open.has(folder.id)) open = without(open, folder.id);
    else void openFolder(folder.id);
  }

  async function retry() {
    failure = null;
    const again = failed;
    failed = [];
    for (const read of again) await read();
  }

  // box: the box that was clicked. A folder past MAX_FOLDERS is not ticked, and the box is unticked again
  // here, because the value it reads from the choice did not change and so is not drawn again.
  function tick(folder: DriveFolder, box: HTMLInputElement) {
    if (!choice.set(folder, box.checked)) {
      box.checked = false;
      failure = { said: text('Linked_FolderLimit', MAX_FOLDERS), retry: false };
    }
    changes++;
  }

  function answer(yes: boolean) {
    const asked = question;
    question = null;
    asked?.answer(yes);
  }

  async function save() {
    saving = true;
    failure = null;
    const end = await saveFolders(account, choice, cloud, (said) => new Promise<boolean>((answer) => (question = { said, answer })));
    saving = false;
    if (gone) return;
    if (end === 'saved') onClose(true);
    else if (end === 'failed') failure = { said: text('Linked_SaveFailed'), retry: false };
  }

  void readSuggested();
  void readLevel(null);
</script>

<Window title={text('Linked_FoldersTitle', name)} glyph={icons.folderClosed} minWidth={480} maxWidth={820} minHeight={420} openHeight={600} onClose={() => onClose(false)}>
  <div class="picker">
    <p class="dim">{text('Linked_FoldersIntro')}</p>

    <h5>{text('Linked_Suggested')}</h5>
    {#if listed.length}
      <ul class="folders">
        {#each listed as folder (folder.id)}
          <li>
            <label class="box"
              ><input type="checkbox" checked={ticked(folder.id)} onchange={(event) => tick(folder, event.currentTarget)} /><span>{folder.path}</span></label
            >
          </li>
        {/each}
      </ul>
    {/if}
    <!-- An error is said as an error, never as "no folders found". -->
    {#if suggestFailed}
      <p class="error">{text('Linked_FoldersFailed')}</p>
    {:else if suggested === null}
      <p class="dim">{text('Linked_Looking')}</p>
    {:else if suggested.length === 0}
      <p class="dim">{text('Linked_NoSuggestions')}</p>
    {/if}

    <h5>{text('Linked_AllFolders')}</h5>
    <ul class="folders tree">
      {#each rows as row (row.folder.id)}
        {@const empty = levels.get(row.folder.id)?.length === 0}
        <li style:padding-left="{row.depth * 22}px">
          <button
            class="opener"
            class:empty
            disabled={empty || reading.has(row.folder.id)}
            aria-expanded={row.open}
            aria-label={text(row.open ? 'Playlists_Collapse' : 'Playlists_Expand')}
            title={text(row.open ? 'Playlists_Collapse' : 'Playlists_Expand')}
            onclick={() => toggle(row.folder)}><i class="icon chevron" class:open={row.open}>{icons.forward}</i></button
          >
          <label class="box"
            ><input type="checkbox" checked={ticked(row.folder.id)} onchange={(event) => tick(row.folder, event.currentTarget)} /><span>{row.folder.name}</span></label
          >
        </li>
      {/each}
    </ul>
  </div>

  {#snippet leading()}
    {#if question}
      <p class="said">{say(question.said)}</p>
    {:else if failure}
      <p class="error" role="alert">{failure.said}</p>
      {#if failure.retry}
        <button class="glass-button" onclick={retry}><i class="icon">{icons.refresh}</i>{text('Linked_Retry')}</button>
      {/if}
    {/if}
  {/snippet}

  {#snippet footer()}
    {#if question}
      <button class="glass-button" onclick={() => answer(false)}><i class="icon">{icons.close}</i>{text('Common_Cancel')}</button>
      <button class="glass-button danger" onclick={() => answer(true)}><i class="icon">{icons.trash}</i>{text('Linked_Remove')}</button>
    {:else}
      <button class="glass-button" onclick={() => onClose(false)}><i class="icon">{icons.close}</i>{text('Common_Cancel')}</button>
      <button class="glass-button primary" disabled={saving} onclick={save}><i class="icon">{icons.check}</i>{text('Linked_Save')}</button>
    {/if}
  {/snippet}
</Window>

<style>
  .picker {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  p {
    margin: 0;
    font-size: 13px;
  }

  .dim {
    color: rgb(255 255 255 / 0.55);
    font-size: 12px;
  }

  .error {
    color: var(--error);
    font-size: 12px;
  }

  .said {
    color: var(--text-soft);
  }

  h5 {
    margin: 12px 0 0;
    color: #fff;
    font-size: 13px;
    font-weight: 600;
  }

  .folders {
    display: flex;
    flex-direction: column;
    gap: 2px;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  li {
    display: flex;
    gap: 4px;
    align-items: center;
    min-width: 0;
  }

  .box {
    display: flex;
    gap: 8px;
    align-items: center;
    min-width: 0;
    padding: 3px 6px;
    font-size: 13px;
    cursor: pointer;
  }

  .box span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .opener {
    display: grid;
    flex: none;
    place-items: center;
    width: 22px;
    height: 22px;
    padding: 0;
    border: 0;
    background: none;
    color: rgb(255 255 255 / 0.6);
    cursor: pointer;
  }

  /* A folder with no folders in it has nothing to open. */
  .opener.empty {
    visibility: hidden;
  }

  .chevron {
    font-size: 10px;
    transition: transform 0.15s var(--move);
  }

  .chevron.open {
    transform: rotate(90deg);
  }
</style>
