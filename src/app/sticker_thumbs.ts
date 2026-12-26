// Sticker thumbnails, downloaded for what is on screen.
//
// The sticker tab used to ask for every sticker's thumbnail as it opened, all
// at once, and kept each as a data: URL for good. With thousands of stickers
// that is thousands of requests racing the few the user is looking at. Here
// the tab says what it shows (`want`), a few download at a time, and anything
// scrolled past before its turn is dropped from the queue.

import { getThumbnail } from "../ipc/index.js";
import type { MediaDownload } from "../ipc/types.js";
import { MediaBlobCache, base64ToBlob } from "./blob_cache.js";

/** Downloads at once: enough to fill a screen quickly, few enough to stay responsive. */
const CONCURRENT = 6;
/** Memory for thumbnails, MB; several hundred of them. */
const BUDGET_MB = 48;
/** The size asked for, px. Every surface asks for the same, so they share one download. */
const SIZE = 96;

export type ThumbnailListener = (url: string, imageUrl: string) => void;

export class ThumbnailQueue {
  private readonly _cache = new MediaBlobCache();
  private _queue: string[] = [];
  private readonly _loading = new Set<string>();
  /** Failed since the last `retry`, so a broken image isn't asked for on every scroll. */
  private readonly _failed = new Set<string>();
  private readonly _listeners = new Set<ThumbnailListener>();

  constructor(
    private readonly _fetch: (url: string) => Promise<MediaDownload>,
    budgetMb = BUDGET_MB,
  ) {
    this._cache.setMaxMb(budgetMb);
  }

  /** A displayable URL, if the image is here (or needs no download). */
  get(url: string): string | undefined {
    return url.startsWith("mxc://") ? this._cache.get(url) : url;
  }

  /** What is on screen now, most wanted first. Replaces the previous list. */
  want(urls: Iterable<string>): void {
    this._queue = [];
    for (const url of new Set(urls)) {
      // `get` also marks what is shown as in use, so it is evicted last.
      if (this.get(url) !== undefined || this._loading.has(url) || this._failed.has(url)) continue;
      this._queue.push(url);
    }
    this._pump();
  }

  /** Hear about each image as it arrives. Returns the unsubscriber. */
  onLoaded(listener: ThumbnailListener): () => void {
    this._listeners.add(listener);
    return () => this._listeners.delete(listener);
  }

  /** Allow images that failed to be asked for again. */
  retry(): void {
    this._failed.clear();
  }

  private _pump(): void {
    while (this._loading.size < CONCURRENT) {
      const url = this._queue.shift();
      if (url === undefined) return;
      this._loading.add(url);
      this._fetch(url)
        .then((dl) => {
          const blob = base64ToBlob(dl.mime_type, dl.data_base64);
          const imageUrl = URL.createObjectURL(blob);
          this._cache.set(url, imageUrl, blob.size);
          for (const listener of this._listeners) listener(url, imageUrl);
        })
        .catch(() => this._failed.add(url))
        .finally(() => {
          this._loading.delete(url);
          this._pump();
        });
    }
  }
}

export const stickerThumbs = new ThumbnailQueue((url) => getThumbnail(url, SIZE, SIZE));
