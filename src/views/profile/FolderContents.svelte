<script lang="ts">
  // The right pane of the folder picker: what is directly in the chosen folder. A head with the folder's
  // cover and a line of facts, then its folders, which can be ticked and opened, then its audio files with
  // the track number and title read from each file name.
  //
  // state is the read of the folder: its contents, 'reading', 'failed', or undefined before the read
  // starts. The pane is drawn again for each folder, so its rows come in each time.
  import { fade, fly, scale } from 'svelte/transition';

  import type { DriveContents, DriveFolder } from '../../api/wire';
  import { icons } from '../../design/icons';
  import { say } from '../../linked/card';
  import { bytesText, nameOf, summaryLine } from '../../linked/picker';
  import { text } from '../../strings/loc';

  let {
    folder,
    rootName,
    state,
    ticked,
    onTick,
    onPick,
    onRetry,
  }: {
    // null is the root of the drive.
    folder: DriveFolder | null;
    rootName: string;
    state: DriveContents | 'reading' | 'failed' | undefined;
    ticked: (id: string) => boolean;
    onTick: (folder: DriveFolder, box: HTMLInputElement) => void;
    onPick: (folder: DriveFolder) => void;
    onRetry: () => void;
  } = $props();

  // Movement is left out for people who ask the system for less of it.
  const calm = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const ms = (time: number) => (calm ? 0 : time);
  // Rows come in one after another, and the twelfth and later all at once, so a long folder is not slow.
  const after = (index: number) => ms(Math.min(index, 12) * 22);

  // The folder the chosen folder is in: the drive itself for a folder at the top.
  const parentName = $derived.by(() => {
    if (!folder) return null;
    const parent = folder.path.replace(/\/+$/, '').slice(0, folder.path.replace(/\/+$/, '').lastIndexOf('/'));
    return parent ? nameOf(parent) : rootName;
  });
  const contents = $derived(typeof state === 'object' ? state : null);
  const line = $derived(contents ? summaryLine(contents, parentName) : parentName ? [parentName] : []);
</script>

