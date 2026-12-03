<script lang="ts">
  // The 40 picture at the front of a search row: round for a person, square for everything else, so an artist
  // reads apart from the records, playlists and genres around them. The glyph stands until the picture comes, and
  // stays where none does.
  // again: how to hear that a whole answer arrived after the partial one the picture came from. The picture is
  // loaded again then, and cross-fades where it differs.
  import { picture as crossing } from '../picture';
  import { alreadyWhole, readWhole } from '../whole';

  let {
    load = null,
    again = null,
    glyph,
    round = false,
  }: { load?: (() => Promise<string | null>) | null; again?: ((load: () => void) => () => void) | null; glyph: string; round?: boolean } = $props();

  let picture = $state<string | null>(null);

  $effect(() => {
    const asking = load;
    const hear = again ?? alreadyWhole;
    picture = null;
    if (!asking) return;
    return readWhole(asking, hear, (url) => (picture = url));
  });
</script>

<span class="thumb" class:round>
  <i class="icon">{glyph}</i>
  {#if picture}<img use:crossing={picture} alt="" />{/if}
</span>

<style>
  .thumb {
    position: relative;
    display: grid;
    flex: none;
    place-items: center;
    width: 40px;
    height: 40px;
    overflow: hidden;
    border-radius: 6px;
    background: rgb(255 255 255 / 0.078);
  }

  .thumb.round {
    border-radius: 50%;
  }

  .icon {
    color: rgb(255 255 255 / 0.333);
    font-size: 15px;
  }

  img {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
</style>
