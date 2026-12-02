// What Wikipedia says about an act or a genre, through rpm's API: the web app has no way to ask it itself.

import { Answers } from '../api/answers';
import type { Api } from '../api/http';

export interface Article {
  title: string;
  text: string;
  url: string;
  language: string;
}

export class Articles {
  private readonly answers = new Answers<Article | null>();

  constructor(
    private readonly api: Pick<Api, 'reply'>,
    private readonly languages: () => string,
  ) {}

  // A failure throws, for the page to say so, and is asked again next time. A partial answer is given at once; the
  // whole one its re-ask brings is told to the listeners (see Answers).
  private ask(query: string): Promise<Article | null> {
    const address = `metadata/article?${query}&languages=${encodeURIComponent(this.languages())}`;
    return this.answers.get(address, () => this.api.reply(address, (raw) => (raw as { article?: Article | null }).article ?? null));
  }

  ofArtist = (artist: string) => this.ask(`artist=${encodeURIComponent(artist)}`);
  ofGenre = (genre: string) => this.ask(`genre=${encodeURIComponent(genre)}`);

  // Called with the address of each subject whose whole answer arrived after a partial one. Returns the way to stop.
  listen(listener: (key: string) => void): () => void {
    return this.answers.listen(listener);
  }
}
