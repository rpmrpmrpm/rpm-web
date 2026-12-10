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
