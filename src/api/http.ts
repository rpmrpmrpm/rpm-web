// Calls to the rpm services. The site reaches them on its own address, under /api and /accounts.

// A call that failed. An error is not an empty answer: a caller must never treat this as "no tracks"
// or "no results", and must not store it as one.
export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    // For a 503 that names a Retry-After: the API is still asking, and says when to ask again.
    readonly retryAfterMs: number | null = null,
    // What a refusal (400, 404, 409, 422) says in its body, as JSON: why the server refused, for the caller to tell
    // the reader. Null for other failures and for a body that is not JSON.
    readonly said: unknown = null,
  ) {
    super(message);
    this.name = 'ApiError';
  }

  // No answer from the service, or an answer that says to try again.
  get transient(): boolean {
    return this.status === 0 || this.status === 429 || this.status >= 500;
  }
}

export interface TokenSource {
  // The access token, refreshed if it is about to expire. Null when nobody is signed in. renew asks
  // for a new token, because the service has refused the current one.
  accessToken(options?: { renew: boolean }): Promise<string | null>;
}

export interface CallOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
  body?: unknown;
  // Bytes sent as they are, with their own type, in place of a JSON body: a picture.
  raw?: { bytes: Uint8Array; type: string };
  signal?: AbortSignal;
  // Read past the browser's cache: the one re-ask after a partial answer.
  fresh?: boolean;
  // The browser finishes the request after the page is closed: the last call made as a tab closes.
  keepalive?: boolean;
}

// What the rpm API says about an answer: whether it is only part of one, and how long to wait before asking again.
// A partial answer carries X-RPM-Partial and Retry-After; a whole answer carries neither. The API also lists the pending
// parts in the body (pending). It sets that list exactly when it sets the header, so the header alone is read. The
// matching code on the other apps is AnswerMarks in RPM.Core, in the iOS app and in the Android core.
export interface AnswerMarks {
  partial: boolean;
  retryAfterMs: number;
}

export const PARTIAL_HEADER = 'X-RPM-Partial';

// Tells the API that this app understands rpm's own ids (see entry-ids.ts).
export const ENTRIES_HEADER = 'X-RPM-Entries';

const DEFAULT_WAIT_MS = 5000;
// The shortest wait: a zero or a date in the past must not make a loop of requests.
const MIN_WAIT_MS = 1000;
// The longest wait. Play counts say 31 seconds; nothing the API asks takes longer.
const MAX_WAIT_MS = 60_000;

// The Retry-After header as a wait in milliseconds: seconds, or an HTTP date. Kept between one second and a minute.
export function waitMs(header: string | null, now: number): number {
  const text = header?.trim() ?? '';
  let named: number | null = null;
  if (/^-?\d+$/.test(text)) {
    named = Math.min(Number(text), MAX_WAIT_MS / 1000) * 1000;
  } else if (text) {
    const at = Date.parse(text);
    if (!Number.isNaN(at)) named = at - now;
  }
  return Math.min(Math.max(named ?? DEFAULT_WAIT_MS, MIN_WAIT_MS), MAX_WAIT_MS);
}

export function marksOf(response: Response, now = Date.now()): AnswerMarks {
  return { partial: response.headers.has(PARTIAL_HEADER), retryAfterMs: waitMs(response.headers.get('Retry-After'), now) };
}

// An answer from the rpm API that may be only part of one. Show value at once; keep it only when whole. later is the
// one re-ask after the wait the API names: it is not tied to the page that asked, so its answer can be kept for the
// next page, and it gives null when the re-ask was not answered. It is null for a whole answer and for the re-ask's
// own answer: there is only one re-ask.
export interface Reply<T> {
  value: T;
  whole: boolean;
  later: Promise<Reply<T> | null> | null;
}

// The last answer there will be: the re-ask's when there is one and it was answered, otherwise this one. For callers
// that keep what they get and have nothing to show before it.
export async function lastOf<T>(reply: Reply<T>): Promise<Reply<T>> {
  return (reply.later ? await reply.later : null) ?? reply;
}

// The answers whose body says why the server refused. A 404 from the stream route says why a linked
// track cannot be played: the file is missing, the storage is unlinked, or it needs a sign-in.
const REFUSALS = new Set([400, 404, 409, 422]);

const ATTEMPTS = 3;
const FIRST_WAIT_MS = 400;

type Fetcher = typeof fetch;

export class Api {
  constructor(
    private readonly base: string,
    private readonly tokens: TokenSource,
    private readonly fetcher: Fetcher = (...args) => fetch(...args),
    private readonly wait: (ms: number) => Promise<void> = (ms) => new Promise((done) => setTimeout(done, ms)),
  ) {}

