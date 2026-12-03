import { describe, expect, it, vi } from 'vitest';

import { ApiError } from '../../src/api/http';
import { Articles, type Article } from '../../src/library/articles';
import { replying, settled, waiting, whole } from './replies';

const article = (title: string): Article => ({ title, text: 'Text.', url: `https://en.wikipedia.org/wiki/${title}`, language: 'en' });

describe('articles', () => {
  it('asks once per subject and language', async () => {
    const reply = replying(() => ({ article: article('Björk') }));
    const articles = new Articles({ reply } as never, () => 'is,en');
    expect((await articles.ofArtist('Björk'))?.title).toBe('Björk');
    await articles.ofArtist('Björk');
    expect(reply).toHaveBeenCalledTimes(1);
    expect(reply.mock.calls[0]![0]).toBe('metadata/article?artist=Bj%C3%B6rk&languages=is%2Cen');
  });

  it('throws a failure, and asks again next time', async () => {
    const reply = vi.fn(async () => {
      throw new ApiError(502, 'down');
    });
    const articles = new Articles({ reply } as never, () => 'en');
    await expect(articles.ofGenre('Jazz')).rejects.toThrow();
    await expect(articles.ofGenre('Jazz')).rejects.toThrow();
    expect(reply).toHaveBeenCalledTimes(2);
  });

  // No article in a partial answer is not "no article".
  it('keeps the whole answer a re-ask brings after a partial one, and tells the screens that show this subject', async () => {
    const first = waiting<Article | null>(null);
    const reply = vi.fn(async () => first.reply);
    const articles = new Articles({ reply } as never, () => 'en');
    const told: string[] = [];
    articles.whenGenre('Jazz', () => told.push('genre'));
    articles.whenArtist('Jazz', () => told.push('artist'));

    expect(await articles.ofGenre('Jazz')).toBeNull();
    first.settle(whole(article('Jazz')));
    await settled();

    expect((await articles.ofGenre('Jazz'))?.title).toBe('Jazz');
    expect(reply).toHaveBeenCalledTimes(1);
    expect(told).toEqual(['genre']);
  });
});
