import { afterEach, describe, expect, it, vi } from 'vitest';

import { Covers } from '../../src/library/covers';

// An API whose cover store holds a picture under one key.
function store(keys: string[]) {
  const asked: string[] = [];
  const api = {
    async json(path: string, read: (raw: unknown) => unknown) {
      asked.push(path);
      if (path === 'cloud/art') return read({ albums: keys.map((albumKey) => ({ albumKey, updatedAt: 3 })) });
      return read({ url: `https://store.example/${path}` });
    },
  };
  return { api, asked };
}

describe('a cover asked for by its keys', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('is the picture under the first key the store holds', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(new Blob(['picture'], { type: 'image/jpeg' }))));
    const { api, asked } = store(['by-track-artist']);
    const covers = new Covers(api as never);

    const url = await covers.urlOf(['by-album-artist', 'by-track-artist'], 128);

    expect(url).toMatch(/^blob:/);
    expect(asked).toEqual(['cloud/art', 'cloud/art/by-track-artist?size=128']);
  });

  it('is asked for again after the picture could not be fetched', async () => {
    const answers = [new Response('busy', { status: 503 }), new Response(new Blob(['picture'], { type: 'image/jpeg' }))];
    vi.stubGlobal('fetch', vi.fn(async () => answers.shift()!));
    const { api } = store(['by-album-artist']);
    const covers = new Covers(api as never);

    expect(await covers.urlOf(['by-album-artist'], 128)).toBeNull();
    expect(await covers.urlOf(['by-album-artist'], 128)).toMatch(/^blob:/);
  });

  it('is none when the store holds no picture under any of them', async () => {
    const { api } = store(['another-album']);
    const covers = new Covers(api as never);

    expect(await covers.urlOf(['by-album-artist'], 128)).toBeNull();
  });
});
