// The owner the desktop app writes in the ID3 unique file id frame (UFID) of an MP3, WAV or AIFF file, and the
// "mean" of the MP4 freeform atom ----:com.rpm.id:id.
const OWNER = 'com.rpm.id';

// The id in the file's own tags, in whichever tag format the file has.
export function rpmIdOf(native: Record<string, { id: string; value: unknown }[]>): string | null {
  for (const tags of Object.values(native)) {
    for (const tag of tags) {
      if (tag.id === 'UFID') {
        const frame = tag.value as { owner_identifier?: string; identifier?: Uint8Array };
        if (frame?.owner_identifier !== OWNER || !frame.identifier) continue;
        const text = new TextDecoder().decode(frame.identifier).trim();
        if (text) return text;
      } else if (/(^|:)RPM_ID$/i.test(tag.id) || tag.id === `----:${OWNER}:id`) {
        const value = Array.isArray(tag.value) ? tag.value[0] : tag.value;
        const text = typeof value === 'string' ? value : (value as { text?: string })?.text;
        if (text) return text;
      }
    }
  }
  return null;
}
