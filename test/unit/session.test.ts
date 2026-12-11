import { describe, expect, it, vi } from 'vitest';

import { pollHash, Session, type SocialReturn } from '../../src/api/session';

const json = (status: number, body: unknown = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const me = { userId: 'u1', email: 'a@b.c', displayName: 'A', grSupporter: false, grTester: true, grStorageStop: 'free' };

function make(
  routes: (path: string, init?: RequestInit) => Response | Promise<Response>,
  now = { value: 1000 },
  socialReturn: SocialReturn = { returnTo: 'webapp' },
) {
  const fetcher = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => routes(String(url).replace('/accounts/', ''), init));
  const storage = new Map<string, string>();
  const go = vi.fn();
  const session = new Session('/accounts/', {
    fetcher: fetcher as unknown as typeof fetch,
    now: () => now.value,
    lock: (run) => run(),
    announce: vi.fn(),
    wait: async () => {},
    storage: {
      getItem: (key) => storage.get(key) ?? null,
      setItem: (key, value) => void storage.set(key, value),
      removeItem: (key) => void storage.delete(key),
    },
    go,
    socialReturn,
  });
  return { session, fetcher, go, storage };
}

const signedIn = (path: string) => {
  if (path === 'auth/refresh') return json(200, { accessToken: 'token', expiresIn: 3600 });
  if (path === 'auth/me') return json(200, me);
  return json(404);
};

describe('opening with a session', () => {
  it('signs in from the cookie', async () => {
    const { session } = make(signedIn);
    await session.restore();
    expect(session.state).toBe('signed-in');
    expect(session.user).toMatchObject({ email: 'a@b.c', tester: true });
  });

  it('says it is the web app when it reads the account, so the visit is noted', async () => {
    const { session, fetcher } = make(signedIn);
    await session.restore();
    const read = fetcher.mock.calls.find(([url]) => String(url).endsWith('auth/me'));
    expect((read?.[1]?.headers as Record<string, string>)['X-RPM-Session']).toBe('cookie');
  });

  it('shows the sign-in form when there is no cookie', async () => {
    const { session } = make(() => json(400));
    await session.restore();
    expect(session.state).toBe('signed-out');
  });

  it('shows the sign-in form when the service refuses the token', async () => {
    const { session } = make(() => json(401));
    await session.restore();
    expect(session.state).toBe('signed-out');
  });

  it('does not sign anyone out because the service failed', async () => {
    const { session } = make(() => json(503));
    await session.restore();
    expect(session.state).toBe('unreachable');
  });

  it('does not sign anyone out because there is no network', async () => {
    const { session } = make(() => { throw new TypeError('offline'); });
    await session.restore();
    expect(session.state).toBe('unreachable');
  });
});

