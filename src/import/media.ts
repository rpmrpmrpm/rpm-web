// Calls to the import workers, as promises.

import type { ArtBytes, Fingerprint, ToImportWorker } from './import.worker';
import type { TrackTags } from './queue';

type Message = ToImportWorker extends infer M ? (M extends { id: number } ? Omit<M, 'id'> : never) : never;

export interface ImportMedia {
  tags(file: File): Promise<{ tags: TrackTags; hasArt: boolean }>;
  art(file: File): Promise<ArtBytes | null>;
  canonical(file: File, extension: string): Promise<{ bytes: Uint8Array; sha256: string }>;
  fingerprint(file: File): Promise<Fingerprint>;
  clip(file: File, kilobits: number, start: number, seconds: number): Promise<Uint8Array>;
}

// One worker, started by the first call to it.
class ImportWorker {
  private worker: Worker | null = null;
  private ready: Promise<void> | null = null;
  private nextId = 1;
  private readonly waiting = new Map<number, { done: (value: never) => void; fail: (error: Error) => void }>();

  private start(): Promise<void> {
    this.ready ??= new Promise((ready, failed) => {
      this.worker = new Worker(new URL('./import.worker.ts', import.meta.url), { type: 'module' });
      this.worker.onerror = (event) => failed(new Error(event.message));
      this.worker.onmessage = ({ data }) => {
        if (data.ready) return ready();
        const call = this.waiting.get(data.id);
        this.waiting.delete(data.id);
        if (data.error !== undefined) call?.fail(new Error(data.error));
        else call?.done(data.result as never);
      };
    });
    return this.ready;
  }

  async call<T>(message: Message): Promise<T> {
    await this.start();
    const id = this.nextId++;
    return new Promise<T>((done, fail) => {
      this.waiting.set(id, { done: done as (value: never) => void, fail });
      this.worker!.postMessage({ ...message, id });
    });
  }
}

export class WorkerMedia implements ImportMedia {
  // Reading and copying a file takes a moment, and an upload waits for it. A fingerprint and a clip decode the
  // audio, which takes seconds, so they have a worker of their own.
  private readonly files = new ImportWorker();
  private readonly audio = new ImportWorker();

  tags(file: File) {
    return this.files.call<{ tags: TrackTags; hasArt: boolean }>({ type: 'tags', file });
  }

  art(file: File) {
    return this.files.call<ArtBytes | null>({ type: 'art', file });
  }

  canonical(file: File, extension: string) {
    return this.files.call<{ bytes: Uint8Array; sha256: string }>({ type: 'canonical', file, extension });
  }

  // One fingerprint per file: Recognise and the report after the upload ask for the same one, and each costs a
  // decode of the whole track. A failure is not kept, so a later ask tries again.
  private readonly prints = new WeakMap<File, Promise<Fingerprint>>();

  fingerprint(file: File) {
    let print = this.prints.get(file);
    if (!print) {
      print = this.audio.call<Fingerprint>({ type: 'fingerprint', file });
      this.prints.set(file, print);
      print.catch(() => this.prints.delete(file));
    }
    return print;
  }

  clip(file: File, kilobits: number, start: number, seconds: number) {
    return this.audio.call<Uint8Array>({ type: 'clip', file, kilobits, start, seconds });
  }
}
