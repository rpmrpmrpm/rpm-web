import { describe, expect, it } from 'vitest';

import { bio, displayName, mentionsIn, reportNote, REPORT_REASONS, username } from '../../src/social/names';

describe('a username', () => {
  it.each([
    ['a1_', true],
    ['7up', true],
    ['ann.lee', true],
    ['abcdefghijklmno', true],
    ['ab', false],
    ['abcdefghijklmnop', false],
    ['_ann', false],
    ['.ann', false],
    ['ann.', false],
    ['Ann', false],
    ['an n', false],
    ['ann\n', false],
    ['anné', false],
    ['', false],
  ])('follows the server\'s rules: %j is %s', (normal, valid) => {
    expect(username.isValid(normal)).toBe(valid);
  });

  it.each([
    ['Ann Lee!', 'annlee'],
    ['@bo.k_9', 'bo.k_9'],
    ['abcdefghijklmnopqrstu', 'abcdefghijklmno'],
    ['ÄNN', 'nn'],
  ])('keeps in the field only what a username can hold: %j to %j', (typed, kept) => {
    expect(username.filter(typed)).toBe(kept);
  });

  it('is stored trimmed, without the "@", in lower case', () => {
    expect(username.normal('  @Ann.Lee ')).toBe('ann.lee');
  });

  it('says what the field can say before and after asking the server', () => {
    expect(username.before('')).toBe('unchecked');
    expect(username.before('ab')).toBe('invalid');
    expect(username.before('ann')).toBe('checking');
    expect(username.of(null)).toBe('unknown');
    expect(username.of({ available: true, reason: null })).toBe('free');
    expect(username.of({ available: false, reason: 'offensive' })).toBe('offensive');
    expect(username.of({ available: false, reason: 'invalid' })).toBe('invalid');
    expect(username.of({ available: false, reason: 'taken' })).toBe('taken');
    expect(username.of({ available: false, reason: null })).toBe('taken');
  });

  it('lets a page be saved with a username chosen before, nothing typed, or a name that is free or could not be checked', () => {
    expect(username.maySave('ann', 'whatever', 'taken')).toBe(true);
    expect(username.maySave('', '', 'unchecked')).toBe(true);
    expect(username.maySave('', 'bob', 'free')).toBe(true);
    expect(username.maySave('', 'bob', 'unknown')).toBe(true);
    expect(username.maySave('', 'bob', 'checking')).toBe(false);
    expect(username.maySave('', 'bob', 'taken')).toBe(false);
    expect(username.maySave('', 'ab', 'unknown')).toBe(false);
  });
});

describe('a display name', () => {
  const DAY = 86_400_000;

  it('changes at most once every 14 days, and the first change is free', () => {
    const changed = 1_800_000_000_000;
    expect(displayName.nextChangeAt(0)).toBe(0);
    expect(displayName.nextChangeAt(changed)).toBe(changed + 14 * DAY);
    expect(displayName.locked(changed, changed + 13 * DAY)).toBe(true);
    expect(displayName.locked(changed, changed + 14 * DAY)).toBe(false);
    expect(displayName.locked(0, changed)).toBe(false);
  });

  it('is 2 to 40 characters', () => {
    expect(displayName.isValid('A')).toBe(false);
    expect(displayName.isValid('Al')).toBe(true);
    expect(displayName.isValid('x'.repeat(40))).toBe(true);
    expect(displayName.isValid('x'.repeat(41))).toBe(false);
  });
});

describe('mentions', () => {
  it('are found as the server reads them', () => {
    const text = 'Hi @Ann.Lee, and @bob. Mail me at x@ann.com. @ab is short, @_no starts wrong, @verylongusername1 is long, @cee_.';
    const found = mentionsIn(text);
    expect(found.map((mention) => mention.username)).toEqual(['ann.lee', 'bob', 'cee_']);
    // The "@" is part of the mention; a full stop after the name is not.
    expect(text.slice(found[0]!.start, found[0]!.start + found[0]!.length)).toBe('@Ann.Lee');
    expect(text.slice(found[1]!.start, found[1]!.start + found[1]!.length)).toBe('@bob');
    expect(text.slice(found[2]!.start, found[2]!.start + found[2]!.length)).toBe('@cee_');
  });

  it.each(['', 'no names here', 'word@ann', '@@ann'])('are none in %j', (text) => {
    expect(mentionsIn(text)).toEqual([]);
  });

  it('can start the text and follow punctuation', () => {
    expect(mentionsIn('@ann (@bob)').map((mention) => mention.username)).toEqual(['ann', 'bob']);
  });
});

describe('a description', () => {
  it('keeps four lines and 160 characters in the field', () => {
    expect(bio.fit('a\nb\nc\nd\ne')).toBe('a\nb\nc\nd');
    expect(bio.fit('a'.repeat(200))).toBe('a'.repeat(160));
    expect(bio.fit('a'.repeat(158) + '\r\nbc')).toBe('a'.repeat(158) + '\r\nb');
    expect(bio.count('a\r\nb')).toBe(3);
    expect(bio.count('')).toBe(0);
  });

  it('is cleaned as the server keeps it', () => {
    expect(bio.clean('  \n\nHello  \n\n\n\nthere \n\n')).toBe('Hello\n\nthere');
    expect(bio.clean('a\u0007b')).toBe('ab');
    expect(bio.differs('Hello ', 'Hello')).toBe(false);
    expect(bio.differs('Hello\n', 'Hello')).toBe(false);
    expect(bio.differs('Hello!', 'Hello')).toBe(true);
  });
});

describe('a report', () => {
  it('names one of the reasons the apps and the admin agree on', () => {
    expect(REPORT_REASONS.map((reason) => reason.wire)).toEqual(['spam', 'harassment', 'hate', 'sexual', 'violence', 'impersonation', 'selfharm', 'other']);
  });

  it('sends a note trimmed and cut, and none when nothing is left', () => {
    expect(reportNote('  ')).toBeNull();
    expect(reportNote(' Why ')).toBe('Why');
    expect(reportNote('x'.repeat(2100))!.length).toBe(2000);
  });
});
