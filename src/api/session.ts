// The signed-in account. The refresh token is in a cookie that scripts cannot read, and the access
// token is held in memory only, so a script injected into the page has nothing to take away.

import { ApiError, type TokenSource } from './http';
import { type PaidStop, readChange, readStop, type StopChange, type StorageStop } from './stops';

export interface User {
  userId: string;
  email: string;
  displayName: string;
  supporter: boolean;
  // Unix seconds. 0 when there is no end date to show.
  supporterUntil: number;
  tester: boolean;
  // The storage stop paid for now. A tester who does not pay is free here.
  storageStop: StorageStop;
  // The store that pays, when the App Store or Google Play pays. Its subscription is changed there.
  store: 'apple' | 'google' | null;
}

// How a link of Dropbox or OneDrive ended. other-account: another account of the provider is linked, and
// the person is asked before it is replaced. Its name is null when the provider gave none. expired: the
// consent took too long, or its code was used.
// no-drive: the account signed in to has no drive to read, so nothing was linked.
export type FinishOutcome = { kind: 'linked' } | { kind: 'other-account'; linkedAccount: string | null } | { kind: 'no-drive' } | { kind: 'expired' } | { kind: 'failed' };

export interface DiscogsStatus {
  connected: boolean;
  configured: boolean;
  username?: string | null;
}

// unreachable means the service gave no answer. It is not the same as signed out: the session may be
// fine, and showing the sign-in form would be wrong.
export type SessionState = 'restoring' | 'signed-in' | 'signed-out' | 'unreachable';

// The strings.json key to show, or null when the step worked.
export type Outcome = string | null;

const SESSION_HEADER = { 'X-RPM-Session': 'cookie' };
const REFRESH_MARGIN_SECONDS = 180;
const SOCIAL_KEY = 'rpm-social-sign-in';
const REFRESH_LOCK = 'rpm-session-refresh';
const POLL_ATTEMPTS = 4;
const POLL_WAIT_MS = 500;

// Where a Google or Apple sign-in comes back to. The deployed app is at the address the server keeps for the web
// app. A copy on the dev server of a contributor's computer is not, so it asks for the loopback return the Windows
// app uses, at the dev server's own port, and main.ts finishes the sign-in there.
export type SocialReturn = { returnTo: 'webapp' } | { returnTo: 'loopback'; port: number };

interface Environment {
  fetcher: typeof fetch;
  now: () => number;
  // One refresh at a time across tabs.
  lock: <T>(run: () => Promise<T>) => Promise<T>;
  // Tells the other tabs about a sign-out.
  announce: () => void;
  wait: (ms: number) => Promise<void>;
  storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
  go: (url: string) => void;
  socialReturn: SocialReturn;
}

function browserEnvironment(onSignedOutElsewhere: () => void): Environment {
  const channel = new BroadcastChannel('rpm-session');
  channel.onmessage = onSignedOutElsewhere;
  return {
    fetcher: (...args) => fetch(...args),
    now: () => Date.now() / 1000,
    lock: (run) => navigator.locks.request(REFRESH_LOCK, run) as ReturnType<typeof run>,
    announce: () => channel.postMessage('signed-out'),
    wait: (ms) => new Promise((done) => setTimeout(done, ms)),
    storage: sessionStorage,
    go: (url) => location.assign(url),
    socialReturn: import.meta.env.DEV ? { returnTo: 'loopback', port: Number(location.port) } : { returnTo: 'webapp' },
  };
}

// The longest sign-out waits for what is said on the way out.
const LEAVING_MS = 2000;

const SIGN_UP_REFUSALS: Record<string, string> = {
  already_registered: 'SignUp_AlreadyRegistered',
  social_account: 'SignUp_SocialAccount',
  weak_password: 'SignUp_WeakPassword',
  invalid_email: 'SignUp_InvalidEmail',
  invalid_name: 'SignUp_InvalidName',
  invalid_code: 'SignUp_InvalidCode',
  code_expired: 'SignUp_CodeResent',
  code_resent: 'SignUp_CodeResent',
  too_many: 'SignUp_TooMany',
};

function base64Url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

// The hash the server keeps of a poll secret: base64url SHA-256 of its UTF-8 bytes, without padding.
export async function pollHash(secret: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(secret));
  return base64Url(new Uint8Array(digest));
}

export class Session implements TokenSource {
  state: SessionState = 'restoring';
  user: User | null = null;

