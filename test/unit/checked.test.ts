import { describe, expect, it, vi } from 'vitest';

import { ApiError } from '../../src/api/http';
import { sendChecked } from '../../src/social/checked';

const heldBack = () => new ApiError(422, 'held', null, { mayOffend: true, words: ['bad'] });

describe('a post sent with the check for words that may offend', () => {
  it('is sent once, with the check, when nothing is held back', async () => {
    const send = vi.fn(async (check: boolean) => `sent ${check}`);
    const ask = vi.fn();
    expect(await sendChecked(send, ask)).toBe('sent true');
    expect(ask).not.toHaveBeenCalled();
  });

  it('is sent again without the check when the writer posts it anyway', async () => {
    const send = vi.fn().mockRejectedValueOnce(heldBack()).mockResolvedValueOnce('posted');
    expect(await sendChecked(send, async () => true)).toBe('posted');
    expect(send.mock.calls).toEqual([[true], [false]]);
  });

  it('is kept, and nothing is sent again, when the writer edits it', async () => {
    const send = vi.fn().mockRejectedValueOnce(heldBack());
    expect(await sendChecked(send, async () => false)).toBeNull();
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('fails as the send fails, without asking, for any other failure', async () => {
    const ask = vi.fn();
    await expect(sendChecked(async () => Promise.reject(new ApiError(500, 'down')), ask)).rejects.toBeInstanceOf(ApiError);
    expect(ask).not.toHaveBeenCalled();
  });
});
