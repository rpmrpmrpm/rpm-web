// Whether this browser can play a station: a secure stream, and an HLS one only where the browser plays HLS itself.

import type { RadioStation } from '../../radio/station';

// Asked once, at the first HLS station. The Feed imports this module at start-up, so asking at load would make an
// element on every page.
let hlsWorks: boolean | null = null;

function playsHls(): boolean {
  hlsWorks ??= typeof document !== 'undefined' && document.createElement('audio').canPlayType('application/vnd.apple.mpegurl') !== '';
  return hlsWorks;
}

export const playable = (station: RadioStation): boolean => station.streamUrl.startsWith('https://') && (!station.isHls || playsHls());
