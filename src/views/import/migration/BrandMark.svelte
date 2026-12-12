<script lang="ts">
  // The logo of an app rpm imports from, in the app's own colours, size pixels square. The shapes come from
  // brand-marks.generated.ts, as the desktop's BrandMarks.xaml. Playlist files have no app (mark is null), so
  // theirs is the file icon on a rust square, as on the desktop's playlist tile.
  import { BRAND_BOX, BRAND_CORNER, BRAND_LOGOS, type BrandLogo, type BrandPaint } from '../../../design/brand-marks.generated';
  import { icons } from '../../../design/icons';
  import type { BrandName } from '../../../migration/look';

  let { mark, size }: { mark: BrandName | null; size: number } = $props();

  // Gradient ids are global in a page, and one logo can be on screen more than once.
  const id = $props.id();
  const logo = $derived<BrandLogo | null>(mark ? BRAND_LOGOS[mark] : null);
  const solid = (fill: string | BrandPaint): fill is string => typeof fill === 'string';
</script>

{#snippet gradient(name: string, paint: BrandPaint)}
  <linearGradient id={name} x1="0" y1="0" x2={paint.corner ? 1 : 0} y2="1">
    <stop offset="0" stop-color={paint.from} />
    <stop offset="1" stop-color={paint.to} />
  </linearGradient>
{/snippet}

{#if logo}
  <svg class="mark" viewBox="0 0 {BRAND_BOX} {BRAND_BOX}" width={size} height={size} aria-hidden="true">
    <defs>
      {#if logo.square}{@render gradient(`${id}-square`, logo.square)}{/if}
      {#if !solid(logo.fill)}{@render gradient(`${id}-fill`, logo.fill)}{/if}
    </defs>
    {#if logo.square}
      <rect width={BRAND_BOX} height={BRAND_BOX} rx={BRAND_CORNER} ry={BRAND_CORNER} fill="url(#{id}-square)" />
    {/if}
    <path d={logo.d} fill={solid(logo.fill) ? logo.fill : `url(#${id}-fill)`} fill-rule={logo.evenOdd ? 'evenodd' : 'nonzero'} />
  </svg>
{:else}
  <span class="mark playlist" style:width="{size}px" style:height="{size}px" style:border-radius="{(size * BRAND_CORNER) / BRAND_BOX}px" aria-hidden="true">
    <i class="icon" style:font-size="{size * 0.45}px">{icons.file}</i>
  </span>
{/if}

<style>
  .mark {
    display: block;
    flex: none;
  }
  /* The same colours as the playlist tile in the desktop's MigrationDialog.xaml; change both. */
  .playlist {
    display: grid;
    place-items: center;
    background: linear-gradient(160deg, #e6a259, #b86a24);
    color: #fff6e8;
  }
</style>
