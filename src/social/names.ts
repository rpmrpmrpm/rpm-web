// The rules for the words people write about themselves and each other: the @username, the display name, @mentions,
// the description under the badges, and the reasons a report gives. The same rules as the desktop's RpmUsername,
// RpmDisplayName, RpmMentions, RpmBio and RpmReportReason, and the phones' copies of them. The server holds the
// same rules; these let a field say what is wrong before anything is sent.

// ── the @username ──

// What a username field says of the name typed in it.
export type UsernameCheck =
  // Nothing typed.
  | 'unchecked'
  // Not a username by the rules.
  | 'invalid'
  // The server is being asked.
  | 'checking'
  // Nobody has it.
  | 'free'
  // Somebody else has it.
  | 'taken'
  // The server does not allow it.
  | 'offensive'
  // The server could not be asked. The save decides.
  | 'unknown';

// Whether a username can be taken now: GET profile/username-available. reason is "invalid", "taken" or "offensive"
// when it cannot.
export interface NameAvailability {
  available: boolean;
  reason: string | null;
}

// 3 to 15 of a-z, 0-9, "_" and ".", starting with a letter or a digit and not ending in ".". A username is unique,
// chosen once and never changed.
const USERNAME = /^[a-z0-9][a-z0-9_.]{1,13}[a-z0-9_]$/;

export const username = {
  most: 15,
  least: 3,

  // As it is stored: trimmed, without a leading "@", in lower case.
  normal: (typed: string): string => typed.trim().replace(/^@+/, '').toLowerCase(),

  isValid: (normal: string): boolean => USERNAME.test(normal),

  // What the field keeps of the typed text: lower case, only the characters a username can have, cut at 15. The "@"
  // stands in front of the field, so a typed one is left out too.
  filter(typed: string): string {
    let kept = '';
    for (const c of typed.toLowerCase()) {
      if (kept.length === username.most) break;
      if (/[a-z0-9_.]/.test(c)) kept += c;
    }
    return kept;
  },

  // What the field can say before the server is asked.
  before: (normal: string): UsernameCheck => (normal.length === 0 ? 'unchecked' : !username.isValid(normal) ? 'invalid' : 'checking'),

  // What the server's answer means for the field. No answer (offline, or a server without the route) is unknown:
  // the save decides.
  of(said: NameAvailability | null): UsernameCheck {
    if (!said) return 'unknown';
    if (said.available) return 'free';
    if (said.reason === 'offensive') return 'offensive';
    if (said.reason === 'invalid') return 'invalid';
    return 'taken';
  },

  // A typed username that can be taken, or that could not be checked: the save tells.
  ready: (normal: string, check: UsernameCheck): boolean => username.isValid(normal) && (check === 'free' || check === 'unknown'),

  // Whether a page with a username field can be saved. The field is optional: a person who has a username already,
  // or typed nothing, may save. Something typed must be ready. chosen is the username the person has, or empty.
  maySave: (chosen: string, normal: string, check: UsernameCheck): boolean => chosen.length > 0 || normal.length === 0 || username.ready(normal, check),
};

// ── the display name ──

const NAME_EVERY_MS = 14 * 86_400_000;

// 2 to 40 characters of any text, shared names allowed, changed at most once every 14 days. The first change, from the
// name the server made up, is free: the time of the last change is 0 until then.
export const displayName = {
  least: 2,
  most: 40,

  // When a name changed at changedAt (Unix ms) may be changed again; 0 when it may be changed now because it never
  // was.
  nextChangeAt: (changedAt: number): number => (changedAt > 0 ? changedAt + NAME_EVERY_MS : 0),

  locked: (changedAt: number, now: number): boolean => displayName.nextChangeAt(changedAt) > now,

  // Whether the trimmed name has a length the server takes.
  isValid: (trimmed: string): boolean => trimmed.length >= displayName.least && trimmed.length <= displayName.most,
};

// ── @mentions ──

// One @mention in a text: where it starts (at the "@"), how long it is with the "@", and the username it names.
export interface Mention {
  start: number;
  length: number;
  username: string;
}

// "@" and a username, not inside a word or an e-mail address.
const AT = /(?<![A-Za-z0-9_.@])@([A-Za-z0-9][A-Za-z0-9_.]*)/g;

