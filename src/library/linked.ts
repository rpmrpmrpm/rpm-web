// Tracks from linked storage: files in the person's own Dropbox or OneDrive that rpm lists and plays
// where they are.

import { isLinked, type CloudTrack } from '../api/wire';

// The provider's name as people know it, for "Sign in to Dropbox again". A name is not translated.
export function providerName(provider: string | null): string {
  switch (provider) {
    case 'dropbox':
      return 'Dropbox';
    case 'onedrive':
      return 'OneDrive';
    case 'googledrive':
      return 'Google Drive';
    default:
      return provider ?? '';
  }
}

// The tracks a delete may remove from rpm's cloud. A linked track's file is in the person's own
// storage, so rpm never offers to delete it. Empty means there is nothing to delete.
export const deletable = (tracks: readonly CloudTrack[]): CloudTrack[] => tracks.filter((track) => !isLinked(track));

// Whether the menus offer the editors for these tracks: Edit track, Edit album, the edit of several tracks,
// Recognise and Name tracks. rpm only reads linked storage, and the tags of those tracks are not edited in rpm.
// One linked track is enough, so an edit never changes only part of a record. The desktop's EditOffer is the
// same rule.
export const tagsEditable = (tracks: readonly CloudTrack[]): boolean => !tracks.some(isLinked);
