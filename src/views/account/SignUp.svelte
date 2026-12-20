<script lang="ts">
  import { tick } from 'svelte';
  import { PRIVACY, session, TERMS } from '../../app';
  import { icons } from '../../design/icons';
  import { text, textParts } from '../../strings/loc';
  import Card from './Card.svelte';
  import PasswordField from './PasswordField.svelte';
  import { meetsPasswordRules, PASSWORD_RULES, SAFARI_PASSWORD_RULES } from './password-rules';
  import Providers from './Providers.svelte';

  let {
    email = $bindable(),
    password = $bindable(),
    onBack,
  }: { email: string; password: string; onBack: () => void } = $props();

  let name = $state('');
  let code = $state('');
  let waitingForCode = $state(false);
  let message = $state('');
  let busy = $state(false);
  let emailField = $state<HTMLInputElement>();

  // A code typed or pasted with spaces in it ("123 456") is still the code.
  const digits = (typed: string) => typed.replace(/\s+/g, '');

  async function create(event: SubmitEvent) {
    event.preventDefault();
    if (!name.trim() || !email.trim() || !password) {
      message = text('SignUp_NeedFields');
      return;
    }
    if (!meetsPasswordRules(password)) {
      message = text('SignUp_WeakPassword');
      return;
    }
    busy = true;
    message = '';
    const refused = await session.signUp(name, email, password);
    busy = false;
    if (refused) message = text(refused);
    else waitingForCode = true;
  }

  async function confirm(event: SubmitEvent) {
    event.preventDefault();
    if (busy) return;
    if (!digits(code)) {
      message = text('SignUp_NeedCode');
      return;
    }
    busy = true;
    message = '';
    const refused = await session.confirmSignUp(email, digits(code));
    if (refused) {
      busy = false;
      message = text(refused);
      return;
    }
    const failed = await session.signIn(email, password);
    busy = false;
    if (failed) message = text(failed);
  }

  // Six digits are a whole code, so the form sends itself: a code pasted or filled in from the mail needs no click.
  function sendWhenWhole(event: Event & { currentTarget: HTMLInputElement }) {
    if (!busy && /^\d{6}$/.test(digits(event.currentTarget.value))) event.currentTarget.form?.requestSubmit();
  }

  async function resend() {
    message = text((await session.resendCode(email)) ?? 'SignUp_CodeResent');
  }

  // Back to the form, with everything typed still in it, to correct the address.
  async function changeEmail() {
    waitingForCode = false;
    message = '';
    code = '';
    await tick();
    emailField?.focus();
    emailField?.select();
  }
</script>

