// An act's pictures, from the API the desktop asks: GET artwork. Each one lives on another host, so it goes
// through the fetch route and comes back as an address in rpm's own store. An answer that could not be had is
// asked for again next time: "no picture" and "no answer" are not the same.

import { Answers, type Said } from '../api/answers';
import type { Api } from '../api/http';

export interface ArtistArtwork {
  cover: string | null;
  backgrounds: string[];
  thumbs: string[];
  logo: string | null;
}

const keyOf = (artist: string) => artist.trim().toLowerCase();

export class ArtistArt {
  private readonly answers = new Answers<ArtistArtwork>();
  private readonly found = new Map<string, string | null>();

  constructor(
    private readonly api: Pick<Api, 'reply'>,
    private readonly shown: (address: string) => Promise<string | null>,
  ) {}

  // Null when the API did not answer. A partial answer is given at once; the whole one its re-ask brings is told to
  // the listeners (see Answers).
  private artwork(artist: string): Promise<Said<ArtistArtwork> | null> {
    return this.answers
      .said(keyOf(artist), () =>
        this.api.reply(`artwork?artist=${encodeURIComponent(artist)}`, (raw) => {
          const answer = raw as Partial<ArtistArtwork>;
          return { cover: answer.cover ?? null, backgrounds: answer.backgrounds ?? [], thumbs: answer.thumbs ?? [], logo: answer.logo ?? null };
        }),
      )
      .catch(() => null);
  }

  // The wide photograph: what stands behind a banner card and on an artist tile.
  async photo(artist: string): Promise<string | null> {
    const said = await this.artwork(artist);
    const address = said?.value.backgrounds[0] ?? said?.value.thumbs[0];
    const shown = address ? await this.shown(address) : null;
    // Kept only when the answer is whole and sure: an act with no photograph, or a photograph that could be had. A
    // partial answer may name another photograph first, or none yet.
    if (said?.whole && (shown || !address)) this.found.set(keyOf(artist), shown);
    return shown;
  }

  // Calls again when the whole answer about this act arrives after a partial one was given (see Answers). A screen that
  // shows a picture from the part asks again then and gets the whole one without a request. Returns the way to stop.
  whenWhole(artist: string, again: () => void): () => void {
    const mine = keyOf(artist);
    return this.answers.listen((key) => {
      if (key === mine) again();
    });
  }

  // The photograph photo found last time, without waiting: null for an act with none, undefined when it is
  // not known yet. A tile that is drawn again shows it at once.
  knownPhoto(artist: string): string | null | undefined {
    return this.found.get(keyOf(artist));
  }

  // Every photograph there is, for the arrows on an artist page.
  async photos(artist: string): Promise<(string | null)[]> {
    const said = await this.artwork(artist);
    return Promise.all((said?.value.backgrounds ?? []).map((address) => this.shown(address)));
  }

  async logo(artist: string): Promise<string | null> {
    const logo = (await this.artwork(artist))?.value.logo;
    return logo ? this.shown(logo) : null;
  }
}
