import { describe, it, expect, beforeEach, vi } from "vitest";
import type { MediaDownload } from "../ipc/types.js";
import { ThumbnailQueue } from "./sticker_thumbs.js";

const flush = () => new Promise((r) => setTimeout(r, 0));
const urls = (from: number, n: number) => Array.from({ length: n }, (_, i) => `mxc://x/${from + i}`);
const image = (bytes = 3): MediaDownload => ({ data_base64: btoa("x".repeat(bytes)), mime_type: "image/png", filename: null });

let pending: Map<string, { ok(m?: MediaDownload): void; fail(): void }>;
let asked: string[];
const fetchImage = (url: string) =>
  new Promise<MediaDownload>((resolve, reject) => {
    asked.push(url);
    pending.set(url, { ok: (m = image()) => resolve(m), fail: () => reject(new Error("no")) });
  });

beforeEach(() => {
  pending = new Map();
  asked = [];
  let n = 0;
  URL.createObjectURL = vi.fn(() => `blob:${n++}`);
  URL.revokeObjectURL = vi.fn();
});

describe("ThumbnailQueue", () => {
  it("downloads a few at a time, in the order wanted", async () => {
    const q = new ThumbnailQueue(fetchImage);
    q.want(urls(0, 1000));
    expect(asked).toEqual(urls(0, 6));
    pending.get("mxc://x/0")!.ok();
    await flush();
    expect(asked).toEqual(urls(0, 7));
  });

  it("drops what was scrolled past before its turn", async () => {
    const q = new ThumbnailQueue(fetchImage);
    q.want(urls(0, 40));
    q.want(urls(5000, 40));
    for (const url of urls(0, 6)) pending.get(url)!.ok();
    await flush();
    expect(asked).toEqual([...urls(0, 6), ...urls(5000, 6)]);
  });

  it("reports each image once and never asks for it again", async () => {
    const q = new ThumbnailQueue(fetchImage);
    const heard = vi.fn();
    q.onLoaded(heard);
    q.want(["mxc://x/0", "mxc://x/0"]);
    q.want(["mxc://x/0"]);
    pending.get("mxc://x/0")!.ok();
    await flush();
    q.want(["mxc://x/0"]);
    expect(asked).toEqual(["mxc://x/0"]);
    expect(heard).toHaveBeenCalledExactlyOnceWith("mxc://x/0", "blob:0");
    expect(q.get("mxc://x/0")).toBe("blob:0");
  });

  it("leaves a failed image alone until told to retry", async () => {
    const q = new ThumbnailQueue(fetchImage);
    q.want(["mxc://x/0"]);
    pending.get("mxc://x/0")!.fail();
    await flush();
    q.want(["mxc://x/0"]);
    expect(asked).toHaveLength(1);
    q.retry();
    q.want(["mxc://x/0"]);
    expect(asked).toHaveLength(2);
  });

  it("frees the images longest out of sight once over its budget", async () => {
    const q = new ThumbnailQueue(fetchImage, 1);
    for (const url of urls(0, 3)) {
      q.want([url]);
      pending.get(url)!.ok(image(400 * 1024));
      await flush();
    }
    expect(q.get("mxc://x/0")).toBeUndefined();
    expect(q.get("mxc://x/2")).toBeDefined();
    expect(URL.revokeObjectURL).toHaveBeenCalledExactlyOnceWith("blob:0");
  });

  it("needs no download for a plain URL", () => {
    const q = new ThumbnailQueue(fetchImage);
    q.want(["data:image/png;base64,AA=="]);
    expect(asked).toEqual([]);
    expect(q.get("data:image/png;base64,AA==")).toBe("data:image/png;base64,AA==");
  });
});
