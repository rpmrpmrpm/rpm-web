import { describe, expect, it, vi } from 'vitest';

import type { Post, Recommend } from '../../src/api/community';
import { kickerOf, RecommendDraft, type RecommendServices } from '../../src/views/feed/recommend.svelte';

const what: Recommend = { kind: 'album', album: { artist: 'Manu Chao', title: 'Clandestino', year: 1998, albumId: null, albumKey: null } };

const post = (recommend: Recommend | null): Post => ({
  ownerId: 'me',
  postId: 'p',
  authorName: 'Me',
  hasAvatar: false,
  body: 'Why',
  song: null,
  createdAt: 1,
  ups: 0,
  downs: 0,
  score: 0,
  myVote: 0,
  replyCount: 0,
  authorDeleted: false,
  authorSupporter: false,
  authorDeveloper: false,
  recommend,
});

function services(createPost: RecommendServices['community']['createPost'], checked: RecommendServices['checked'] = (send) => send(true)) {
  const made: RecommendServices = {
    community: { createPost, deletePost: vi.fn().mockResolvedValue(undefined) },
    checked,
    written: vi.fn(),
    close: vi.fn(),
    wait: () => Promise.resolve(),
  };
  return made;
}

describe('a recommendation', () => {
  it('says what it recommends over the item', () => {
    expect(kickerOf({ kind: 'song', song: { artist: 'A', title: 'T', album: '' } })).toBe('Rpm_Profile_RecommendsSong');
    expect(kickerOf(what)).toBe('Rpm_Profile_RecommendsAlbum');
  });

  it('is sent with the check and the note trimmed, goes on the reader\'s page, says so and closes', async () => {
    const createPost = vi.fn().mockResolvedValue(post(what));
    const made = services(createPost);
    const draft = new RecommendDraft(what, made);
    draft.note = '  Why  ';
    await draft.send();
    expect(createPost).toHaveBeenCalledWith('Why', null, { check: true, recommend: what });
    expect(made.written).toHaveBeenCalledWith(post(what));
    expect(draft.sent).toBe(true);
    expect(made.close).toHaveBeenCalled();
  });

  it('stays open with its note when the writer chose to change it', async () => {
    const made = services(vi.fn(), async () => null);
    const draft = new RecommendDraft(what, made);
    draft.note = 'Rude';
    await draft.send();
    expect(draft.note).toBe('Rude');
    expect(draft.trouble).toBeNull();
    expect(draft.sending).toBe(false);
    expect(made.close).not.toHaveBeenCalled();
  });

  it('says it could not be sent, and stays open to try again', async () => {
    const made = services(vi.fn().mockRejectedValue(new Error('down')));
    const draft = new RecommendDraft(what, made);
    await draft.send();
    expect(draft.trouble).toBe('Rpm_Profile_RecommendFailed');
    expect(draft.sending).toBe(false);
    expect(made.close).not.toHaveBeenCalled();
  });

  it('takes the post back when the server kept no item, and says the tab is not ready', async () => {
    const made = services(vi.fn().mockResolvedValue(post(null)));
    const draft = new RecommendDraft(what, made);
    await draft.send();
    expect(made.community.deletePost).toHaveBeenCalledWith('p');
    expect(made.written).not.toHaveBeenCalled();
    expect(draft.trouble).toBe('Rpm_Profile_TabNotReady');
  });

  it('sends once while a send is on its way', async () => {
    let answer!: (post: Post) => void;
    const createPost = vi.fn().mockReturnValue(new Promise<Post>((done) => (answer = done)));
    const draft = new RecommendDraft(what, services(createPost));
    const first = draft.send();
    await draft.send();
    answer(post(what));
    await first;
    expect(createPost).toHaveBeenCalledTimes(1);
  });
});