<Card title={text('SignUp_Button')}>
  {#if waitingForCode}
    <form id="sign-up-code" onsubmit={confirm}>
      <h2>{text('SignUp_CheckEmail')}</h2>
      <p class="subtitle">
        {#each textParts('SignUp_CodeSentTo') as part}
          {#if part === 0}<strong>{email.trim()}</strong>{:else}{part}{/if}
        {/each}
        <br />
        {text('SignUp_WrongAddress')}
        <button class="link" type="button" onclick={changeEmail}>{text('SignUp_ChangeEmail')}</button>
      </p>
      <label class="hidden" for="code">{text('SignUp_Code')}</label>
      <input
        id="code"
        name="code"
        class="field code"
        inputmode="numeric"
        autocomplete="one-time-code"
        placeholder="000000"
        bind:value={code}
        oninput={sendWhenWhole}
      />
      {#if message}<p class="message" role="alert">{message}</p>{/if}
      <button class="glass-button primary" type="submit" disabled={busy}>{text('SignUp_Confirm')}</button>
      <p class="subtitle">
        {text('SignUp_NoEmail')}
        <button class="link" type="button" onclick={resend}>{text('SignUp_Resend')}</button>
      </p>
    </form>
  {:else}
    <p class="subtitle">{text('SignUp_Intro')}</p>

    <Providers bind:busy bind:error={message} or="SignUp_OrEmail" />

    <form id="sign-up" onsubmit={create}>
      <div class="entry">
        <label for="full-name">{text('SignUp_Name')}</label>
        <input id="full-name" name="full-name" class="field" autocomplete="name" bind:value={name} />
      </div>
      <div class="entry">
        <label for="sign-up-email">{text('Login_Email')}</label>
        <input
          id="sign-up-email"
          name="sign-up-email"
          class="field"
          type="email"
          autocomplete="username"
          bind:value={email}
          bind:this={emailField}
        />
      </div>
      <div class="entry">
        <label for="new-password">{text('Login_Password')}</label>
        <PasswordField kind="new-password" rules={SAFARI_PASSWORD_RULES} describedBy="password-rules" bind:value={password} />
        <ul id="password-rules" class="rules">
          {#each PASSWORD_RULES as rule (rule.key)}
            {@const met = rule.met(password)}
            <li class:met>
              <span class="tick" aria-hidden="true"><i class="icon">{icons.check}</i></span>{text(rule.key)}
              <span class="hidden">{text(met ? 'SignUp_RuleDone' : 'SignUp_RuleNotYet')}</span>
            </li>
          {/each}
        </ul>
      </div>
      {#if message}<p class="message" role="alert">{message}</p>{/if}
      <button class="glass-button primary" type="submit" disabled={busy}>{text('SignUp_Create')}</button>
    </form>

    <p class="agree">
      {#each textParts('SignUp_Agree') as part}
        {#if part === 0}
          <a class="link" href={TERMS} target="_blank" rel="noopener">{text('Shell_Terms')}</a>
        {:else if part === 1}
          <a class="link" href={PRIVACY} target="_blank" rel="noopener">{text('Shell_Privacy')}</a>
        {:else}
          {part}
        {/if}
      {/each}
    </p>
    <p class="have">
      {text('SignUp_HaveAccount')}
      <button class="link" type="button" onclick={onBack}>{text('Login_SignIn')}</button>
    </p>
  {/if}
</Card>

<style>
  p,
  h2 {
    margin: 0;
  }

  h2 {
    font-size: 17px;
    font-weight: 700;
    text-align: center;
  }

  .subtitle {
    color: var(--text-soft);
    font-size: 13px;
    line-height: 1.5;
    text-align: center;
  }

  .subtitle strong {
    color: var(--text);
  }

  form {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .message {
    color: var(--error);
    font-size: 13px;
  }

  .rules {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 6px 12px;
    margin: 4px 0 0;
    padding: 0;
    list-style: none;
    color: var(--text-faint);
    font-size: 12px;
  }

  .rules li {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .rules li.met {
    color: var(--text);
  }

  /* An open ring for a rule not met yet, and a filled green disc with a tick for one that is. */
  .tick {
    display: inline-grid;
    place-items: center;
    flex: none;
    box-sizing: border-box;
    width: 14px;
    height: 14px;
    border: 1.5px solid var(--text-faint);
    border-radius: 50%;
    color: transparent;
    font-size: 8px;
  }

  .met .tick {
    border-color: var(--found);
    background: var(--found);
    color: var(--ground);
  }

  /* The code is typed in one wide field, so it can be pasted or filled in from the mail in one go. The form
     in the selector puts it over the card's own field style. */
  form .field.code {
    height: 56px;
    padding: 0 0 0 0.5em;
    font-size: 28px;
    font-weight: 700;
    letter-spacing: 0.5em;
    text-align: center;
  }

  .agree {
    color: var(--text-faint);
    font-size: 12px;
    line-height: 1.5;
    text-align: center;
  }

  .agree .link {
    font-size: 12px;
  }

  .have {
    padding-top: 14px;
    border-top: 1px solid var(--hairline);
    color: var(--text-soft);
    font-size: 13px;
    text-align: center;
  }

  /* Read by screen readers only. */
  .hidden {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
</style>
