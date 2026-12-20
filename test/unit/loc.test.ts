import { beforeAll, describe, expect, it } from 'vitest';

import { loadStrings, text, textParts } from '../../src/strings/loc';

beforeAll(() => loadStrings('en'));

describe('UI text with placeholders', () => {
  it('fills the placeholders', () => {
    expect(text('SignUp_CodeSentTo', 'sam@example.com')).toBe('We sent a 6-digit code to sam@example.com.');
  });

  it('cuts a line at its placeholders, so a link or bold words can go in each', () => {
    expect(textParts('SignUp_Agree')).toEqual(['By creating an account, you agree to the ', 0, ' and the ', 1, '.']);
    expect(textParts('SignUp_CodeSentTo')).toEqual(['We sent a 6-digit code to ', 0, '.']);
  });

  it('gives a missing key as its own name, as text does', () => {
    expect(textParts('No_SuchKey')).toEqual(['No_SuchKey']);
  });
});