// Every mention in a post or a reply, in order, as the server reads them when it tells the people named. A full stop
// after a name ends the sentence and is not part of the name; a name that cannot be a username is left as words.
export function mentionsIn(text: string): Mention[] {
  if (!text.includes('@')) return [];
  const found: Mention[] = [];
  for (const match of text.matchAll(AT)) {
    const name = match[1]!.replace(/\.+$/, '');
    const normal = name.toLowerCase();
    if (username.isValid(normal)) found.push({ start: match.index, length: 1 + name.length, username: normal });
  }
  return found;
}

// A text as runs of words and mentions, for a card that draws each mention as a link.
export type TextRun = { kind: 'words'; text: string } | { kind: 'mention'; text: string; username: string };

export function runsOf(text: string): TextRun[] {
  const runs: TextRun[] = [];
  let at = 0;
  for (const mention of mentionsIn(text)) {
    if (mention.start > at) runs.push({ kind: 'words', text: text.slice(at, mention.start) });
    runs.push({ kind: 'mention', text: text.slice(mention.start, mention.start + mention.length), username: mention.username });
    at = mention.start + mention.length;
  }
  if (at < text.length) runs.push({ kind: 'words', text: text.slice(at) });
  return runs;
}

// ── the description ──

// At most 160 characters on at most 4 lines. The server trims the text, drops runs of blank lines and keeps no
// control character but the line break. Empty removes the description. A "\r\n" pair counts as one character and one
// break, as the server reads it.
export const bio = {
  most: 160,
  mostLines: 4,

  // What the field keeps of the typed text: the first 4 lines and the first 160 characters.
  fit(typed: string): string {
    let breaks = 0;
    let count = 0;
    for (let i = 0; i < typed.length; i++) {
      const isBreak = typed[i] === '\r' || typed[i] === '\n';
      if (isBreak && ++breaks === bio.mostLines) return typed.slice(0, i);
      if (++count > bio.most) return typed.slice(0, i);
      if (typed[i] === '\r' && typed[i + 1] === '\n') i++;
    }
    return typed;
  },

  // How many characters the server counts.
  count: (typed: string): number => typed.replaceAll('\r\n', '\n').length,

  // As the server keeps it: one "\n" for each break, no control characters, no spaces at the end of a line, no blank
  // line at the start or the end and never two in a row, trimmed.
  clean(typed: string): string {
    const lines = typed
      .replaceAll('\r\n', '\n')
      .replaceAll('\r', '\n')
      .split('\n')
      .map((line) => line.replace(/[\u0000-\u001f\u007f-\u009f]/g, '').trimEnd());
    const kept: string[] = [];
    for (const line of lines) {
      if (line.length === 0 && (kept.length === 0 || kept.at(-1)!.length === 0)) continue;
      kept.push(line);
    }
    while (kept.length > 0 && kept.at(-1)!.length === 0) kept.pop();
    return kept.join('\n').trim();
  },

  // Whether typed is a different description from stored once both are cleaned: a space or a blank line added at the
  // end is no change.
  differs: (typed: string, stored: string): boolean => bio.clean(typed) !== bio.clean(stored),
};

// ── reports ──

// Why a reader reports something, in the order the report window lists them: the word sent, and its label.
export const REPORT_REASONS = [
  { wire: 'spam', label: 'Report_ReasonSpam' },
  { wire: 'harassment', label: 'Report_ReasonHarassment' },
  { wire: 'hate', label: 'Report_ReasonHate' },
  { wire: 'sexual', label: 'Report_ReasonSexual' },
  { wire: 'violence', label: 'Report_ReasonViolence' },
  { wire: 'impersonation', label: 'Report_ReasonImpersonation' },
  { wire: 'selfharm', label: 'Report_ReasonSelfHarm' },
  { wire: 'other', label: 'Report_ReasonOther' },
] as const;

const LONGEST_NOTE = 2000;

// The note as it is sent: trimmed, cut at 2000 characters, and null when nothing is left, so the report leaves it out.
export function reportNote(typed: string): string | null {
  const note = typed.trim();
  if (!note) return null;
  return note.length > LONGEST_NOTE ? note.slice(0, LONGEST_NOTE).trimEnd() : note;
}
