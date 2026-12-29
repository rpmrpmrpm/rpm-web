// Bytes sent to a presigned address of the store.

import { ApiError } from './http';

export interface PutOptions {
  contentType: string;
  checksum?: string;
  // Told the bytes that left since the last call. A put that succeeds has told all of them.
  onSent?: (bytes: number) => void;
}

export interface Transfers {
  put(url: string, body: Uint8Array, options: PutOptions): Promise<void>;
}

// A PUT with progress, which fetch cannot report for an upload.
export const browserTransfers: Transfers = {
  put(url, body, options) {
    return new Promise((done, fail) => {
      let told = 0;
      const tell = (loaded: number) => {
        if (loaded <= told) return;
        options.onSent?.(loaded - told);
        told = loaded;
      };
      const request = new XMLHttpRequest();
      request.open('PUT', url);
      request.setRequestHeader('Content-Type', options.contentType);
      if (options.checksum) request.setRequestHeader('x-amz-checksum-sha256', options.checksum);
      if (options.onSent) request.upload.onprogress = (event) => tell(Math.min(event.loaded, body.length));
      request.onload = () => {
        if (request.status >= 300) return fail(new ApiError(request.status, 'The store refused the upload.'));
        tell(body.length);
        done();
      };
      request.onerror = () => fail(new ApiError(0, 'The upload was interrupted.'));
      request.send(body as BufferSource);
    });
  },
};
