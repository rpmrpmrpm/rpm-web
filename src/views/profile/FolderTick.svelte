<script lang="ts">
  // The box of a folder in the folder picker, in the provider's colour. It shows one of three things: not
  // selected, partly selected, or selected. The box is drawn over a check box that keeps the keyboard and the
  // screen reader. The colours --p1, --p2 and --glow come from the window around it.
  import { tick } from 'svelte';

  import type { Selection } from '../../linked/folders';

  let {
    state,
    locked = false,
    label,
    onTick,
  }: {
    state: Selection;
    // The box shows its state and cannot be changed.
    locked?: boolean;
    label: string;
    onTick: () => void;
  } = $props();

  let box: HTMLInputElement;

  function draw() {
    box.checked = state === 'full';
    box.indeterminate = state === 'partial';
  }

  $effect(draw);

  // The browser changes the box itself on a click. It is set back to the state after the click is handled,
  // because a click that was refused changes no state, and then nothing else would draw the box again.
  async function clicked() {
    onTick();
    await tick();
    if (box) draw();
  }
</script>

<label class="tick" class:locked>
  <input bind:this={box} type="checkbox" disabled={locked} onchange={clicked} aria-label={label} />
  <span class="box"></span>
</label>

<style>
  .tick {
    position: relative;
    display: grid;
    flex: none;
    place-items: center;
    width: 18px;
    height: 18px;
    cursor: pointer;
  }

  .tick.locked {
    cursor: default;
  }

  input {
    position: absolute;
    inset: 0;
    margin: 0;
    opacity: 0;
    cursor: inherit;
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

  input:checked + .box,
  input:indeterminate + .box {
    border-color: var(--p1);
    box-shadow: 0 0 0 3px var(--glow);
    animation: pop 0.25s var(--move);
  }

  input:checked + .box {
    background: var(--p1) url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'%3E%3Cpath d='M4 8.5l2.6 2.6L12 5.6' fill='none' stroke='white' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E") center / 14px no-repeat;
  }

  input:indeterminate + .box {
    background: var(--p1) url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'%3E%3Cpath d='M4.5 8h7' fill='none' stroke='white' stroke-width='2' stroke-linecap='round'/%3E%3C/svg%3E") center / 14px no-repeat;
  }

  /* A locked box keeps its mark, so it does not look like a folder that is not selected. */
  .locked .box {
    opacity: 0.6;
  }

  input:focus-visible + .box {
    outline: 2px solid var(--p2);
    outline-offset: 2px;
  }

  @keyframes pop {
    50% {
      transform: scale(1.18);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    input:checked + .box,
    input:indeterminate + .box {
      animation: none;
    }
  }
</style>