<div class="head">
  {#if contents?.cover}
    <img class="cover" src={contents.cover} alt="" in:scale={{ start: 0.94, duration: ms(260) }} />
  {:else}
    <div class="cover none"><i class="icon">{icons.folderClosed}</i></div>
  {/if}
  <div class="facts">
    <h5>{folder?.name ?? rootName}</h5>
    {#if line.length}<p>{line.map((piece) => (typeof piece === 'string' ? piece : say(piece))).join(' · ')}</p>{/if}
  </div>
</div>

{#if state === 'failed'}
  <div class="failed" role="alert">
    <p class="error">{text('Linked_FolderFailed')}</p>
    <button class="glass-button" onclick={onRetry}><i class="icon">{icons.refresh}</i>{text('Linked_Retry')}</button>
  </div>
{:else if !contents}
  <!-- The folder is being read. -->
  <div class="rows" aria-busy="true">
    {#each [0, 1, 2, 3, 4, 5] as row (row)}
      <div class="skeleton" style:animation-delay="{row * 90}ms" style:width="{88 - ((row * 13) % 30)}%"></div>
    {/each}
  </div>
{:else if contents.folders.length === 0 && contents.files.length === 0}
  <p class="dim" in:fade={{ duration: ms(200) }}>{text('Linked_FolderEmpty')}</p>
{:else}
  <div class="rows">
    {#each contents.folders as child, index (child.id)}
      <div class="row folder" in:fly={{ y: 4, duration: ms(220), delay: after(index) }}>
        <label class="tick">
          <input type="checkbox" checked={ticked(child.id)} onchange={(event) => onTick(child, event.currentTarget)} aria-label={child.name} />
          <span class="box"></span>
        </label>
        <button class="open" onclick={() => onPick(child)}>
          <i class="icon glyph">{icons.folderClosed}</i><span class="name">{child.name}</span><i class="icon go">{icons.forward}</i>
        </button>
      </div>
    {/each}
    {#each contents.files as file, index (file.id)}
      <div class="row track" in:fly={{ y: 4, duration: ms(220), delay: after(contents.folders.length + index) }} title={file.name}>
        <span class="number">{file.number ?? ''}</span>
        <span class="name">{file.title}</span>
        {#if file.format}<span class="chip">{file.format}</span>{/if}
        <span class="size">{file.size > 0 ? say(bytesText(file.size)) : ''}</span>
      </div>
    {/each}
  </div>
{/if}

<style>
  .head {
    display: flex;
    gap: 14px;
    align-items: flex-end;
    padding: 6px 6px 12px;
    border-bottom: 1px solid rgb(255 255 255 / 0.12);
  }

  .cover {
    flex: none;
    width: 84px;
    height: 84px;
    border-radius: 6px;
    box-shadow: 0 4px 14px rgb(0 0 0 / 0.4);
    object-fit: cover;
  }

  .cover.none {
    display: grid;
    place-items: center;
    background: linear-gradient(135deg, color-mix(in srgb, var(--p1) 55%, #10131a), color-mix(in srgb, var(--p2) 35%, #10131a));
    color: rgb(255 255 255 / 0.7);
    font-size: 30px;
  }

  .facts {
    min-width: 0;
  }

  h5 {
    overflow: hidden;
    margin: 0;
    color: #fff;
    font-size: 18px;
    font-weight: 700;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .facts p {
    margin: 3px 0 0;
    color: rgb(255 255 255 / 0.72);
    font-size: 12px;
  }

  .rows {
    display: flex;
    flex-direction: column;
    gap: 1px;
    padding-top: 6px;
  }

  .row {
    display: flex;
    gap: 10px;
    align-items: center;
    min-width: 0;
    height: 28px;
    padding: 0 6px;
    border-radius: 6px;
    font-size: 12.5px;
  }

  .row:nth-child(odd) {
    background: rgb(255 255 255 / 0.03);
  }

  .open {
    display: flex;
    flex: 1;
    gap: 8px;
    align-items: center;
    min-width: 0;
    height: 100%;
    padding: 0;
    border: 0;
    background: none;
    color: inherit;
    font: inherit;
    text-align: left;
    cursor: pointer;
    transition: transform 0.2s var(--move);
  }

  .open:hover {
    transform: translateX(2px);
  }

  .glyph {
    color: var(--p2);
    font-size: 12px;
  }

  .go {
    margin-left: auto;
    color: rgb(255 255 255 / 0.35);
    font-size: 9px;
  }

  .name {
    flex: 1;
    overflow: hidden;
    min-width: 0;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .number {
    flex: none;
    width: 22px;
    color: rgb(255 255 255 / 0.45);
    font-size: 11px;
    text-align: right;
  }

  .chip {
    flex: none;
    padding: 1px 6px;
    border-radius: 6px;
    background: rgb(255 255 255 / 0.1);
    color: rgb(255 255 255 / 0.72);
    font-size: 10px;
    letter-spacing: 0.3px;
  }

  .size {
    flex: none;
    min-width: 52px;
    color: rgb(255 255 255 / 0.45);
    font-size: 11px;
    text-align: right;
  }

  .skeleton {
    height: 14px;
    margin: 7px 6px;
    border-radius: 7px;
    background: linear-gradient(90deg, rgb(255 255 255 / 0.05), rgb(255 255 255 / 0.13), rgb(255 255 255 / 0.05));
    background-size: 200% 100%;
    animation: shimmer 1.3s ease-in-out infinite;
  }

  @keyframes shimmer {
    from {
      background-position: 100% 0;
    }
    to {
      background-position: -100% 0;
    }
  }

  .failed {
    display: flex;
    flex-wrap: wrap;
    gap: 12px;
    align-items: center;
    padding: 12px 6px;
  }

  .error {
    margin: 0;
    color: var(--error);
    font-size: 12px;
  }

  .dim {
    margin: 12px 6px;
    color: rgb(255 255 255 / 0.55);
    font-size: 12px;
  }

  /* The tick: the box drawn in the provider's colour, over a check box that keeps the keyboard and the
     screen reader. Also in LinkedFolders.svelte; change both. */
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

  @media (prefers-reduced-motion: reduce) {
    .skeleton,
    .tick input:checked + .box {
      animation: none;
    }
  }
</style>
