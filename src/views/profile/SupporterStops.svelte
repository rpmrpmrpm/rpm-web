<script lang="ts">
  import { manageNote, type PaidStop, stopAt, STOPS, stopDetail, stopName } from '../../api/stops';
  import { session } from '../../app';
  import { icons } from '../../design/icons';
  import { currentLanguage, text } from '../../strings/loc';

  // The supporter slider: four amounts, from the free 25 GB to Unlimited. Someone who does not pay starts on
  // Unlimited and pays for the stop chosen through a Stripe checkout. Someone who pays through Stripe starts
  // on the stop paid for, and changes it here without leaving the app. A subscription that a store pays is
  // changed in that store, so the places that show this slider leave those accounts out.

  let user = $state.raw(session.user);
  $effect(() => session.onChange(() => (user = session.user)));

  const current = $derived(user?.storageStop ?? 'free');
  const paying = $derived(current !== 'free');

  const opening = session.user?.storageStop;
  let index = $state(STOPS.indexOf(opening && opening !== 'free' ? opening : 'unlimited'));
  const chosen = $derived(stopAt(index));
  const up = $derived(index > STOPS.indexOf(current));

  let busy = $state(false);
  // A change made from here: the stop changed to, and what to say about it while that stop is chosen.
  let done = $state<{ stop: PaidStop; line: string } | null>(null);
  let problem = $state('');

  const day = (seconds: number) =>
    new Date(seconds * 1000).toLocaleDateString(currentLanguage(), { day: 'numeric', month: 'long', year: 'numeric' });

  function choose(at: number) {
    index = at;
    problem = '';
  }

  async function start(stop: PaidStop) {
    busy = true;
    problem = '';
    if (!(await session.becomeSupporter(stop))) problem = text('Supporter_CheckoutFailed');
    busy = false;
  }

  async function change(stop: PaidStop) {
    busy = true;
    problem = '';
    const result = await session.changeStop(stop, up);
    if (result.kind === 'up') done = { stop, line: text('Supporter_ChangedUp', text(stopName(result.stop))) };
    else if (result.kind === 'same') done = { stop, line: text('Supporter_ChangeAlready', text(stopName(stop))) };
    else if (result.kind === 'down') done = { stop, line: text('Supporter_ChangedDown', day(result.keepsUntil), text(stopName(result.stop))) };
    else if (result.kind === 'declined') problem = text('Supporter_ChangeDeclined');
    else if (result.kind === 'none') problem = text('Supporter_NoSubscription');
    else if (result.kind === 'failed') problem = text('Supporter_ChangeFailed');
    busy = false;
  }

  async function manage() {
    busy = true;
    problem = '';
    const note = manageNote(await session.manageSubscription());
    if (note) problem = text(note);
    busy = false;
  }
</script>

<div class="stops">
  <p class="title">{text('Supporter_StopsTitle')}</p>
  <input
    class="slider"
    type="range"
    min="0"
    max={STOPS.length - 1}
    step="1"
    value={index}
    style:--fill="{(index / (STOPS.length - 1)) * 100}%"
    aria-label={text('Supporter_StopsTitle')}
    aria-valuetext={text(stopName(chosen))}
    oninput={(event) => choose(Number(event.currentTarget.value))}
  />
  <div class="names">
    {#each STOPS as stop, at (stop)}
      <button type="button" tabindex="-1" class="name" class:on={at === index} style:--at={at / (STOPS.length - 1)} onclick={() => choose(at)}>
        {text(stopName(stop))}
        {#if paying && stop === current}<small>{text('Supporter_YourStop')}</small>{/if}
      </button>
    {/each}
  </div>
  <p class="detail">{text(stopDetail(chosen))}</p>

  {#if done && done.stop === chosen}
    <p class="said" role="status">{done.line}</p>
  {:else if chosen === 'free'}
    {#if paying}
      <div class="row"><button class="glass-button" type="button" disabled={busy} onclick={manage}>{text('Supporter_Manage')}</button></div>
    {/if}
  {:else if !paying}
    <div class="row">
      <button class="glass-button" type="button" disabled={busy} onclick={() => start(chosen as PaidStop)}><i class="icon">{icons.heart}</i>{text('Cloud_BecomeSupporter')}</button>
    </div>
  {:else if chosen === current}
    <div class="row"><button class="glass-button" type="button" disabled={busy} onclick={manage}>{text('Supporter_Manage')}</button></div>
  {:else}
    <div class="row">
      <button class="glass-button" type="button" disabled={busy} onclick={() => change(chosen as PaidStop)}>{text('Supporter_ChangeTo', text(stopName(chosen)))}</button>
    </div>
    <p class="note">{text(up ? 'Supporter_ChangeUpNote' : 'Supporter_ChangeDownNote')}</p>
  {/if}
  {#if problem}<p class="error" role="alert">{problem}</p>{/if}
</div>

<style>
  .stops {
    display: flex;
    flex-direction: column;
    gap: 10px;
    width: 100%;
    max-width: 440px;
  }

  p {
    margin: 0;
  }

  .title {
    color: #fff;
    font-size: 14px;
  }

  .slider {
    width: 100%;
  }

  /* Each name stands under its place on the track. The thumb is 11px wide, so the places run from 5.5px
     to 5.5px before the end. The first and last names are held inside the edges. */
  .names {
    position: relative;
    height: 34px;
  }

  .name {
    position: absolute;
    top: 0;
    left: calc(5.5px + (100% - 11px) * var(--at));
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 2px;
    padding: 0;
    border: 0;
    background: none;
    color: rgb(255 255 255 / 0.53);
    font-size: 12px;
    white-space: nowrap;
    cursor: pointer;
    transform: translateX(-50%);
  }

  .name:first-child {
    left: 0;
    align-items: flex-start;
    transform: none;
  }

  .name:last-child {
    right: 0;
    left: auto;
    align-items: flex-end;
    transform: none;
  }

  .name.on {
    color: #fff;
  }

  small {
    font-size: 10.5px;
    color: rgb(255 255 255 / 0.53);
  }

  .detail {
    color: rgb(255 255 255 / 0.8);
    font-size: 13px;
  }

  .note,
  .said {
    color: rgb(255 255 255 / 0.53);
    font-size: 12px;
  }

  .said {
    color: #fff;
  }

  .row {
    display: flex;
    flex-wrap: wrap;
    gap: 10px;
    align-items: center;
  }

  .error {
    color: var(--error);
    font-size: 13px;
  }
</style>
