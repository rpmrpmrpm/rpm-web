<script lang="ts">
  // Chooses the folders rpm reads in a linked Dropbox or OneDrive, as the desktop's picker does. The window
  // carries the provider's logo and colour.
  //
  // The left pane holds the folders rpm reads now, then the folders the cloud suggests because they hold
  // music (these can take 10 seconds on OneDrive), then the whole drive as a tree that reads one level each
  // time a folder is opened. The right pane shows what is directly in the chosen folder. The foot adds up
  // the tracks under the ticked folders.
  //
  // A folder can be on screen three times: in the top list, in the tree and in the right pane. Every box
  // reads the same tick from the choice, by folder id.
  //
  // One read of a folder gives both its folders, for the tree, and its files and cover, for the right pane.
  // The reads are kept by folder id, so an answer that arrives after another folder was chosen is kept
  // for that folder and shows nothing wrong. The right pane's folder is worked out each time from what is
  // known (chosenFolder), not set when a read arrives.
  //
  // Save sends the whole list. When the change removes tracks from the library, it asks first, with the
  // number from the cloud.
  //
  // A read of the suggestions, of the root or of a folder opened in the tree that fails is said once, at the
  // top of the window, with Try again, which runs every failed read again. What failed is worked out from
  // the reads, so a read that works on a later try is no longer said. The right pane says its own failure.
  // A count that fails is said at the foot, with its own Try again.
  //
  // What arrives on its own schedule: the suggestions, each folder's read, each count and the save. Each
  // changes only its own part of the window. An answer that arrives after the window closed is dropped
  // (gone).
  import { onDestroy, untrack } from 'svelte';
  import { fly } from 'svelte/transition';

  import type { DriveContents, DriveFolder, LinkedSourceEntry } from '../../api/wire';
  import { cloud } from '../../app';
  import { icons } from '../../design/icons';
  import { providerName } from '../../library/linked';
  import { brandOf } from '../../linked/brand';
  import { say, type Sentence } from '../../linked/card';
  import { flatten, FolderChoice, foldersView, MAX_FOLDERS, saveFolders, shortlist } from '../../linked/folders';
  import { chosenFolder, footerTotal, limiter, rowCount, totalText, type Tally } from '../../linked/picker';
  import { text } from '../../strings/loc';
  import Window from '../import/Window.svelte';
  import FolderContents from './FolderContents.svelte';

  let { entry, onClose }: { entry: LinkedSourceEntry; onClose: (saved: boolean) => void } = $props();

  // The picker is made for one account and is closed before another is chosen.
  const account = untrack(() => entry);
  const name = providerName(account.provider);
  const brand = brandOf(account.provider);
  const colours = `--p1: ${brand.p1}; --p2: ${brand.p2}; --glow: ${brand.glow}`;
  const choice = new FolderChoice(account.folders);
  // The choice is not reactive. Whatever reads it reads this as well, so it reads the choice again after
  // each change.
  let changes = $state(0);
  function ticked(id: string): boolean {
    void changes;
    return choice.isTicked(id);
  }

  const calm = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

  let suggested = $state.raw<DriveFolder[] | null>(null);
  let suggestFailed = $state(false);
  // Each folder read so far, by its id, or the state of its read. The root is under null.
  let contents = $state.raw(new Map<string | null, DriveContents | 'reading' | 'failed'>());
  // The folders of each folder read so far, by its id, for the tree. The root is under null.
  let levels = $state.raw(new Map<string | null, DriveFolder[]>());
  let open = $state.raw(new Set<string>());
  // The count of each folder that was ticked, by its id. A count is kept when the folder is unticked, so
  // ticking it again does not count again.
  let tallies = $state.raw(new Map<string, Tally>());
  // The folder the person chose for the right pane, or null until they choose one.
  let picked = $state.raw<DriveFolder | null>(null);
  // Folders whose read failed when they were opened in the tree. Try again opens them again.
  let openFailed = $state.raw(new Set<string>());
  // What the foot says in place of the total: the folder limit, or a save that failed.
  let notice = $state<string | null>(null);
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
  const rootFailed = $derived(contents.get(null) === 'failed');
  const failedReads = $derived((suggestFailed ? 1 : 0) + (rootFailed ? 1 : 0) + openFailed.size);
  const view = $derived(foldersView({ failedReads, suggestFailed, rootFailed, suggested, shortlisted: listed.length }));
  const chosen = $derived(chosenFolder(picked, account, suggested));
  const total = $derived.by(() => {
    void changes;
    return footerTotal(choice.ticked, tallies);
  });

  function adding<T>(set: ReadonlySet<T>, item: T): Set<T> {
    return new Set(set).add(item);
  }

  function without<T>(set: ReadonlySet<T>, item: T): Set<T> {
    const next = new Set(set);
    next.delete(item);
    return next;
  }

  async function readSuggested() {
    suggestFailed = false;
    suggested = null;
    try {
      const read = await cloud.suggestFolders(account.provider);
      if (!gone) suggested = read;
    } catch {
      if (!gone) suggestFailed = true;
    }
  }

  // Reads what is in folder id, or in the root for null, unless it is read or being read: two Try again
  // buttons for one folder start one read. A folder opened in the tree whose read fails is closed, and said
  // at the top unless the right pane shows it and says it there.
  async function read(id: string | null) {
    const known = contents.get(id);
    if (known === 'reading' || typeof known === 'object') return;
    contents = new Map(contents).set(id, 'reading');
    try {
      const answer = await cloud.folderContents(account.provider, id);
      if (gone) return;
      contents = new Map(contents).set(id, answer);
      levels = new Map(levels).set(id, answer.folders);
      if (id !== null) openFailed = without(openFailed, id);
      reveal(answer.folders);
    } catch {
      if (gone) return;
      contents = new Map(contents).set(id, 'failed');
      if (id !== null && open.has(id)) {
        open = without(open, id);
        if (id !== (chosen?.id ?? null)) openFailed = adding(openFailed, id);
      }
    }
  }

  function openFolder(id: string) {
    open = adding(open, id);
    openFailed = without(openFailed, id);
    void read(id);
  }

  function toggle(folder: DriveFolder) {
    if (open.has(folder.id)) open = without(open, folder.id);
    else void openFolder(folder.id);
  }

  // Opens each folder of level that the picked folder is in. Called for every level that is read, so a
  // folder picked from the top list is revealed as the levels above it arrive.
  function reveal(level: readonly DriveFolder[]) {
    if (!picked) return;
    const inside = picked.path.toLowerCase();
    const outer = level.filter((folder) => inside.startsWith(folder.path.toLowerCase().replace(/\/+$/, '') + '/'));
    if (outer.length > 0) open = new Set([...open, ...outer.map((folder) => folder.id)]);
  }

  // Shows the folder in the right pane, and opens it and the folders it is in, so the tree shows where it
  // is. Its read is the same one, so opening costs nothing more.
  function pick(folder: DriveFolder) {
    picked = folder;
    open = adding(open, folder.id);
    openFailed = without(openFailed, folder.id);
    for (const level of levels.values()) reveal(level);
  }

  // The right pane's folder, and every open folder, is read when it is not read yet.
  $effect(() => {
    const id = chosen?.id ?? null;
    if (!contents.has(id)) void read(id);
    for (const folder of open) if (!contents.has(folder)) void read(folder);
  });

  // A few counts at a time; the others show as counting until their turn.
  const counting = limiter(4);

  async function count(folder: { id: string; path: string }) {
    tallies = new Map(tallies).set(folder.id, 'counting');
    let tally: Tally;
    try {
      tally = await counting(() => (gone ? Promise.reject(new Error('closed')) : cloud.folderTally(account.provider, folder)));
    } catch {
      tally = 'failed';
    }
    if (!gone) tallies = new Map(tallies).set(folder.id, tally);
  }

  // Every ticked folder is counted once.
  $effect(() => {
    void changes;
    for (const folder of choice.ticked) if (!tallies.has(folder.id)) void count(folder);
  });

  function countAgain() {
    const next = new Map(tallies);
    for (const [id, tally] of tallies) if (tally === 'failed') next.delete(id);
    tallies = next;
  }

  // The reads run side by side, so a slow read of the suggestions does not hold back the tree.
  function retry() {
    if (suggestFailed) void readSuggested();
    if (rootFailed) void read(null);
    for (const id of openFailed) openFolder(id);
  }

  // box: the box that was clicked. A folder past MAX_FOLDERS is not ticked, and the box is unticked again
  // here, because the value it reads from the choice did not change and so is not drawn again.
  function tick(folder: DriveFolder, box: HTMLInputElement) {
    notice = null;
    if (!choice.set(folder, box.checked)) {
      box.checked = false;
      notice = text('Linked_FolderLimit', MAX_FOLDERS);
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
    notice = null;
    const end = await saveFolders(account, choice, cloud, (said) => new Promise<boolean>((answer) => (question = { said, answer })));
    saving = false;
    if (gone) return;
    if (end === 'saved') onClose(true);
    else if (end === 'failed') notice = text('Linked_SaveFailed');
  }

  const coverOf = (id: string): string | null => {
    const read = contents.get(id);
    return typeof read === 'object' ? read.cover : null;
  };
  const countOf = (id: string): Sentence | null => (ticked(id) ? rowCount(tallies.get(id)) : null);
  // "Vinyl rips / 2024" for "/Vinyl rips/2024".
  const pathLabel = (path: string) => path.replace(/^\/+/, '').split('/').join(' / ');

  void readSuggested();
  void read(null);
</script>

{#snippet row(folder: DriveFolder, label: string, depth: number | null)}
  {@const counted = countOf(folder.id)}
  {@const cover = coverOf(folder.id)}
  <div class="row" class:chosen={chosen?.id === folder.id} style:padding-left="{6 + (depth ?? 0) * 18}px" in:fly={{ x: -8, duration: calm ? 0 : 200 }}>
    {#if depth !== null}
      {@const empty = levels.get(folder.id)?.length === 0}
      {@const isOpen = open.has(folder.id)}
      <button
        class="opener"
        class:empty
        disabled={empty || contents.get(folder.id) === 'reading'}
        aria-expanded={isOpen}
        aria-label={text(isOpen ? 'Playlists_Collapse' : 'Playlists_Expand')}
        title={text(isOpen ? 'Playlists_Collapse' : 'Playlists_Expand')}
        onclick={() => toggle(folder)}><i class="icon chevron" class:open={isOpen}>{icons.forward}</i></button
      >
    {/if}
    <label class="tick">
      <input type="checkbox" checked={ticked(folder.id)} onchange={(event) => tick(folder, event.currentTarget)} aria-label={label} />
      <span class="box"></span>
    </label>
    <button class="name" onclick={() => pick(folder)}>
      {#if cover}<img class="thumb" src={cover} alt="" />{/if}<span>{label}</span>
    </button>
    {#if counted}<span class="count">{say(counted)}</span>{/if}
  </div>
{/snippet}

<!-- A provider without a logo has the folder glyph, as other windows do, and no empty place for a logo. -->
{#snippet logo()}
  <img class="logo" src={brand.logo} alt="" />
{/snippet}

<Window
  title={name}
  tint={brand.head}
  mark={brand.logo ? logo : undefined}
  glyph={brand.logo ? undefined : icons.folderClosed}
  minWidth={640}
  maxWidth={980}
  minHeight={480}
  openHeight={640}
  onClose={() => onClose(false)}
>
  {#snippet trailing()}
    <div class="who">
      {#if account.accountName}<b>{account.accountName}</b>{/if}
      <span>{text('Linked_FoldersIntro')}</span>
    </div>
  {/snippet}

  <div class="picker" style={colours}>
    <!-- An error is said as an error, never as "no folders found". -->
    {#if view.failed}
      <div class="failed" role="alert">
        <p class="error">{text('Linked_FoldersFailed')}</p>
        <button class="glass-button" onclick={retry}><i class="icon">{icons.refresh}</i>{text('Linked_Retry')}</button>
      </div>
    {/if}

    <div class="panes">
      <section class="pane">
        {#if view.suggested !== 'hidden'}
          <h5>{text('Linked_Suggested')}</h5>
          {#each listed as folder (folder.id)}
            {@render row(folder, pathLabel(folder.path), null)}
          {/each}
          {#if view.suggested === 'looking'}
            <p class="dim looking">{text('Linked_Looking')}</p>
          {:else if view.suggested === 'none'}
            <p class="dim">{text('Linked_NoSuggestions')}</p>
          {/if}
        {/if}

        {#if view.tree}
          <h5 class="all">{text('Linked_AllFolders')}</h5>
          {#each rows as tree (tree.folder.id)}
            {@render row(tree.folder, tree.folder.name, tree.depth)}
          {/each}
        {/if}
      </section>

      <section class="pane">
        {#key chosen?.id ?? null}
          <FolderContents
            folder={chosen}
            rootName={name}
            state={contents.get(chosen?.id ?? null)}
            {ticked}
            onTick={tick}
            onPick={pick}
            onRetry={() => void read(chosen?.id ?? null)}
          />
        {/key}
      </section>
    </div>
  </div>

  {#snippet leading()}
    <div class="foot" style={colours}>
      {#if question}
        <p class="said">{say(question.said)}</p>
      {:else if notice}
        <p class="error" role="alert">{notice}</p>
      {:else}
        <p class="total" class:failed={total.kind === 'failed'}>
          <span>{totalText(total).map(say).join(' · ')}</span>
          {#if total.kind === 'counting'}<span class="bar"><i></i></span>{/if}
        </p>
        {#if total.kind === 'failed'}
          <button class="glass-button" onclick={countAgain}><i class="icon">{icons.refresh}</i>{text('Linked_Retry')}</button>
        {/if}
      {/if}
    </div>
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
  .logo {
    width: 70px;
    height: 60px;
  }

  .who {
    display: flex;
    flex-direction: column;
    gap: 2px;
    color: rgb(255 255 255 / 0.72);
    font-size: 12px;
    line-height: 1.35;
  }

  .who b {
    overflow: hidden;
    color: rgb(255 255 255 / 0.94);
    font-size: 13px;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .picker {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: 10px;
    min-height: 0;
  }

  .panes {
    display: grid;
    flex: 1;
    grid-template-columns: 0.95fr 1.25fr;
    gap: 14px;
    min-height: 0;
  }

  .pane {
    min-height: 0;
    padding: 8px;
    overflow-y: auto;
    border-radius: 12px;
    background: rgb(0 0 0 / 0.22);
  }

  h5 {
    margin: 6px;
    color: rgb(255 255 255 / 0.45);
    font-size: 11px;
    font-weight: 600;
    letter-spacing: 0.8px;
    text-transform: uppercase;
  }

  h5.all {
    margin-top: 14px;
  }

  p {
    margin: 0;
    font-size: 13px;
  }

  .dim {
    margin: 4px 8px;
    color: rgb(255 255 255 / 0.55);
    font-size: 12px;
  }

  .looking {
    animation: breathe 1.6s ease-in-out infinite alternate;
  }

  @keyframes breathe {
    from {
      opacity: 0.45;
    }
    to {
      opacity: 1;
    }
  }

  .error {
    color: var(--error);
    font-size: 12px;
  }

  .failed {
    display: flex;
    gap: 12px;
    align-items: center;
  }

  .said {
    color: var(--text-soft);
  }

  .row {
    display: flex;
    gap: 6px;
    align-items: center;
    min-width: 0;
    height: 30px;
    padding-right: 8px;
    border-radius: 8px;
    font-size: 13px;
    transition:
      background 0.2s,
      transform 0.2s var(--move);
  }

  .row:hover {
    background: rgb(255 255 255 / 0.07);
    transform: translateX(2px);
  }

  .row.chosen {
    background: color-mix(in srgb, var(--p1) 30%, transparent);
  }

  .name {
    display: flex;
    flex: 1;
    gap: 8px;
    align-items: center;
    min-width: 0;
    height: 100%;
    padding: 0 2px;
    border: 0;
    background: none;
    color: inherit;
    font: inherit;
    text-align: left;
    cursor: pointer;
  }

  .name span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .thumb {
    flex: none;
    width: 18px;
    height: 18px;
    border-radius: 3px;
    box-shadow: 0 2px 6px rgb(0 0 0 / 0.35);
    object-fit: cover;
    animation: arrive 0.3s var(--move);
  }

  @keyframes arrive {
    from {
      opacity: 0;
      transform: scale(0.7);
    }
  }

  .count {
    flex: none;
    color: rgb(255 255 255 / 0.45);
    font-size: 11px;
    white-space: nowrap;
  }

  .opener {
    display: grid;
    flex: none;
    place-items: center;
    width: 18px;
    height: 22px;
    padding: 0;
    border: 0;
    background: none;
    color: rgb(255 255 255 / 0.45);
    cursor: pointer;
  }

  /* A folder with no folders in it has nothing to open. */
  .opener.empty {
    visibility: hidden;
  }

  .chevron {
    font-size: 9px;
    transition: transform 0.15s var(--move);
  }

  .chevron.open {
    transform: rotate(90deg);
  }

  /* The tick: the box drawn in the provider's colour, over a check box that keeps the keyboard and the
     screen reader. Also in FolderContents.svelte; change both. */
  .tick {
    position: relative;
    display: grid;
    flex: none;
    place-items: center;
    width: 18px;
    height: 18px;
    cursor: pointer;
  }

  .tick input {
    position: absolute;
    inset: 0;
    margin: 0;
    opacity: 0;
    cursor: pointer;
  }

  .box {
    width: 16px;
    height: 16px;
    box-sizing: border-box;
    border: 1.5px solid rgb(255 255 255 / 0.4);
    border-radius: 5px;
    transition:
      background 0.15s,
      border-color 0.15s,
      box-shadow 0.2s;
  }

  .tick input:checked + .box {
    border-color: var(--p1);
    background: var(--p1) url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'%3E%3Cpath d='M4 8.5l2.6 2.6L12 5.6' fill='none' stroke='white' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E") center / 14px no-repeat;
    box-shadow: 0 0 0 3px var(--glow);
    animation: pop 0.25s var(--move);
  }

  .tick input:focus-visible + .box {
    outline: 2px solid var(--p2);
    outline-offset: 2px;
  }

  @keyframes pop {
    50% {
      transform: scale(1.18);
    }
  }

  .foot {
    display: flex;
    flex-wrap: wrap;
    gap: 12px;
    align-items: center;
  }

  .total {
    display: flex;
    gap: 10px;
    align-items: center;
    color: rgb(255 255 255 / 0.72);
    font-size: 12.5px;
  }

  .total.failed {
    color: var(--error);
  }

  /* Moves while the ticked folders are counted, and is gone when the total is known. */
  .bar {
    position: relative;
    display: inline-block;
    width: 120px;
    height: 4px;
    overflow: hidden;
    border-radius: 2px;
    background: rgb(255 255 255 / 0.12);
  }

  .bar i {
    position: absolute;
    inset: 0 auto 0 0;
    width: 40%;
    border-radius: 2px;
    background: linear-gradient(90deg, var(--p1), var(--p2));
    animation: sweep 1.4s ease-in-out infinite;
  }

  @keyframes sweep {
    from {
      transform: translateX(-100%);
    }
    to {
      transform: translateX(250%);
    }
  }

  @media (max-width: 699px) {
    .panes {
      grid-template-columns: 1fr;
      grid-template-rows: minmax(0, 1fr) minmax(0, 1fr);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .looking,
    .thumb,
    .tick input:checked + .box,
    .bar i {
      animation: none;
    }

    .row,
    .row:hover {
      transition: none;
      transform: none;
    }
  }
</style>