describe('the access token', () => {
  it('is kept until it is near its end', async () => {
    const { session, fetcher } = make(signedIn);
    await session.restore();
    fetcher.mockClear();
    expect(await session.accessToken()).toBe('token');
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('is refreshed three minutes before its end', async () => {
    const now = { value: 1000 };
    const { session, fetcher } = make(signedIn, now);
    await session.restore();
    fetcher.mockClear();
    now.value += 3600 - 179;
    await session.accessToken();
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('is refreshed once when several calls ask together', async () => {
    const now = { value: 1000 };
    const { session, fetcher } = make(signedIn, now);
    await session.restore();
    fetcher.mockClear();
    now.value += 4000;
    await Promise.all([session.accessToken(), session.accessToken(), session.accessToken()]);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('ends the session when the service refuses the refresh', async () => {
    let refused = false;
    const { session } = make((path) => (refused ? json(401) : signedIn(path)));
    await session.restore();
    refused = true;
    expect(await session.accessToken({ renew: true })).toBeNull();
    expect(session.state).toBe('signed-out');
  });

  it('keeps the session when a refresh meets an outage', async () => {
    let down = false;
    const { session } = make((path) => (down ? json(503) : signedIn(path)));
    await session.restore();
    down = true;
    await expect(session.accessToken({ renew: true })).rejects.toBeTruthy();
    expect(session.state).toBe('signed-in');
  });
});

describe('signing in and up', () => {
  it('asks for the cookie and keeps no refresh token', async () => {
    const { session, fetcher } = make((path) =>
      path === 'auth/login' ? json(200, { accessToken: 't', refreshToken: null, expiresIn: 3600 }) : json(200, me));
    expect(await session.signIn(' a@b.c ', 'pw')).toBeNull();
    const [, init] = fetcher.mock.calls[0]!;
    expect((init?.headers as Record<string, string>)['X-RPM-Session']).toBe('cookie');
    expect(JSON.parse(init?.body as string).email).toBe('a@b.c');
    expect(session.state).toBe('signed-in');
  });

  it('names the reason a sign-in failed', async () => {
    expect(await make(() => json(401)).session.signIn('a', 'b')).toBe('Login_WrongPassword');
    expect(await make(() => json(400)).session.signIn('a', 'b')).toBe('Login_NotConfirmed');
    expect(await make(() => json(503)).session.signIn('a', 'b')).toBe('Login_Unable');
  });

  it('reads a sign-up refusal by its code and not its sentence', async () => {
    const { session } = make(() => json(400, { error: 'Some English', code: 'weak_password' }));
    expect(await session.signUp('A', 'a@b.c', 'x')).toBe('SignUp_WeakPassword');
  });

  it('falls back to a general message for a code it does not know', async () => {
    const { session } = make(() => json(400, { code: 'something_new' }));
    expect(await session.signUp('A', 'a@b.c', 'x')).toBe('SignUp_Failed');
  });
});

describe('social sign-in', () => {
  it('sends the same hash the server computes', async () => {
    // base64url SHA-256 of "app-secret", as PollSecret.HashOf gives it.
    const { createHash } = await import('node:crypto');
    const expected = createHash('sha256').update('app-secret').digest('base64url');
    expect(await pollHash('app-secret')).toBe(expected);
  });

  it('asks to come back to the web app, then goes to the provider', async () => {
    const { session, fetcher, go } = make(() => json(200, { sessionId: 's1', loginUrl: 'https://x/start' }));
    expect(await session.startSocialSignIn('Apple')).toBeNull();
    expect(JSON.parse(fetcher.mock.calls[0]![1]?.body as string).returnTo).toBe('webapp');
    expect(go).toHaveBeenCalledWith('https://x/start');
  });

  it('asks for the loopback return at the dev server\'s port when it runs on one', async () => {
    const { session, fetcher } = make(() => json(200, { sessionId: 's1', loginUrl: 'https://x/start' }), { value: 1000 }, { returnTo: 'loopback', port: 5173 });
    expect(await session.startSocialSignIn('Google')).toBeNull();
    const body = JSON.parse(fetcher.mock.calls[0]![1]?.body as string);
    expect(body.returnTo).toBe('loopback');
    expect(body.port).toBe(5173);
    expect(session.socialPending).toBe(true);
  });

  it('collects the sign-in with the secret and the code', async () => {
    const { session, fetcher, storage } = make((path) =>
      path.startsWith('auth/poll-session')
        ? json(200, { status: 'complete', accessToken: 't', expiresIn: 3600 })
        : json(200, me));
    storage.set('rpm-social-sign-in', JSON.stringify({ sessionId: 's1', secret: 'sec' }));
    expect(await session.finishSocialSignIn('sessionId=s1&code=one')).toBeNull();
    const headers = fetcher.mock.calls[0]![1]?.headers as Record<string, string>;
    expect(headers['X-Poll-Secret']).toBe('sec');
    expect(headers['X-Sign-In-Code']).toBe('one');
    expect(storage.size).toBe(0);
    expect(session.state).toBe('signed-in');
  });

  it('refuses a return it did not start', async () => {
    const { session, fetcher } = make(() => json(200));
    expect(await session.finishSocialSignIn('sessionId=s1&code=one')).toBe('Login_Unable');
    expect(fetcher).not.toHaveBeenCalled();
  });
});

describe('signing out', () => {
  it('ends the session here even when the service cannot be reached', async () => {
    let down = false;
    const { session } = make((path) => {
      if (down) throw new TypeError('offline');
      return signedIn(path);
    });
    await session.restore();
    down = true;
    await session.signOut();
    expect(session.state).toBe('signed-out');
    expect(await session.accessToken()).toBeNull();
  });
});

describe('leaving the account', () => {
  it('lets what must be said while the token works go first, and waits for it no more than two seconds', async () => {
    const { session } = make(signedIn);
    await session.restore();
    const tokens: (string | null)[] = [];
    session.onLeaving(async () => {
      tokens.push(await session.accessToken());
    });
    session.onLeaving(() => new Promise(() => {}));
    vi.useFakeTimers();
    try {
      const leaving = session.signOut();
      await vi.advanceTimersByTimeAsync(2000);
      await leaving;
    } finally {
      vi.useRealTimers();
    }
    expect(tokens).toEqual(['token']);
    expect(session.state).toBe('signed-out');
  });
});

describe('deleting the account', () => {
  it('sends the address typed, and signs out', async () => {
    const { session, fetcher } = make((path) => (path === 'auth/account' ? new Response(null, { status: 204 }) : signedIn(path)));
    await session.restore();

    expect(await session.deleteAccount(' a@b.c ')).toBe(true);

    const [, init] = fetcher.mock.calls.find(([url]) => String(url).endsWith('auth/account'))!;
    expect(init?.method).toBe('DELETE');
    expect(JSON.parse(String(init?.body))).toEqual({ confirmEmail: 'a@b.c' });
    expect(session.state).toBe('signed-out');
  });

  it('stays signed in when the service refuses', async () => {
    const { session } = make((path) => (path === 'auth/account' ? json(400) : signedIn(path)));
    await session.restore();

    expect(await session.deleteAccount('wrong@b.c')).toBe(false);
    expect(session.state).toBe('signed-in');
  });
});

describe('Discogs', () => {
  it('asks to come back to the web app', async () => {
    const { session, fetcher } = make((path) => (path === 'connections/discogs/start' ? json(200, { authorizeUrl: 'https://discogs.com/authorize' }) : signedIn(path)));
    await session.restore();

    expect(await session.startDiscogs()).toBe('https://discogs.com/authorize');

    const [, init] = fetcher.mock.calls.find(([url]) => String(url).endsWith('discogs/start'))!;
    expect(JSON.parse(String(init?.body))).toEqual({ nativeScheme: 'webapp' });
  });

  it('reads the status, and a failure as not known', async () => {
    let up = true;
    const { session } = make((path) => (path === 'connections/discogs' ? (up ? json(200, { connected: true, configured: true, username: 'me' }) : json(500)) : signedIn(path)));
    await session.restore();

    expect(await session.discogsStatus()).toMatchObject({ connected: true, username: 'me' });
    up = false;
    expect(await session.discogsStatus()).toBeNull();
  });
});

describe('linked storage', () => {
  it('asks to come back to the web app', async () => {
    const { session, fetcher } = make((path) => (path === 'connections/dropbox/start' ? json(200, { authorizeUrl: 'https://www.dropbox.com/oauth2/authorize' }) : signedIn(path)));
    await session.restore();

    expect(await session.startStorage('dropbox')).toBe('https://www.dropbox.com/oauth2/authorize');

    const [, init] = fetcher.mock.calls.find(([url]) => String(url).endsWith('dropbox/start'))!;
    expect(JSON.parse(String(init?.body))).toEqual({ nativeScheme: 'webapp' });
  });

  it('has no consent page when the start fails', async () => {
    const { session } = make((path) => (path === 'connections/onedrive/start' ? json(502) : signedIn(path)));
    await session.restore();

    expect(await session.startStorage('onedrive')).toBeNull();
  });

  it('finishStorage maps 409 other-account and no-drive, and 410', async () => {
    let answer = json(200, { provider: 'dropbox', displayName: 'Ann', canWrite: false });
    const { session, fetcher } = make((path) => (path.endsWith('/finish') ? answer : signedIn(path)));
    await session.restore();

    expect(await session.finishStorage('dropbox', 's1', 'c1', true)).toEqual({ kind: 'linked' });
    const [, init] = fetcher.mock.calls.find(([url]) => String(url).endsWith('dropbox/finish'))!;
    expect(JSON.parse(String(init?.body))).toEqual({ state: 's1', code: 'c1', replace: true });

    answer = json(409, { reason: 'other-account', linkedAccount: 'Bob' });
    expect(await session.finishStorage('dropbox', 's1', 'c1', false)).toEqual({ kind: 'other-account', linkedAccount: 'Bob' });
    // An account the provider gave no name for is still another account.
    answer = json(409, { reason: 'other-account', linkedAccount: null });
    expect(await session.finishStorage('dropbox', 's1', 'c1', false)).toEqual({ kind: 'other-account', linkedAccount: null });
    // The account signed in to has no drive, so nothing was linked.
    answer = json(409, { reason: 'no-drive', linkedAccount: null });
    expect(await session.finishStorage('onedrive', 's1', 'c1', false)).toEqual({ kind: 'no-drive' });
    answer = json(410, { reason: 'expired' });
    expect(await session.finishStorage('dropbox', 's1', 'c1', false)).toEqual({ kind: 'expired' });
    answer = json(409, { reason: 'something-else' });
    expect(await session.finishStorage('dropbox', 's1', 'c1', false)).toEqual({ kind: 'failed' });
    answer = json(502);
    expect(await session.finishStorage('dropbox', 's1', 'c1', false)).toEqual({ kind: 'failed' });
  });
});

describe('paying for supporting rpm', () => {
  const paying = (checkout: Response, manage: Response = json(404)) => (path: string) => {
    if (path === 'supporter/checkout') return checkout;
    if (path === 'supporter/manage') return manage;
    return signedIn(path);
  };

  it('asks for a checkout with the account\'s token and goes there', async () => {
    const { session, fetcher, go } = make(paying(json(200, { url: 'https://checkout.stripe.com/c/pay/cs_1', alreadyPaying: false })));
    await session.restore();
    expect(await session.becomeSupporter('unlimited')).toBe(true);
    const call = fetcher.mock.calls.find(([url]) => String(url).endsWith('supporter/checkout'));
    expect(call?.[1]?.method).toBe('POST');
    expect((call?.[1]?.headers as Record<string, string>).Authorization).toBe('Bearer token');
    expect(go).toHaveBeenCalledWith('https://checkout.stripe.com/c/pay/cs_1');
  });

  it('asks for the checkout of the stop chosen', async () => {
    const { session, fetcher } = make(paying(json(200, { url: 'https://checkout.stripe.com/c/pay/cs_1', alreadyPaying: false })));
    await session.restore();
    expect(await session.becomeSupporter('gb100')).toBe(true);
    const call = fetcher.mock.calls.find(([url]) => String(url).endsWith('supporter/checkout'));
    expect(JSON.parse(String(call?.[1]?.body))).toEqual({ stop: 'gb100' });
  });

  it('stays on the page when no checkout could be had', async () => {
    const { session, go } = make(paying(json(503)));
    await session.restore();
    expect(await session.becomeSupporter('unlimited')).toBe(false);
    expect(go).not.toHaveBeenCalled();
  });

  it('opens the portal for an account that pays', async () => {
    const { session, go } = make(paying(json(503), json(200, { url: 'https://billing.stripe.com/p/session/1' })));
    await session.restore();
    expect(await session.manageSubscription()).toBe('opened');
    expect(go).toHaveBeenCalledWith('https://billing.stripe.com/p/session/1');
  });

  it('says so when the account has never paid, and that is not a failure', async () => {
    const { session, go } = make(paying(json(503), json(404)));
    await session.restore();
    expect(await session.manageSubscription()).toBe('none');
    expect(go).not.toHaveBeenCalled();
  });

  it('names the store when the account pays through one', async () => {
    const { session, go } = make(paying(json(503), json(404, { error: 'This account pays through a store.', store: 'apple' })));
    await session.restore();
    expect(await session.manageSubscription()).toBe('apple');
    expect(go).not.toHaveBeenCalled();
  });

  it('names Google Play the same way', async () => {
    const { session } = make(paying(json(503), json(404, { error: 'x', store: 'google' })));
    await session.restore();
    expect(await session.manageSubscription()).toBe('google');
  });

  it('takes a store it does not know as no subscription', async () => {
    const { session } = make(paying(json(503), json(404, { error: 'x', store: 'stripe' })));
    await session.restore();
    expect(await session.manageSubscription()).toBe('none');
  });

  it('says the portal failed when the service fails', async () => {
    const { session, go } = make(paying(json(503), json(503)));
    await session.restore();
    expect(await session.manageSubscription()).toBe('failed');
    expect(go).not.toHaveBeenCalled();
  });
});

describe('the storage stop', () => {
  it('reads the stop paid for and the store that pays', async () => {
    const { session } = make((path) => (path === 'auth/me' ? json(200, { ...me, grStorageStop: 'gb250', grSupporterStore: 'apple' }) : signedIn(path)));
    await session.restore();
    expect(session.user).toMatchObject({ storageStop: 'gb250', store: 'apple' });
  });

  it('has no store when Stripe pays or nothing pays', async () => {
    const { session } = make(signedIn);
    await session.restore();
    expect(session.user).toMatchObject({ storageStop: 'free', store: null });
  });

  it('does not show an account as free when its stop is not known', async () => {
    const { session } = make((path) => (path === 'auth/me' ? json(200, { ...me, grStorageStop: 'gb500' }) : signedIn(path)));
    await session.restore();
    expect(session.state).toBe('unreachable');
    expect(session.user).toBeNull();
  });

  const changing = (answer: () => Response, stopAfter: { value: string }) => (path: string) => {
    if (path === 'supporter/change') return answer();
    if (path === 'auth/me') return json(200, { ...me, grSupporter: true, grStorageStop: stopAfter.value });
    return signedIn(path);
  };

  it('moves up with the account\'s token and reads the account again', async () => {
    const stop = { value: 'gb100' };
    const { session, fetcher } = make(
      changing(() => {
        stop.value = 'gb250';
        return json(200, { stop: 'gb250', up: true, keepsUntil: 1_800_000_000 });
      }, stop),
    );
    await session.restore();
    const told = vi.fn();
    session.onChange(told);
    expect(await session.changeStop('gb250', true)).toEqual({ kind: 'up', stop: 'gb250' });
    const call = fetcher.mock.calls.find(([url]) => String(url).endsWith('supporter/change'));
    expect(call?.[1]?.method).toBe('POST');
    expect((call?.[1]?.headers as Record<string, string>).Authorization).toBe('Bearer token');
    expect(JSON.parse(String(call?.[1]?.body))).toEqual({ stop: 'gb250', up: true });
    expect(session.user?.storageStop).toBe('gb250');
    expect(told).toHaveBeenCalled();
  });

  it('says whether the change was shown as charged today', async () => {
    // The server never charges a change the app showed as free.
    const { session, fetcher } = make(changing(() => json(200, { stop: 'gb250', up: false, keepsUntil: 1_800_000_000 }), { value: 'gb100' }));
    await session.restore();
    await session.changeStop('gb250', false);
    const call = fetcher.mock.calls.find(([url]) => String(url).endsWith('supporter/change'));
    expect(JSON.parse(String(call?.[1]?.body))).toEqual({ stop: 'gb250', up: false });
  });

  it('says when the card was declined', async () => {
    const { session } = make(changing(() => json(402), { value: 'gb100' }));
    await session.restore();
    expect(await session.changeStop('unlimited', true)).toEqual({ kind: 'declined' });
    expect(session.user?.storageStop).toBe('gb100');
  });

  it('is a failure when the service cannot be reached', async () => {
    const { session } = make((path) => {
      if (path === 'supporter/change') throw new TypeError('offline');
      return signedIn(path);
    });
    await session.restore();
    expect(await session.changeStop('gb250', true)).toEqual({ kind: 'failed' });
  });

  it('keeps the change when the account cannot be read again afterwards', async () => {
    let reads = 0;
    const { session } = make((path) => {
      if (path === 'supporter/change') return json(200, { stop: 'gb100', up: false, keepsUntil: 1_800_000_000 });
      if (path === 'auth/me') return ++reads === 1 ? json(200, { ...me, grStorageStop: 'unlimited' }) : json(503);
      return signedIn(path);
    });
    await session.restore();
    expect(await session.changeStop('gb100', false)).toEqual({ kind: 'down', stop: 'gb100', keepsUntil: 1_800_000_000 });
    expect(session.state).toBe('signed-in');
    expect(session.user?.storageStop).toBe('unlimited');
  });
});
