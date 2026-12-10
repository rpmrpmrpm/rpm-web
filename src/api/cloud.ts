// The cloud library.

import type { Api } from './http';
import type { ListPlaysEntry } from '../library/list-plays';
import type { CloudListen, PlaysEntry, PlaysRow } from '../library/plays';
import { readPage, readQuota, readStream, type CloudPage, type CloudQuota, type CloudStream, type CloudTrack } from './wire';

const PAGE_SIZE = 2000;

// Tag changes to a linked track, for PUT cloud/linked/edits. Left out means "not changed". An empty text
// or a zero clears the field.
export interface LinkedEdits {
  title?: string;
  artist?: string;
  album?: string;
  albumArtist?: string;
  genre?: string;
  year?: number;
  trackNumber?: number;
  trackCount?: number;
  discNumber?: number;
  discCount?: number;
}

export class CloudClient {
  constructor(private readonly api: Api) {}

  quota(signal?: AbortSignal): Promise<CloudQuota> {
    return this.api.json('cloud/quota', readQuota, { signal });
  }

  page(cursor: string | null, signal?: AbortSignal): Promise<CloudPage> {
    const after = cursor ? `&cursor=${encodeURIComponent(cursor)}` : '';
    // linked=1: this app lists the tracks of linked storage too. Without it the API leaves them out,
    // for apps that cannot play them.
    return this.api.json(`cloud/list?limit=${PAGE_SIZE}&linked=1${after}`, readPage, { signal });
  }

  // The whole library. A failure on any page fails the whole read: a partial list must not be taken
  // for the library.
  async list(onProgress?: (read: number) => void, signal?: AbortSignal): Promise<CloudTrack[]> {
    const tracks: CloudTrack[] = [];
    let cursor: string | null = null;
    do {
      const page: CloudPage = await this.page(cursor, signal);
      tracks.push(...page.tracks);
      cursor = page.cursor;
      onProgress?.(tracks.length);
    } while (cursor);
    return tracks;
  }

  async trackPlays(since: number): Promise<PlaysRow[]> {
    const answer = await this.api.json(`cloud/track-plays?since=${since}`, (raw) => raw as { tracks?: PlaysRow[] });
    return answer.tracks ?? [];
  }

  async sendTrackPlays(deviceId: string, tracks: PlaysEntry[]): Promise<void> {
    await this.api.call('cloud/track-plays', { method: 'PUT', body: { deviceId, tracks } });
  }

  // This browser's totals for a batch of lists, at most 200. See list-plays.ts.
  async sendListPlays(deviceId: string, lists: ListPlaysEntry[]): Promise<void> {
    await this.api.call('cloud/list-plays', { method: 'PUT', body: { deviceId, lists } });
  }

  // A batch of this browser's listens for the store's listening log, at most 500.
  async sendListens(deviceId: string, listens: CloudListen[]): Promise<void> {
    await this.api.call('cloud/listens', { method: 'PUT', body: { deviceId, listens } });
  }

  // Song ratings (0 to 10) for tracks the account holds, at most 200 per call.
  async putTrackRatings(tracks: { rpmId: string; rating: number }[]): Promise<void> {
    await this.api.call('cloud/track-ratings', { method: 'PUT', body: { tracks } });
  }

  // Moves the date added of tracks the account holds earlier (unix seconds), at most 200 per call.
  async putTrackAdded(tracks: { rpmId: string; addedAt: number }[]): Promise<void> {
    await this.api.call('cloud/track-added', { method: 'PUT', body: { tracks } });
  }

  // Changes the tags of a linked track. A linked track has no sidecar and catalog/tags does not take it.
  // Returns the store's stamp for the row.
  async putLinkedEdits(rpmId: string, edits: LinkedEdits): Promise<number> {
    const answer = await this.api.json(`cloud/linked/edits/${encodeURIComponent(rpmId)}`, (raw) => raw as { updatedAt?: number }, { method: 'PUT', body: edits });
    return typeof answer.updatedAt === 'number' ? answer.updatedAt : 0;
  }

  async remove(rpmId: string): Promise<void> {
    await this.api.call(`cloud/file/${encodeURIComponent(rpmId)}`, { method: 'DELETE' });
  }

  stream(rpmId: string, rate: number, signal?: AbortSignal): Promise<CloudStream> {
    return this.api.json(`cloud/stream/${encodeURIComponent(rpmId)}?rate=${rate}`, readStream, { signal });
  }

  // Asks the store to make a rendition, without waiting for it. The look-ahead goes
  // through this and never through a live address.
  async requestRendition(rpmIds: string[], kilobits: number): Promise<void> {
    await this.api.call('cloud/transcode', { method: 'POST', body: { rpmIds, kilobits } });
  }
}
