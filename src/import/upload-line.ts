// What every upload of this page shares: the lanes, the connections to the store, the room left in the account and
// the confirmations. The import from files and the import from another app use the same one, so two imports at the
// same time do not count on the same bandwidth or the same room twice.

import { ApiError, type Api } from '../api/http';
import type { PutOptions, Transfers } from '../api/transfers';
import { readQuota, type CloudQuota } from '../api/wire';
import { UploadLanes, type LaneLimits } from './upload-lanes';

// A browser opens at most six connections to one host, and playback reads from the same host.
const PUTS_AT_ONCE = 4;
// The most uploads the service confirms in one request (CloudController.MostCompleted).
const CONFIRMED_AT_ONCE = 25;
const CONFIRM_TRIES = 4;

export class QuotaFull extends Error {}

// The room left in the account. A track under way keeps its size reserved, so tracks sent at the same time do not
// each count on the same free space.
export class Room {
  private quota: CloudQuota | null = null;
  private reserved = 0;
  private waiting: (() => void)[] = [];

  // The account's usage as the service gives it. Null when it could not be read: then nothing is refused here, and
  // the service decides at the confirmation.
  learn(quota: CloudQuota | null) {
    this.quota = quota;
    this.wake();
  }

  get known(): boolean {
    return this.quota !== null;
  }

  // Reserves room for a track, or throws QuotaFull. A track that fits only when another one under way fails waits
  // for that one to end.
  async reserve(bytes: number): Promise<void> {
    while (this.quota && !this.quota.unlimited && this.quota.usedBytes + this.reserved + bytes > this.quota.quotaBytes) {
      if (this.quota.usedBytes + bytes > this.quota.quotaBytes) throw new QuotaFull();
      await new Promise<void>((again) => this.waiting.push(again));
    }
    this.reserved += bytes;
  }

  // The track ended without being stored.
  release(bytes: number) {
    this.reserved -= bytes;
    this.wake();
  }

  // The tracks are in the account, and the usage has them in it. Both change together, so no track is counted twice.
  stored(bytes: number, quota: CloudQuota) {
    this.reserved -= bytes;
    this.learn(quota);
  }

  private wake() {
    for (const again of this.waiting.splice(0)) again();
  }
}

// One upload as the service confirms it (POST cloud/upload/complete/batch).
export interface Upload {
  rpmId: string;
  sha256: string;
  relativePath: string;
  title: string | null;
  artist: string | null;
  album: string | null;
  tags: unknown;
  addedAt: number;
  // The service makes the 128 kbit/s copy. The page encodes nothing.
  wantsRendition: true;
}

interface Answer {
  items: { rpmId: string; status: number; message: string | null }[];
  quota: CloudQuota;
}

function readAnswer(raw: unknown): Answer {
  const { items, quota } = (raw ?? {}) as { items?: unknown; quota?: unknown };
  if (!Array.isArray(items)) throw new ApiError(200, 'The confirmation names no uploads.');
  return { items: items as Answer['items'], quota: readQuota(quota) };
}

// Confirms uploads, one request at a time. Tracks that finish while a request is under way go together in the next
// one. The service links the tracks of an account one after another, so more requests at once would only wait for
// each other.
export class Confirmations {
  private readonly waiting: { upload: Upload; reserved: number; done: () => void; fail: (error: unknown) => void }[] = [];
  private sending = false;

  constructor(private readonly api: Api, private readonly room: Room, private readonly pause: (ms: number) => Promise<void>) {}

  // Resolves when the track is in the account. reserved is the room the track holds; it goes back in every case.
  confirm(upload: Upload, reserved: number): Promise<void> {
    return new Promise((done, fail) => {
      this.waiting.push({ upload, reserved, done, fail });
      if (!this.sending) void this.send();
    });
  }

  private async send() {
    this.sending = true;
    while (this.waiting.length > 0) {
      const batch = this.waiting.splice(0, CONFIRMED_AT_ONCE);
      const reserved = batch.reduce((sum, one) => sum + one.reserved, 0);
      try {
        const { items, quota } = await this.ask(batch.map((one) => one.upload));
        this.room.stored(reserved, quota);
        batch.forEach((one, i) => {
          const item = items[i];
          if (item?.rpmId !== one.upload.rpmId) one.fail(new ApiError(200, 'The confirmation does not name the upload.'));
          else if (item.status === 200) one.done();
          else if (item.status === 413) one.fail(new QuotaFull());
          else one.fail(new ApiError(item.status, item.message ?? `The confirmation answered ${item.status}.`));
        });
      } catch (error) {
        this.room.release(reserved);
        for (const one of batch) one.fail(error);
      }
    }
    this.sending = false;
  }

  // Asked again when no answer came: the service gives the same answer for a track it has confirmed already.
  private async ask(items: Upload[]): Promise<Answer> {
    for (let attempt = 1; ; attempt++) {
      try {
        return await this.api.json('cloud/upload/complete/batch', readAnswer, { method: 'POST', body: { items } });
      } catch (error) {
        if (!(error instanceof ApiError) || !error.transient || attempt >= CONFIRM_TRIES) throw error;
        await this.pause(1000 * 2 ** (attempt - 1));
      }
    }
  }
}

export class UploadLine {
  readonly lanes: UploadLanes;
  readonly room = new Room();
  readonly confirmations: Confirmations;
  private puts = 0;
  private readonly waiting: (() => void)[] = [];

  constructor(
    api: Api,
    private readonly transfers: Transfers,
    limits: LaneLimits,
    // The wait before another try. A test makes it instant.
    readonly pause: (ms: number) => Promise<void> = (ms) => new Promise((done) => setTimeout(done, ms)),
  ) {
    this.lanes = new UploadLanes(limits);
    this.confirmations = new Confirmations(api, this.room, pause);
  }

  // A PUT to the store, as soon as one of the connections is free. Its bytes count for the speed.
  async put(url: string, body: Uint8Array, options: Omit<PutOptions, 'onSent'>): Promise<void> {
    if (this.puts >= PUTS_AT_ONCE) await new Promise<void>((go) => this.waiting.push(go));
    else this.puts++;
    try {
      await this.transfers.put(url, body, { ...options, onSent: (bytes) => this.lanes.sent(bytes) });
    } finally {
      // The connection goes to the next one waiting, or is free again.
      const next = this.waiting.shift();
      if (next) next();
      else this.puts--;
    }
  }
}
