// The supporter pages of the website open the app at /?supporter. The app then opens Settings at the
// plan card, so the person can choose a plan there.

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

const ASK_KEY = 'rpm-plan-asked';

/** Whether the address asks for the plan card. */
export const asksForPlan = (search: string): boolean => new URLSearchParams(search).has('supporter');

/**
 * Opens the plan card once, the first time the person is signed in. A person who is not signed in
 * signs in first, and the card opens after that.
 *
 * The ask is kept in the tab's storage until it is used, because a social sign-in leaves the page and
 * loads the app again, at an address without ?supporter. tab is null where the browser keeps no site
 * data; the ask then lasts only as long as this page.
 */
export class PlanAsk {
  readonly #tab: Store | null;
  #waiting: boolean;

  constructor(search: string, tab: Store | null) {
    this.#tab = tab;
    if (asksForPlan(search)) {
      this.#waiting = true;
      write(tab, '1');
    } else {
      this.#waiting = read(tab) !== null;
    }
  }

  /** Returns true once: the first time it is told the person is signed in while the ask is waiting. */
  signedIn(isSignedIn: boolean): boolean {
    if (!this.#waiting || !isSignedIn) return false;
    this.#waiting = false;
    write(this.#tab, null);
    return true;
  }
}

function read(store: Store | null): string | null {
  try {
    return store?.getItem(ASK_KEY) ?? null;
  } catch {
    return null;
  }
}

function write(store: Store | null, value: string | null) {
  try {
    if (value === null) store?.removeItem(ASK_KEY);
    else store?.setItem(ASK_KEY, value);
  } catch {
    // Without storage the ask lasts only as long as this page.
  }
}
