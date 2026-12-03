// A post or a reply sent with the check for words that may offend, as the other apps send it. When the server holds
// it back, the writer is asked: "Post anyway" sends it again without the check, and "Edit my post" goes back to the
// box with the text kept.

import { mayOffend } from '../api/community';

// send: sends the text; its argument is whether to ask for the check. postAnyway: asks the writer, and answers true
// for "Post anyway". Answers the server's answer, or null when the writer chose to change the text. Any other failure
// is thrown as it came.
export async function sendChecked<T>(send: (check: boolean) => Promise<T>, postAnyway: () => Promise<boolean>): Promise<T | null> {
  try {
    return await send(true);
  } catch (error) {
    if (!mayOffend(error)) throw error;
  }
  return (await postAnyway()) ? send(false) : null;
}

// How a post or a reply from a box went. kept: the writer chose to change the text; nothing was posted, and the
// text stays in the box.
export type Sent = 'sent' | 'kept' | 'failed';
