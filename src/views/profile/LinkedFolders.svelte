<script lang="ts">
  // Chooses the folders rpm reads in a linked Dropbox or OneDrive, as the desktop's picker does. The window
  // carries the provider's logo and colour.
  //
  // The left pane holds the whole drive as a tree that reads one level each time a folder is opened. Below the
  // tree are the selected folders, so a folder deep in the drive can be deselected without opening the tree.
  // They are below it so that selecting a folder never moves the tree. The right pane shows what is directly
  // in the chosen folder. The foot adds up the tracks under the selected folders.
  //
  // A folder can be on screen three times: in the tree, in the selected folders and in the right pane. Every
  // box reads the same state from the choice (see FolderChoice). A folder inside a selected one is selected
  // with it and can be left out of it, and its box cannot be changed while the selected one is counted.
  //
  // Every wait says what it waits for: the drive or the folder by name, the count on the row of the folder that
  // is counted, and the save at the foot. A row shows one record at a time.
  //
  // One read of a folder gives both its folders, for the tree, and its files and cover, for the right pane.
  // The reads are kept by folder id, so an answer that arrives after another folder was chosen is kept
  // for that folder and shows nothing wrong. The right pane's folder is worked out each time from what is
  // known (chosenFolder), not set when a read arrives.
  //
  // Save sends the whole choice, and does not wait for the reads and counts on screen. When the change removes
  // tracks from the library, it asks first, with the number from the cloud. With nothing ticked and no folders
  // saved for the account, Save is off, because it would add no music (canSave).
  //
  // A read of the root or of a folder opened in the tree that fails is said once, at the top of the window,
  // with Try again, which runs every failed read again. What failed is worked out from the reads, so a read
  // that works on a later try is no longer said. The right pane says its own failure. A count that fails is
  // said at the foot, with its own Try again.
  //
  // What arrives on its own schedule: each folder's read, each count and the save. Each changes only its own
  // part of the window. An answer that arrives after the window closed is dropped (gone).
  import { onDestroy, untrack } from 'svelte';
  import { fly } from 'svelte/transition';

  import type { DriveContents, DriveFolder, LinkedSourceEntry } from '../../api/wire';
  import { cloud } from '../../app';
  import { icons } from '../../design/icons';
  import { providerName } from '../../library/linked';
  import { brandOf } from '../../linked/brand';
  import { say, type Sentence } from '../../linked/card';
  import { canSave, flatten, FolderChoice, foldersView, MAX_FOLDERS, MAX_LEFT_OUT, saveFolders, type Selection } from '../../linked/folders';
  import { chosenFolder, footerTotal, isInside, limiter, nameOf, rowCount, tallyOf, totalText, type Tally } from '../../linked/picker';
  import { text } from '../../strings/loc';
  import Window from '../import/Window.svelte';
  import RecordSpinner from '../library/RecordSpinner.svelte';
  import FolderContents from './FolderContents.svelte';
  import FolderTick from './FolderTick.svelte';

  let { entry, onClose }: { entry: LinkedSourceEntry; onClose: (saved: boolean) => void } = $props();

  // The picker is made for one account and is closed before another is chosen.
  const account = untrack(() => entry);
  const name = providerName(account.provider);
  const brand = brandOf(account.provider);
  const colours = `--p1: ${brand.p1}; --p2: ${brand.p2}; --glow: ${brand.glow}`;
  const choice = new FolderChoice(account.folders, account.excluded);
  // The choice is not reactive. Whatever reads it reads this as well, so it reads the choice again after
  // each change.
  let changes = $state(0);
  function selection(folder: DriveFolder): Selection {
    void changes;
    return choice.of(folder);
  }

  const calm = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

  // Each folder read so far, by its id, or the state of its read. The root is under null.
  let contents = $state.raw(new Map<string | null, DriveContents | 'reading' | 'failed'>());
  // The folders of each folder read so far, by its id, for the tree. The root is under null.
  let levels = $state.raw(new Map<string | null, DriveFolder[]>());
  let open = $state.raw(new Set<string>());
  // The count of each folder that was selected or left out, by its id, with everything in it. A count is kept
  // when the folder is deselected, so selecting it again does not count again.
  let tallies = $state.raw(new Map<string, Tally>());
  // The folder the person chose for the right pane, or null until they choose one.
  let picked = $state.raw<DriveFolder | null>(null);
  // Folders whose read failed when they were opened in the tree. Try again opens them again.
  let openFailed = $state.raw(new Set<string>());
  // What the foot says in place of the total: a limit, or a save that failed.
  let notice = $state<string | null>(null);
  let saving = $state(false);
  // The question Save asks before it removes tracks, and the answer it waits for.
  let question = $state.raw<{ said: Sentence; answer: (yes: boolean) => void } | null>(null);
  let gone = false;

  onDestroy(() => {
    gone = true;
    question?.answer(false);
  });

  const rows = $derived(flatten(levels, open));
  const rootRead = $derived(contents.get(null));
  const view = $derived(foldersView((rootRead === 'failed' ? 1 : 0) + openFailed.size, rootRead === 'failed'));
  const chosen = $derived(chosenFolder(picked, account));
  const selected = $derived.by(() => {
    void changes;
    return choice.ticked.map((folder): DriveFolder => ({ id: folder.id, path: folder.path, name: nameOf(folder.path) }));
  });
  const total = $derived.by(() => {
    void changes;
    return footerTotal(choice.ticked, choice.leftOut, tallies);
  });
  // Save waits for a ticked folder when the account has none saved. The foot says why (Linked_ReadsNone).
  const savable = $derived.by(() => {
    void changes;
    return canSave(choice.ticked, account.folders);
  });

  function adding<T>(set: ReadonlySet<T>, item: T): Set<T> {
    return new Set(set).add(item);
  }

  function without<T>(set: ReadonlySet<T>, item: T): Set<T> {
    const next = new Set(set);
    next.delete(item);
    return next;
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
  // folder picked from the selected folders is revealed as the levels above it arrive.
  function reveal(level: readonly DriveFolder[]) {
    const inside = picked?.path;
    if (!inside) return;
    const outer = level.filter((folder) => isInside(inside, folder.path));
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

  // Every selected folder is counted once, and every folder left out of one, which is taken off it.
  $effect(() => {
    void changes;
    for (const folder of [...choice.ticked, ...choice.leftOut]) if (!tallies.has(folder.id)) void count(folder);
  });

  function countAgain() {
    const next = new Map(tallies);
    for (const [id, tally] of tallies) if (tally === 'failed') next.delete(id);
    tallies = next;
  }

  function retry() {
    if (rootRead === 'failed') void read(null);
    for (const id of openFailed) openFolder(id);
  }

  // The box still shows that the folder is selected with the one around it.
  function locked(folder: DriveFolder): boolean {
    void changes;
    const around = choice.around(folder);
    return around !== null && tallies.get(around.id) === 'counting';
  }

  // The box of a row was clicked. A selected folder is deselected, and any other folder is selected, also a
  // partly selected one. listed: the row is one of the selected folders, which is always deselected, because it
  // is there to take the folder out of the list. A change the choice refuses is said at the foot.
  function change(folder: DriveFolder, listed = false) {
    // The choice is on its way to the cloud, so a change now would be shown and not saved.
    if (saving) return;
    notice = null;
    if (listed || choice.of(folder) === 'full') {
      if (!choice.deselect(folder))
        notice = choice.canLeaveOut ? text('Linked_LeaveOutLimit', MAX_LEFT_OUT) : text('Linked_CannotLeaveOut', nameOf(choice.around(folder)?.path ?? ''));
    } else if (!choice.select(folder)) {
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
  // The count on the row of a selected folder: its words, 'counting', or null for a folder that has none.
  function countOf(folder: DriveFolder): Sentence | 'counting' | null {
    void changes;
    if (!choice.isTicked(folder.id)) return null;
    const tally = tallyOf(folder, choice.ticked, choice.leftOut, tallies);
    return tally === 'counting' ? tally : rowCount(tally);
  }

  // "Vinyl rips / 2024" for "/Vinyl rips/2024".
  const pathLabel = (path: string) => path.replace(/^\/+/, '').split('/').join(' / ');

  void read(null);
</script>

<!-- depth: how deep the folder is in the tree, or null for a row of the selected folders. -->
{#snippet row(folder: DriveFolder, label: string, depth: number | null)}
  {@const counted = countOf(folder)}
  {@const cover = coverOf(folder.id)}
  {@const reading = depth !== null && contents.get(folder.id) === 'reading'}
  <div class="row" class:chosen={chosen?.id === folder.id} style:padding-left="{6 + (depth ?? 0) * 18}px" in:fly={{ x: -8, duration: calm ? 0 : 200 }}>
    {#if depth !== null}
      {@const empty = levels.get(folder.id)?.length === 0}
      {@const isOpen = open.has(folder.id)}
      <button
        class="opener"
        class:empty
        disabled={empty || reading}
        aria-expanded={isOpen}
        aria-busy={reading}
        aria-label={text(isOpen ? 'Playlists_Collapse' : 'Playlists_Expand')}
        title={text(isOpen ? 'Playlists_Collapse' : 'Playlists_Expand')}
        onclick={() => toggle(folder)}
        >{#if reading}<RecordSpinner size={14} />{:else}<i class="icon chevron" class:open={isOpen}>{icons.forward}</i>{/if}</button
      >
    {/if}
    <FolderTick state={selection(folder)} locked={locked(folder)} {label} onTick={() => change(folder, depth === null)} />
    <button class="name" onclick={() => pick(folder)}>
      {#if cover}<img class="thumb" src={cover} alt="" />{/if}<span class="label">{label}</span>
      {#if counted === 'counting'}
        {#if !reading}<RecordSpinner size={14} />{/if}
      {:else if counted}<span class="count">{say(counted)}</span>{/if}
    </button>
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
    {#if account.accountName}<b class="who">{account.accountName}</b>{/if}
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
      <section class="pane left">
        <div class="tree">
          {#if view.tree}
            <h5>
              {text('Linked_AllFolders')}
              {#if rootRead === undefined || rootRead === 'reading'}
                <span class="busy" role="status"><RecordSpinner size={14} />{text('Linked_ReadingFolder', name)}</span>
              {/if}
            </h5>
            {#each rows as tree (tree.folder.id)}
              {@render row(tree.folder, tree.folder.name, tree.depth)}
            {/each}
          {/if}
        </div>

        <div class="selected">
          <h5>{text('Linked_Selected')}</h5>
          {#each selected as folder (folder.id)}
            {@render row(folder, pathLabel(folder.path), null)}
          {:else}
            <p class="dim">{text('Linked_SelectAbove')}</p>
          {/each}
        </div>
      </section>

      <section class="pane">
        {#key chosen?.id ?? null}
          <FolderContents
            folder={chosen}
            rootName={name}
            state={contents.get(chosen?.id ?? null)}
            {selection}
            {locked}
            onTick={change}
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
      {:else if saving}
        <p class="total" role="status"><span>{text('Linked_Saving')}</span><span class="bar"><i></i></span></p>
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
      <button class="glass-button primary" disabled={saving || !savable} onclick={save}><i class="icon">{icons.check}</i>{text('Linked_Save')}</button>
    {/if}
  {/snippet}
</Window>

<style>
  .logo {
    width: 70px;
    height: 60px;
  }

  .who {
    overflow: hidden;
    align-self: center;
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

  /* The tree scrolls by itself, so the selected folders stay in view below it. */
  .left {
    display: flex;
    flex-direction: column;
    padding: 0;
    overflow: hidden;
  }

  .tree {
    flex: 1;
    min-height: 0;
    padding: 8px;
    overflow-y: auto;
  }

  .selected {
    flex: none;
    max-height: 38%;
    padding: 4px 8px 8px;
    overflow-y: auto;
    border-top: 1px solid rgb(255 255 255 / 0.12);
  }

  h5 {
    margin: 6px;
    color: rgb(255 255 255 / 0.45);
    font-size: 11px;
    font-weight: 600;
    letter-spacing: 0.8px;
    text-transform: uppercase;
  }

  h5 .busy {
    display: inline-flex;
    gap: 6px;
    align-items: center;
    margin-left: 10px;
    color: rgb(255 255 255 / 0.72);
    font-weight: 400;
    letter-spacing: 0;
    text-transform: none;
    vertical-align: middle;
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

  .name .label {
    flex: 1;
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
    .thumb,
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
