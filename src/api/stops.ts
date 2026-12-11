// The storage stops a supporter chooses between: the free 25 GB, 100 GB for €5, 250 GB for €10 and
// Unlimited for €15 a month. The service says which stop an account pays for now, and changes it.

export type StorageStop = 'free' | 'gb100' | 'gb250' | 'unlimited';
export type PaidStop = Exclude<StorageStop, 'free'>;

// In order of size, which is the order of the slider.
export const STOPS: readonly StorageStop[] = ['free', 'gb100', 'gb250', 'unlimited'];

const NAMES: Record<StorageStop, string> = {
  free: 'Supporter_StopFree',
  gb100: 'Supporter_StopGb100',
  gb250: 'Supporter_StopGb250',
  unlimited: 'Supporter_StopUnlimited',
};

const DETAILS: Record<StorageStop, string> = {
  free: 'Supporter_StopFreeDetail',
  gb100: 'Supporter_StopGb100Detail',
  gb250: 'Supporter_StopGb250Detail',
  unlimited: 'Supporter_StopUnlimitedDetail',
};

// The stop at a place on the slider, counted from 0. A place outside the slider is the nearest end.
export function stopAt(place: number): StorageStop {
  const at = Math.max(0, Math.min(STOPS.length - 1, Math.round(place)));
  return STOPS[at] ?? 'free';
}

// The string keys of a stop's name and of the line that says what it gives and costs.
export const stopName = (stop: StorageStop): string => NAMES[stop];
export const stopDetail = (stop: StorageStop): string => DETAILS[stop];

// A stop as the service names it. Anything else throws: an account whose stop is not known must not be
// shown as a free account.
export function readStop(raw: unknown): StorageStop {
  const found = STOPS.find((stop) => stop === raw);
  if (!found) throw new Error(`Unknown storage stop: ${String(raw)}`);
  return found;
}

function isPaid(raw: unknown): raw is PaidStop {
  return raw !== 'free' && STOPS.some((stop) => stop === raw);
}

// up: paid and applied now. down: the stop paid for now lasts until keepsUntil (unix seconds), then the
// lower one starts. same: the account already pays for the stop. declined: the card was refused for a move
// up, and nothing changed. none: the account has no Stripe subscription to change.
export type StopChange =
  | { kind: 'up'; stop: PaidStop }
  | { kind: 'down'; stop: PaidStop; keepsUntil: number }
  | { kind: 'same' }
  | { kind: 'declined' }
  | { kind: 'none' }
  | { kind: 'failed' };

export async function readChange(response: Response): Promise<StopChange> {
  if (response.status === 402) return { kind: 'declined' };
  if (response.status === 404) return { kind: 'none' };
  if (!response.ok) return { kind: 'failed' };
  const body = await response.json().catch(() => null);
  if (body?.same === true) return { kind: 'same' };
  if (!isPaid(body?.stop)) return { kind: 'failed' };
  if (body.up === true) return { kind: 'up', stop: body.stop };
  if (body.up === false && typeof body.keepsUntil === 'number') return { kind: 'down', stop: body.stop, keepsUntil: body.keepsUntil };
  return { kind: 'failed' };
}

const MANAGE_NOTES = {
  opened: '',
  none: 'Supporter_NoSubscription',
  apple: 'Supporter_ManageInAppStore',
  google: 'Supporter_ManageInGooglePlay',
  failed: 'Supporter_CheckoutFailed',
} as const;

// The string key of what to say after asking for the Stripe portal, or '' when the portal opened. An
// account with no Stripe subscription, or one a store pays for, is told where its subscription is.
export const manageNote = (outcome: keyof typeof MANAGE_NOTES): (typeof MANAGE_NOTES)[keyof typeof MANAGE_NOTES] => MANAGE_NOTES[outcome];
