<script lang="ts">
  // The Apple and Google buttons over the email form of an account card, and the divider under them.
  // A new account is made for a new address, so the sign-up card shows them as well.
  import { session } from '../../app';
  import { text } from '../../strings/loc';

  let {
    busy = $bindable(),
    error = $bindable(),
    or,
  }: { busy: boolean; error: string; or: 'Login_Or' | 'SignUp_OrEmail' } = $props();

  async function social(provider: 'Apple' | 'Google') {
    busy = true;
    error = '';
    const refused = await session.startSocialSignIn(provider);
    if (refused) {
      busy = false;
      error = text(refused);
    }
  }
</script>

<p class="label">{text('Login_ContinueWith')}</p>
<div class="providers">
  <!-- Apple comes first and the two are equal, as the store rules for the apps require. -->
  <button class="glass-button" type="button" disabled={busy} onclick={() => social('Apple')}>
    <span class="mark">&#xf179;</span>{text('Login_Apple')}
  </button>
  <button class="glass-button" type="button" disabled={busy} onclick={() => social('Google')}>
    <span class="mark">&#xf1a0;</span>{text('Login_Google')}
  </button>
</div>
<div class="or"><span>{text(or)}</span></div>

<style>
  .label {
    margin: 0;
    color: var(--text-faint);
    font-size: 11px;
    letter-spacing: 0.085em;
    text-align: center;
  }

  .providers {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 10px;
  }

  .mark {
    margin-right: 2px;
    font: 400 16px 'FA Brands';
  }

  .or {
    display: flex;
    align-items: center;
    gap: 10px;
    color: var(--text-faint);
    font-size: 12px;
  }

  .or::before,
  .or::after {
    content: '';
    flex: 1;
    height: 1px;
    background: var(--hairline);
  }
</style>