  async call(path: string, options: CallOptions = {}): Promise<Response> {
    return this.calling(path, options, false);
  }

  // stillAsking: a 503 that names a Retry-After is not tried again here. reply waits it out once instead.
  private async calling(path: string, options: CallOptions, stillAsking: boolean): Promise<Response> {
    const method = options.method ?? 'GET';

    // Only a read is repeated. Repeating a write that reached the service could do it twice.
    const attempts = method === 'GET' ? ATTEMPTS : 1;

    for (let attempt = 1; ; attempt++) {
      try {
        return await this.send(path, method, options);
      } catch (error) {
        const asking = stillAsking && error instanceof ApiError && error.retryAfterMs !== null;
        const again = error instanceof ApiError && error.transient && !asking && attempt < attempts;
        if (!again) throw error;
        await this.wait(FIRST_WAIT_MS * 2 ** (attempt - 1));
      }
    }
  }

  async json<T>(path: string, read: (raw: unknown) => T, options: CallOptions = {}): Promise<T> {
    return this.parse(path, await this.call(path, options), read);
  }

  // A read from the catalogue, whose answer may be only part of one (see Reply). A first partial answer carries one
  // re-ask after Retry-After. A 503 that names a Retry-After means the API is still asking: it is waited out once and
  // asked once more, and that answer is given, because there is nothing to show before it.
  reply<T>(path: string, read: (raw: unknown) => T, options: CallOptions = {}): Promise<Reply<T>> {
    return this.replying(path, read, options, true);
  }

  private async replying<T>(path: string, read: (raw: unknown) => T, options: CallOptions, first: boolean): Promise<Reply<T>> {
    let response: Response;
    try {
      response = await this.calling(path, options, true);
    } catch (error) {
      if (!first || !(error instanceof ApiError) || error.retryAfterMs === null) throw error;
      await this.wait(error.retryAfterMs);
      return this.replying(path, read, { ...options, fresh: true }, false);
    }

    const value = await this.parse(path, response, read);
    const marks = marksOf(response);
    if (!marks.partial) return { value, whole: true, later: null };
    if (!first) return { value, whole: false, later: null };

    // Not tied to the caller's signal: a page that closes does not stop it.
    const again = { ...options, fresh: true, signal: undefined };
    const later = (async () => {
      await this.wait(marks.retryAfterMs);
      try {
        return await this.replying(path, read, again, false);
      } catch {
        return null;
      }
    })();
    return { value, whole: false, later };
  }

  private async parse<T>(path: string, response: Response, read: (raw: unknown) => T): Promise<T> {
    let raw: unknown;
    try {
      raw = await response.json();
    } catch {
      throw new ApiError(response.status, `The answer from ${path} is not JSON.`);
    }
    return read(raw);
  }

  private async send(path: string, method: string, options: CallOptions): Promise<Response> {
    const first = await this.once(path, method, options, await this.tokens.accessToken());
    if (first.status !== 401) return this.checked(path, first);

    // The token may have ended while the request travelled. One new token, one more try.
    const token = await this.tokens.accessToken({ renew: true });
    if (!token) return this.checked(path, first);
    return this.checked(path, await this.once(path, method, options, token));
  }

  private async once(path: string, method: string, options: CallOptions, token: string | null): Promise<Response> {
    const headers: Record<string, string> = { [ENTRIES_HEADER]: 'rpm' };
    if (token) headers.Authorization = `Bearer ${token}`;
    if (options.raw) headers['Content-Type'] = options.raw.type;
    else if (options.body !== undefined) headers['Content-Type'] = 'application/json';
    const body = options.raw ? (options.raw.bytes as BodyInit) : options.body === undefined ? undefined : JSON.stringify(options.body);

    try {
      return await this.fetcher(`${this.base}${path}`, {
        method,
        headers,
        body,
        signal: options.signal,
        ...(options.fresh ? { cache: 'no-store' as const } : {}),
        ...(options.keepalive ? { keepalive: true } : {}),
      });
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') throw error;
      throw new ApiError(0, `No answer from ${path}.`);
    }
  }

  private async checked(path: string, response: Response): Promise<Response> {
    if (response.ok) return response;
    const retryAfter = response.status === 503 ? response.headers.get('Retry-After') : null;
    const said = REFUSALS.has(response.status) ? await response.json().catch(() => null) : null;
    throw new ApiError(response.status, `${path} answered ${response.status}.`, retryAfter === null ? null : waitMs(retryAfter, Date.now()), said);
  }
}