  private token: string | null = null;
  private expiresAt = 0;
  private refreshing: Promise<string | null> | null = null;
  private readonly listeners = new Set<() => void>();
  private readonly leaving = new Set<() => Promise<void>>();
  private readonly environment: Environment;

  constructor(
    private readonly base: string,
    environment?: Environment,
  ) {
    this.environment = environment ?? browserEnvironment(() => this.forget());
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  // Something to say to the service on the way out of the account, while the token still works: the online dot is
  // cleared this way. Sign-out waits for these, but for no longer than LEAVING_MS.
  onLeaving(listener: () => Promise<void>): () => void {
    this.leaving.add(listener);
    return () => this.leaving.delete(listener);
  }

  private set(state: SessionState) {
    this.state = state;
    for (const listener of this.listeners) listener();
  }

  private forget() {
    this.token = null;
    this.expiresAt = 0;
    this.user = null;
    this.set('signed-out');
  }

  private post(path: string, body?: unknown, headers: Record<string, string> = {}): Promise<Response> {
    return this.environment.fetcher(`${this.base}${path}`, {
      method: 'POST',
      headers: { ...SESSION_HEADER, 'Content-Type': 'application/json', ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  }

  // Opens with the cookie, if there is one. Runs once when the app starts.
  async restore(): Promise<void> {
    try {
      const token = await this.refresh();
      if (!token) return this.forget();
      await this.loadUser();
      this.set('signed-in');
    } catch {
      this.set('unreachable');
    }
  }

  private adopt(answer: { accessToken?: string; expiresIn?: number }) {
    if (!answer.accessToken) throw new ApiError(200, 'The sign-in answer has no token.');
    this.token = answer.accessToken;
    this.expiresAt = this.environment.now() + (answer.expiresIn ?? 3600);
  }

  // Null when the service says there is no session. A failure throws, because a sign-out must come
  // from the service refusing and never from a dropped request.
  private refresh(): Promise<string | null> {
    this.refreshing ??= this.environment
      .lock(async () => {
        const response = await this.post('auth/refresh');
        if (response.status === 400 || response.status === 401) return null;
        if (!response.ok) throw new ApiError(response.status, 'The session could not be refreshed.');
        this.adopt(await response.json());
        return this.token;
      })
      .finally(() => {
        this.refreshing = null;
      });
    return this.refreshing;
  }

  async accessToken(options?: { renew: boolean }): Promise<string | null> {
    const fresh = this.token && this.expiresAt - this.environment.now() > REFRESH_MARGIN_SECONDS;
    if (fresh && !options?.renew) return this.token;
    if (this.state === 'signed-out') return null;

    const token = await this.refresh();
    if (!token) this.forget();
    return token;
  }

  private async loadUser() {
    // The session header tells the accounts service that the web app opened, which rpm.Admin shows.
    const response = await this.environment.fetcher(`${this.base}auth/me`, {
      headers: { ...SESSION_HEADER, Authorization: `Bearer ${this.token}` },
    });
    if (!response.ok) throw new ApiError(response.status, 'The account could not be read.');
    const me = await response.json();
    this.user = {
      userId: me.userId,
      email: me.email ?? '',
      displayName: me.displayName ?? '',
      supporter: me.grSupporter === true,
      supporterUntil: me.grSupporterUntil ?? 0,
      tester: me.grTester === true,
      storageStop: readStop(me.grStorageStop),
      store: me.grSupporterStore === 'apple' || me.grSupporterStore === 'google' ? me.grSupporterStore : null,
    };
  }

  async signIn(email: string, password: string): Promise<Outcome> {
    try {
      const response = await this.post('auth/login', { email: email.trim(), password });
      if (response.status === 401) return 'Login_WrongPassword';
      if (response.status === 400) return 'Login_NotConfirmed';
      if (!response.ok) return 'Login_Unable';
      this.adopt(await response.json());
      await this.loadUser();
      this.set('signed-in');
      return null;
    } catch {
      return 'Login_Unable';
    }
  }

  private async signUpStep(path: string, body: unknown): Promise<Outcome> {
    try {
      const response = await this.post(path, body);
      if (response.ok) return null;
      if (response.status >= 500) return 'SignUp_Failed';
      const said = await response.json().catch(() => ({}));
      return SIGN_UP_REFUSALS[said.code] ?? 'SignUp_Failed';
    } catch {
      return 'SignUp_Failed';
    }
  }

  signUp(name: string, email: string, password: string): Promise<Outcome> {
    return this.signUpStep('auth/register', { name: name.trim(), email: email.trim(), password });
  }

  confirmSignUp(email: string, code: string): Promise<Outcome> {
    return this.signUpStep('auth/confirm', { email: email.trim(), code: code.trim() });
  }

  resendCode(email: string): Promise<Outcome> {
    return this.signUpStep('auth/resend-code', { email: email.trim() });
  }

  // Sends the browser to pay for a storage stop: a Stripe checkout, or the Stripe portal for an account
  // that already pays. False when no address could be had; the page then stays where it is.
  async becomeSupporter(stop: PaidStop): Promise<boolean> {
    const url = await this.paymentPage('supporter/checkout', { stop });
    if (url === 'none' || url === 'failed') return false;
    this.environment.go(url);
    return true;
  }

  // Sends the browser to the Stripe portal, where a supporter cancels or changes the card. 'none' is an
  // account that has never paid through Stripe, which is an answer and not a failure. 'apple' and 'google'
  // are an account that pays through the App Store or Google Play, where the subscription is managed.
  async manageSubscription(): Promise<'opened' | 'none' | 'apple' | 'google' | 'failed'> {
    const url = await this.paymentPage('supporter/manage', {});
    if (url === 'none' || url === 'apple' || url === 'google' || url === 'failed') return url;
    this.environment.go(url);
    return 'opened';
  }

  // Moves the account's Stripe subscription to another paid stop, without leaving the app. A move up is paid
  // now. After a change the account is read again, so the stop shown is the service's. A failed read keeps
  // the account as it was: the change is made, and the next read shows it.
  /**
   * Moves the Stripe subscription to another paid stop. `up` is whether the slider showed that the change is
   * charged today; the server never charges a change shown as free.
   */
  async changeStop(stop: PaidStop, up: boolean): Promise<StopChange> {
    let change: StopChange;
    try {
      const token = await this.accessToken();
      if (!token) return { kind: 'failed' };
      change = await readChange(await this.post('supporter/change', { stop, up }, { Authorization: `Bearer ${token}` }));
    } catch {
      return { kind: 'failed' };
    }
    if (change.kind === 'up' || change.kind === 'down') {
      try {
        await this.loadUser();
        this.set('signed-in');
      } catch {
        // The account as read before stays.
      }
    }
    return change;
  }

  private async paymentPage(path: string, body: unknown): Promise<string | 'none' | 'apple' | 'google' | 'failed'> {
    try {
      const token = await this.accessToken();
      if (!token) return 'failed';
      const response = await this.post(path, body, { Authorization: `Bearer ${token}` });
      // A 404 is no Stripe payments; it names the store when a store subscription pays.
      if (response.status === 404) {
        const store = await response.json().then((body) => body?.store, () => undefined);
        return store === 'apple' || store === 'google' ? store : 'none';
      }
      if (!response.ok) return 'failed';
      const url = (await response.json()).url;
      return typeof url === 'string' && url.startsWith('https://') ? url : 'failed';
    } catch {
      return 'failed';
    }
  }

  // Removes the account for good. The address typed must be the account's own, which the server checks.
  async deleteAccount(confirmEmail: string): Promise<boolean> {
    try {
      const token = await this.accessToken();
      const response = await this.environment.fetcher(`${this.base}auth/account`, {
        method: 'DELETE',
        headers: { ...SESSION_HEADER, 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ confirmEmail: confirmEmail.trim() }),
      });
      if (!response.ok) return false;
      this.environment.announce();
      this.forget();
      return true;
    } catch {
      return false;
    }
  }

  // The account's link to Discogs, which is kept in the cloud, so linking it once links it everywhere.
  async discogsStatus(): Promise<DiscogsStatus | null> {
    try {
      const token = await this.accessToken();
      const response = await this.environment.fetcher(`${this.base}connections/discogs`, { headers: { Authorization: `Bearer ${token}` } });
      return response.ok ? ((await response.json()) as DiscogsStatus) : null;
    } catch {
      return null;
    }
  }

  // The Discogs page to send the browser to. It comes back to this app when it is done.
  async startDiscogs(): Promise<string | null> {
    try {
      const token = await this.accessToken();
      const response = await this.post('connections/discogs/start', { nativeScheme: 'webapp' }, { Authorization: `Bearer ${token}` });
      return response.ok ? (((await response.json()) as { authorizeUrl?: string }).authorizeUrl ?? null) : null;
    } catch {
      return null;
    }
  }

  async disconnectDiscogs(): Promise<boolean> {
    try {
      const token = await this.accessToken();
      const response = await this.environment.fetcher(`${this.base}connections/discogs`, { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } });
      return response.ok;
    } catch {
      return false;
    }
  }

  // The consent page of Dropbox or OneDrive, for linking it as storage. The browser comes back to this app
  // with ?link= (see linked/hand-back). Null when the link could not be started.
  async startStorage(provider: string): Promise<string | null> {
    try {
      const token = await this.accessToken();
      const response = await this.post(`connections/${encodeURIComponent(provider)}/start`, { nativeScheme: 'webapp' }, { Authorization: `Bearer ${token}` });
      return response.ok ? (((await response.json()) as { authorizeUrl?: string }).authorizeUrl ?? null) : null;
    } catch {
      return null;
    }
  }

  // Makes the link with the code the consent page gave. replace: the person agreed to replace the account
  // of this provider that is linked now. Without it, another account answers other-account, so the person
  // can be asked.
  async finishStorage(provider: string, state: string, code: string, replace: boolean): Promise<FinishOutcome> {
    try {
      const token = await this.accessToken();
      const response = await this.post(`connections/${encodeURIComponent(provider)}/finish`, { state, code, replace }, { Authorization: `Bearer ${token}` });
      if (response.ok) return { kind: 'linked' };
      if (response.status === 410) return { kind: 'expired' };
      if (response.status === 409) {
        const said = (await response.json().catch(() => null)) as { reason?: unknown; linkedAccount?: unknown } | null;
        if (said?.reason === 'other-account') return { kind: 'other-account', linkedAccount: typeof said.linkedAccount === 'string' && said.linkedAccount ? said.linkedAccount : null };
        if (said?.reason === 'no-drive') return { kind: 'no-drive' };
      }
      return { kind: 'failed' };
    } catch {
      return { kind: 'failed' };
    }
  }

  // Leaves for the provider's page. The browser comes back to finishSocialSignIn.
  async startSocialSignIn(provider: 'Apple' | 'Google'): Promise<Outcome> {
    const secret = base64Url(crypto.getRandomValues(new Uint8Array(32)));
    try {
      const response = await this.post('auth/social-login', {
        provider,
        appId: 'RPM',
        pollHash: await pollHash(secret),
        ...this.environment.socialReturn,
      });
      if (!response.ok) return 'Login_Unable';
      const { sessionId, loginUrl } = await response.json();
      this.environment.storage.setItem(SOCIAL_KEY, JSON.stringify({ sessionId, secret }));
      this.environment.go(loginUrl);
      return null;
    } catch {
      return 'Login_Unable';
    }
  }

  // Whether this tab started a social sign-in that has not come back yet.
  get socialPending(): boolean {
    return this.environment.storage.getItem(SOCIAL_KEY) !== null;
  }

  // fragment is the part of the address after the #, with the one-time code in it.
  async finishSocialSignIn(fragment: string): Promise<Outcome> {
    const stored = this.environment.storage.getItem(SOCIAL_KEY);
    this.environment.storage.removeItem(SOCIAL_KEY);
    const code = new URLSearchParams(fragment).get('code');
    if (!stored || !code) return 'Login_Unable';

    const { sessionId, secret } = JSON.parse(stored);
    const headers = { ...SESSION_HEADER, 'X-Poll-Secret': secret, 'X-Sign-In-Code': code };

    try {
      for (let attempt = 0; attempt < POLL_ATTEMPTS; attempt++) {
        const response = await this.environment.fetcher(
          `${this.base}auth/poll-session?sessionId=${encodeURIComponent(sessionId)}`, { headers });
        if (!response.ok) return 'Login_Unable';
        const answer = await response.json();
        if (answer.status === 'complete') {
          this.adopt(answer);
          await this.loadUser();
          this.set('signed-in');
          return null;
        }
        await this.environment.wait(POLL_WAIT_MS);
      }
    } catch {
      return 'Login_Unable';
    }
    return 'Login_BrowserTimedOut';
  }

  // The session ends here at once. The service is told as well, and a failure there does not keep
  // anyone signed in.
  async signOut(): Promise<void> {
    if (this.user) {
      const said = Promise.allSettled([...this.leaving].map((listener) => listener()));
      await Promise.race([said, this.environment.wait(LEAVING_MS)]);
    }
    this.forget();
    this.environment.announce();
    try {
      await this.post('auth/revoke');
    } catch {
      // Nothing more can be done from here. The access token ends by itself within the hour.
    }
  }
}
