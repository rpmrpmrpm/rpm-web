import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { Api } from '../../src/api/http';
import { captureCrashes, listTickets, sendFeedback, sendHeldCrashes, setCrashConsent } from '../../src/report/report';

const memory = new Map<string, string>();
const listeners = new Map<string, (event: unknown) => void>();

vi.stubGlobal('localStorage', {
  getItem: (key: string) => memory.get(key) ?? null,
  setItem: (key: string, value: string) => void memory.set(key, value),
});
vi.stubGlobal('addEventListener', (name: string, listener: (event: unknown) => void) => listeners.set(name, listener));
vi.stubGlobal('navigator', { userAgent: 'test' });

const crash = (error: Error) => listeners.get('error')!({ error });

function api(call = vi.fn(async () => new Response())) {
  return { api: { call } as unknown as Api, call };
}

beforeEach(() => {
  memory.clear();
  captureCrashes();
});

const filed = () =>
  new Response(JSON.stringify({ errorId: 't_0123456789abcdef01234567', ticketId: 't_0123456789abcdef01234567', number: 12 }));

describe('feedback', () => {
  it('sendFeedback returns the ticket', async () => {
    const { api: client, call } = api(vi.fn(async () => filed()));
    expect(await sendFeedback(client, { kind: 'question', area: 'cloud', message: 'hello' })).toEqual({
      ticketId: 't_0123456789abcdef01234567',
      number: 12,
    });
    const [path, options] = call.mock.calls[0] as unknown as [string, { body: Record<string, unknown> }];
    expect(path).toBe('errors/feedback');
    expect(options.body).toMatchObject({ kind: 'question', message: 'hello', head: 'web', scope: 'full' });
    expect(options.body.atUtcTicks).toBeGreaterThan(6.3e17);
  });

  it('says so when it could not be sent, so the text stays on screen', async () => {
    const { api: client } = api(vi.fn(async () => { throw new Error('offline'); }));
    expect(await sendFeedback(client, { kind: 'problem', area: 'other', message: 'x' })).toBeNull();
  });

  it('reads no ticket from an answer without one', async () => {
    const { api: client } = api(vi.fn(async () => new Response('{}')));
    expect(await sendFeedback(client, { kind: 'problem', area: 'other', message: 'x' })).toBeNull();
  });
});

describe('tickets', () => {
  const json = (read: (raw: unknown) => unknown, raw: unknown) => read(raw);

  it('listTickets reads the list, newest first as the server sends it', async () => {
    const list = [
      { ticketId: 't_0123456789abcdef01234567', number: 12, title: 'Can I upload FLAC?', status: 'answered', updatedAt: '2026-12-15T14:00:00+00:00' },
      { ticketId: 't_89abcdef0123456701234567', number: 9, title: 'It keeps spinning.', status: 'new', updatedAt: '2026-12-14T09:30:00+00:00' },
    ];
    const client = { json: vi.fn(async (_path: string, read: (raw: unknown) => unknown) => json(read, list)) } as unknown as Api;
    expect(await listTickets(client)).toEqual(list);
    expect((client.json as ReturnType<typeof vi.fn>).mock.calls[0]?.[0]).toBe('tickets');
  });

  it('listTickets returns an empty list when there are none', async () => {
    const client = { json: vi.fn(async (_path: string, read: (raw: unknown) => unknown) => json(read, [])) } as unknown as Api;
    expect(await listTickets(client)).toEqual([]);
  });

  it('listTickets returns null on failure, never an empty list', async () => {
    const offline = { json: vi.fn(async () => { throw new Error('offline'); }) } as unknown as Api;
    const garbled = { json: vi.fn(async (_path: string, read: (raw: unknown) => unknown) => json(read, { tickets: 'no' })) } as unknown as Api;
    const partly = { json: vi.fn(async (_path: string, read: (raw: unknown) => unknown) => json(read, [{ ticketId: 't_1' }])) } as unknown as Api;
    expect(await listTickets(offline)).toBeNull();
    expect(await listTickets(garbled)).toBeNull();
    expect(await listTickets(partly)).toBeNull();
  });
});

describe('crashes', () => {
  it('sends nothing without consent', async () => {
    crash(new Error('boom'));
    const { api: client, call } = api();
    await sendHeldCrashes(client);
    expect(call).not.toHaveBeenCalled();
  });

  it('sends with consent, in the id shape the server accepts, once', async () => {
    setCrashConsent(true);
    crash(new Error('boom'));
    const { api: client, call } = api();
    await sendHeldCrashes(client);
    await sendHeldCrashes(client);
    expect(call).toHaveBeenCalledTimes(1);
    const body = (call.mock.calls[0] as unknown as [string, { body: { crashId: string; exception: string } }])[1].body;
    expect(body.crashId).toMatch(/^crash_[0-9a-f]{24}$/);
    expect(body.exception).toContain('boom');
  });

  it('keeps a crash that could not be sent', async () => {
    setCrashConsent(true);
    crash(new Error('boom'));
    await sendHeldCrashes(api(vi.fn(async () => { throw new Error('offline'); })).api);
    const { api: client, call } = api();
    await sendHeldCrashes(client);
    expect(call).toHaveBeenCalledTimes(1);
  });
});
