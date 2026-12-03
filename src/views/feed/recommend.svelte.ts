// The Recommend window: a song, an album or a station, as its card draws it, a note (optional) and Recommend. It is
// sent with the check for words that may offend, as a post is. Sent, it says so for a moment and closes, and the post
// goes to the top of the reader's own page. The desktop's FeedRecommend.Compose does the same.

import { LONGEST_POST, type Community, type Post, type Recommend } from '../../api/community';

// How long "Recommended" stays before the window closes.
const SENT_MS = 1600;

const KICKERS = { song: 'Rpm_Profile_RecommendsSong', album: 'Rpm_Profile_RecommendsAlbum', station: 'Rpm_Profile_RecommendsStation' } as const;

// The line over a recommended item: "Recommends a song", and so on.
export const kickerOf = (what: Recommend): string => KICKERS[what.kind];

export interface RecommendServices {
  community: Pick<Community, 'createPost' | 'deletePost'>;
  // Sends with the check, and asks the writer when the server holds it back. Null when they chose to change it.
  checked: <T>(send: (check: boolean) => Promise<T>) => Promise<T | null>;
  // The post was sent: it goes on the reader's own page.
  written: (post: Post) => void;
  close: () => void;
  wait: (ms: number) => Promise<void>;
}

export class RecommendDraft {
  note = $state('');
  sending = $state(false);
  sent = $state(false);
  // The string key of what went wrong, under the note.
  trouble = $state<string | null>(null);

  readonly longest = LONGEST_POST;

  constructor(
    readonly what: Recommend,
    private readonly services: RecommendServices,
  ) {}

  async send() {
    if (this.sending || this.sent) return;
    this.sending = true;
    this.trouble = null;
    const { community, checked } = this.services;
    const note = this.note.trim();
    let post: Post | null;
    try {
      post = await checked((check) => community.createPost(note, null, { check, recommend: this.what }));
    } catch {
      this.sending = false;
      this.trouble = 'Rpm_Profile_RecommendFailed';
      return;
    }
    if (!post) {
      // The writer chose to change the note.
      this.sending = false;
      return;
    }
    if (!post.recommend) {
      // A server older than recommendations kept the note as a plain post. It is taken back.
      try {
        await community.deletePost(post.postId);
      } catch {
        // It stays as a plain post; the reader can delete it from their page.
      }
      this.sending = false;
      this.trouble = 'Rpm_Profile_TabNotReady';
      return;
    }
    this.services.written(post);
    this.sending = false;
    this.sent = true;
    await this.services.wait(SENT_MS);
    this.services.close();
  }
}
