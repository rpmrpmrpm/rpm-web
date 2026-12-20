// Safari reads passwordrules to generate a password that the accounts service accepts. The attribute
// is not in the HTML standard, so the element types of Svelte do not have it.
import 'svelte/elements';

declare module 'svelte/elements' {
  interface HTMLInputAttributes {
    passwordrules?: string;
  }
}
