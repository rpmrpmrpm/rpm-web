// The password rule of the accounts service: at least 8 characters, with an uppercase letter, a lowercase
// letter and a number. The checklist on the sign-up card, the check before the form is sent and Safari's
// passwordrules all come from this list, so they cannot disagree. Letters and digits are the ASCII ones,
// as in Safari's upper, lower and digit classes.

export interface PasswordRule {
  // The key of the checklist line.
  key: string;
  met: (password: string) => boolean;
  // The same rule in Safari's passwordrules syntax.
  safari: string;
}

export const PASSWORD_RULES: readonly PasswordRule[] = [
  { key: 'SignUp_RuleLength', met: (password) => password.length >= 8, safari: 'minlength: 8' },
  { key: 'SignUp_RuleUpper', met: (password) => /[A-Z]/.test(password), safari: 'required: upper' },
  { key: 'SignUp_RuleLower', met: (password) => /[a-z]/.test(password), safari: 'required: lower' },
  { key: 'SignUp_RuleNumber', met: (password) => /[0-9]/.test(password), safari: 'required: digit' },
];

export const meetsPasswordRules = (password: string): boolean => PASSWORD_RULES.every((rule) => rule.met(password));

export const SAFARI_PASSWORD_RULES = PASSWORD_RULES.map((rule) => `${rule.safari};`).join(' ');
