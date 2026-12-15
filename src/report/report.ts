// Reports. Feedback is sent when the user presses Send. A crash is kept in this browser, and it is
// sent later and only with the user's consent, because the page may be in no state to send it.

import type { Api } from '../api/http';

const INSTALL_KEY = 'rpm-install-id';
const CRASHES_KEY = 'rpm-crashes';
const CONSENT_KEY = 'rpm-crash-consent';
const CRASHES_KEPT = 5;
const HEAD = 'web';

// Ticks of .NET's clock, which the server stores: 100 ns since the year 1.
const TICKS_AT_UNIX_EPOCH = 621355968000000000;
const utcTicks = (date: Date) => date.getTime() * 10000 + TICKS_AT_UNIX_EPOCH;

const version = (): string => import.meta.env.VITE_RPM_VERSION ?? '0.0.0';

function hex(bytes: number): string {
  return [...crypto.getRandomValues(new Uint8Array(bytes))].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// A random id for this browser, used only to tell installs apart.
export function installId(): string {
  try {
    const known = localStorage.getItem(INSTALL_KEY);
    if (known) return known;
    const made = hex(16);
    localStorage.setItem(INSTALL_KEY, made);
    return made;
  } catch {
    return hex(16);
  }
}

const context = () => ({
  head: HEAD,
  appVersion: version(),
  platform: navigator.userAgent,
  architecture: '',
  installId: installId(),
  scope: 'full',
});

export interface Feedback {
  kind: 'problem' | 'idea' | 'question';
  area: string;
  message: string;
  replyTo?: string | null;
}

// The ticket a report was filed as. The ticket id is also the secret part of the ticket's page.
export interface SentTicket {
  ticketId: string;
  number: number;
}

// One of the signed-in account's tickets. status is 'new' while rpm has not answered, 'answered' or 'closed'.
export interface TicketSummary {
  ticketId: string;
  number: number;
  title: string;
  status: string;
  updatedAt: string;
}

// The page of a ticket on the website. It opens without signing in.
export const ticketPage = (ticketId: string): string => `https://rpmrpmrpm.com/tickets/${encodeURIComponent(ticketId)}`;

// The ticket the server filed, or null when the report did not arrive. The caller keeps the text on screen when it
// did not. The server sends errorId for older builds; it is the same id as ticketId.
export async function sendFeedback(api: Api, feedback: Feedback): Promise<SentTicket | null> {
  try {
    const answer = await api.call('errors/feedback', {
      method: 'POST',
      body: { ...feedback, ...context(), recent: null, screenshotPng: null, atUtcTicks: utcTicks(new Date()) },
    });
    const raw = (await answer.json()) as { ticketId?: unknown; errorId?: unknown; number?: unknown };
    const ticketId = typeof raw.ticketId === 'string' && raw.ticketId ? raw.ticketId : typeof raw.errorId === 'string' && raw.errorId ? raw.errorId : null;
    return ticketId ? { ticketId, number: typeof raw.number === 'number' ? raw.number : 0 } : null;
  } catch {
    return null;
  }
}

function readTickets(raw: unknown): TicketSummary[] {
  if (!Array.isArray(raw)) throw new Error('The tickets are not a list.');
  return raw.map((entry: Record<string, unknown>) => {
    const { ticketId, number, title, status, updatedAt } = entry ?? {};
    if (typeof ticketId !== 'string' || typeof number !== 'number' || typeof title !== 'string'
      || typeof status !== 'string' || typeof updatedAt !== 'string') {
      throw new Error('A ticket is missing a field.');
    }
    return { ticketId, number, title, status, updatedAt };
  });
}

// The signed-in account's tickets, newest first. Null when they could not be read: an error is not "no tickets".
export async function listTickets(api: Api): Promise<TicketSummary[] | null> {
  try {
    return await api.json('tickets', readTickets);
  } catch {
    return null;
  }
}

interface HeldCrash {
  crashId: string;
  crashedAtUtcTicks: number;
  exception: string;
}

function held(): HeldCrash[] {
  try {
    return JSON.parse(localStorage.getItem(CRASHES_KEY) ?? '[]');
  } catch {
    return [];
  }
}

function hold(crashes: HeldCrash[]) {
  try {
    localStorage.setItem(CRASHES_KEY, JSON.stringify(crashes.slice(-CRASHES_KEPT)));
  } catch {
    // Storage is full or blocked. The crash is lost, and the page carries on.
  }
}

function keepCrash(error: unknown) {
  const exception = error instanceof Error ? `${error.name}: ${error.message}\n${error.stack ?? ''}` : String(error);
  hold([...held(), { crashId: `crash_${hex(12)}`, crashedAtUtcTicks: utcTicks(new Date()), exception }]);
}

export function captureCrashes() {
  addEventListener('error', (event) => keepCrash(event.error ?? event.message));
  addEventListener('unhandledrejection', (event) => keepCrash(event.reason));
}

export function crashConsent(): boolean {
  try {
    return localStorage.getItem(CONSENT_KEY) === 'yes';
  } catch {
    return false;
  }
}

export function setCrashConsent(agreed: boolean) {
  try {
    localStorage.setItem(CONSENT_KEY, agreed ? 'yes' : 'no');
  } catch {
    // Without storage the question is asked again next time.
  }
}

// Sends what is held. A crash leaves the list only when the server has it, and needs a signed-in
// user, because the web app has no key for the signed-out route.
export async function sendHeldCrashes(api: Api): Promise<void> {
  if (!crashConsent()) return;
  for (const crash of held()) {
    try {
      await api.call('errors/crash', {
        method: 'POST',
        body: { ...crash, ...context(), systemReport: null, systemReportKind: null, recent: null },
      });
      hold(held().filter((other) => other.crashId !== crash.crashId));
    } catch {
      return;
    }
  }
}
