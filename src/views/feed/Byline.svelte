<script lang="ts">
  // A name and when it wrote. A supporter's name is gold. A developer's name is in the developers' colour with their
  // mark after it, in place of the gold.
  import { icons } from '../../design/icons';
  import { written } from '../../social/written';
  import { text } from '../../strings/loc';

  let { name, millis, gold, developer }: { name: string; millis: number; gold: boolean; developer: boolean } = $props();
</script>

<span class="byline">
  <span class="name" class:gold={gold && !developer} class:developer>{name}</span>
  {#if developer}<i class="icon mark" role="img" aria-label={text('Profile_Developer')}>{icons.code}</i>{/if}
  <span class="when">{written(millis)}</span>
</span>

<style>
  .byline {
    display: inline-flex;
    gap: 8px;
    align-items: baseline;
    min-width: 0;
    max-width: 100%;
  }

  .name {
    min-width: 0;
    overflow: hidden;
    color: #fff;
    font-size: var(--feed-name);
    font-weight: 600;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .name.gold {
    color: var(--feed-gold);
  }

  .name.developer,
  .mark {
    color: var(--feed-developer);
  }

  .mark {
    flex: none;
    font-size: var(--feed-glyph);
  }

  .when {
    flex: none;
    color: rgb(255 255 255 / 0.467);
    font-size: var(--feed-meta);
    white-space: nowrap;
  }
</style>
