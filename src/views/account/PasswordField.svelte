<script lang="ts">
  // A password field with a button that shows the password as text, so a person can check what they typed.
  // The kind is the field's id, name and autocomplete, which password managers read.
  import { text } from '../../strings/loc';

  let {
    kind,
    value = $bindable(),
    rules,
    describedBy,
  }: {
    kind: 'current-password' | 'new-password';
    value: string;
    // Safari's passwordrules, on a field for a new password.
    rules?: string;
    describedBy?: string;
  } = $props();

  let shown = $state(false);
</script>

<div class="password">
  <input
    id={kind}
    name={kind}
    class="field"
    type={shown ? 'text' : 'password'}
    autocomplete={kind}
    passwordrules={rules}
    aria-describedby={describedBy}
    bind:value
  />
  <button type="button" class="show" aria-label={text(shown ? 'Login_HidePassword' : 'Login_ShowPassword')} onclick={() => (shown = !shown)}>
    {text(shown ? 'Login_Hide' : 'Login_Show')}
  </button>
</div>

<style>
  .password {
    position: relative;
  }

  .password input {
    padding-right: 64px;
  }

  .show {
    position: absolute;
    inset: 0 0 0 auto;
    padding: 0 12px;
    border: 0;
    background: none;
    color: var(--text-soft);
    font-size: 13px;
    font-weight: 700;
    cursor: pointer;
  }

  .show:hover {
    color: var(--text);
  }
</style>
