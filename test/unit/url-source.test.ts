import { afterEach, beforeEach, describe, expect, it } from 'vitest';

// @ts-expect-error chain.js is plain JavaScript, shared with the tests that run in Node.
import { UrlSource } from '../../src/audio/chain.js';

// A file of 300,000 bytes: more than one block of 256 KB, so a full read needs two range requests.
const FILE = Uint8Array.from({ length: 300_000 }, (_, i) => i % 251);

interface Host {
  status: number;
  // Whether the page may read Content-Range. A host that does not list it in Access-Control-Expose-Headers
  // hides it, and the browser returns null for it.
  exposesRange: boolean;
}

let host: Host;
let ranges: string[];

// The part of XMLHttpRequest that UrlSource uses, answering from FILE as the host would.
class HostRequest {
  status = 0;
  response: ArrayBuffer | null = null;
  private range = '';
  private contentRange: string | null = null;

  open() {}
  setRequestHeader(name: string, value: string) {
    if (name === 'Range') this.range = value;
  }
  send() {
    ranges.push(this.range);
    this.status = host.status;
    if (host.status === 200) {
      this.response = FILE.slice().buffer;
      return;
    }
    const [from, to] = this.range.replace('bytes=', '').split('-').map(Number) as [number, number];
    const end = Math.min(to, FILE.length - 1);
    this.response = FILE.slice(from, end + 1).buffer;
    this.contentRange = `bytes ${from}-${end}/${FILE.length}`;
  }
  getResponseHeader(name: string) {
    return name === 'Content-Range' && host.exposesRange ? this.contentRange : null;
  }
}

const readAll = (source: { size: number; read(view: Uint8Array): number }) => {
  const out = new Uint8Array(source.size);
  let at = 0;
  for (;;) {
    const read = source.read(out.subarray(at, Math.min(at + 65_536, out.length)));
    if (read <= 0) break;
    at += read;
  }
  return out.subarray(0, at);
};

describe('a track read by range', () => {
  const saved = globalThis.XMLHttpRequest;
  beforeEach(() => {
    ranges = [];
    (globalThis as { XMLHttpRequest: unknown }).XMLHttpRequest = HostRequest;
  });
  afterEach(() => {
    (globalThis as { XMLHttpRequest: unknown }).XMLHttpRequest = saved;
  });

  it('takes the size from Content-Range when the host lets the page read it', () => {
    host = { status: 206, exposesRange: true };
    const source = new UrlSource('https://content.example/f', null);
    expect(source.size).toBe(FILE.length);
    expect(readAll(source)).toEqual(FILE);
  });

  it('plays the whole file when the host hides Content-Range and the API gave the size', () => {
    host = { status: 206, exposesRange: false };
    const source = new UrlSource('https://content.example/f', FILE.length);
    expect(source.size).toBe(FILE.length);
    expect(readAll(source)).toEqual(FILE);
    expect(ranges).toEqual(['bytes=0-262143', 'bytes=262144-524287']);
  });

  it('refuses a part of a file of unknown size, instead of playing the first block as the whole track', () => {
    host = { status: 206, exposesRange: false };
    expect(() => new UrlSource('https://content.example/f', null)).toThrow(/size/);
  });

  it('reads a live transcode, which answers with everything, as one whole file', () => {
    host = { status: 200, exposesRange: false };
    const source = new UrlSource('https://content.example/live', null);
    expect(source.size).toBe(FILE.length);
    expect(readAll(source)).toEqual(FILE);
    expect(ranges).toHaveLength(1);
  });
});
