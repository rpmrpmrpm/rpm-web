<script lang="ts">
  import { FORGOT_PASSWORD, session } from '../../app';
  import { text } from '../../strings/loc';
  import Card from './Card.svelte';
  import PasswordField from './PasswordField.svelte';
  import Providers from './Providers.svelte';

  let {
    email = $bindable(),
    password = $bindable(),
    onSignUp,
  }: { email: string; password: string; onSignUp: () => void } = $props();

  let error = $state('');
  let busy = $state(false);

  async function signIn(event: SubmitEvent) {
    event.preventDefault();
    if (!email.trim() || !password) {
      error = text('Login_NeedFields');
      return;
    }
    busy = true;
    error = '';
    const refused = await session.signIn(email, password);
    busy = false;
    if (refused) error = text(refused);
  }

  const forgot = $derived(`${FORGOT_PASSWORD}?email=${encodeURIComponent(email.trim())}`);
</script>

<Card title={text('Login_Title')}>
  <p class="subtitle">{text('Login_Subtitle')}</p>

  <Providers bind:busy bind:error or="Login_Or" />

  <!-- The ids and names differ from those on the sign-up card, so password managers can tell the two apart. -->
  <form id="sign-in" onsubmit={signIn}>
    <div class="entry">
      <label for="email">{text('Login_Email')}</label>
      <input id="email" name="email" class="field" type="email" autocomplete="username" bind:value={email} />
    </div>
    <div class="entry">
      <div class="entry-head">
        <label for="current-password">{text('Login_Password')}</label>
        <a class="link" href={forgot}>{text('Login_Forgot')}</a>
      </div>
      <PasswordField kind="current-password" bind:value={password} />
    </div>
    {#if error}<p class="error" role="alert">{error}</p>{/if}
    <button class="glass-button primary" type="submit" disabled={busy}>{text('Login_SignIn')}</button>
  </form>

  <div class="new">
    <p>{text('Login_New')}</p>
    <button class="glass-button" onclick={onSignUp}>{text('SignUp_Create')}</button>
  </div>
</Card>

<style>
  p {
    margin: 0;
  }

  .subtitle {
    color: var(--text-soft);
    font-size: 13px;
    text-align: center;
  }

  form {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .error {
    color: var(--error);
    font-size: 13px;
  }

  .new {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding-top: 14px;
    border-top: 1px solid var(--hairline);
  }

  .new p {
    color: var(--text-soft);
    font-size: 13px;
    text-align: center;
  }
</style>
