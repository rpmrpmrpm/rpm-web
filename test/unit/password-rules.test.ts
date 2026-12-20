import { describe, expect, it } from 'vitest';

import { meetsPasswordRules, PASSWORD_RULES, SAFARI_PASSWORD_RULES } from '../../src/views/account/password-rules';

const met = (password: string) => PASSWORD_RULES.filter((rule) => rule.met(password)).map((rule) => rule.key);

describe('the password rule of the accounts service', () => {
  it('ticks each part on its own', () => {
    expect(met('')).toEqual([]);
    expect(met('abc')).toEqual(['SignUp_RuleLower']);
    expect(met('ABCDEFGH')).toEqual(['SignUp_RuleLength', 'SignUp_RuleUpper']);
    expect(met('vinyl123')).toEqual(['SignUp_RuleLength', 'SignUp_RuleLower', 'SignUp_RuleNumber']);
  });

  it('is met only when every part is', () => {
    expect(meetsPasswordRules('vinyl123')).toBe(false);
    expect(meetsPasswordRules('Vinyl12')).toBe(false);
    expect(meetsPasswordRules('Vinyl123')).toBe(true);
    expect(meetsPasswordRules('a good long Password 1')).toBe(true);
  });

  it('tells Safari the same rule, so a generated password is accepted', () => {
    expect(SAFARI_PASSWORD_RULES).toBe('minlength: 8; required: upper; required: lower; required: digit;');
  });
});
