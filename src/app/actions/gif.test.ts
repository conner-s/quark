import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import type { MediaDownload } from "../../ipc/types.js";

// Sending a sticker, through the real timeline with IPC stubbed. The sent row
// is final (its sync echo is suppressed), so what it draws here is what the
// sender sees until the room is reopened.

const sendSticker = vi.fn<(...a: unknown[]) => Promise<string>>();
const downloadMedia = vi.fn<(mxc: string) => Promise<MediaDownload>>();
const getStickerPacks = vi.fn();
vi.mock("../../ipc/index.js", async (importActual) => ({
  ...(await importActual<typeof import("../../ipc/index.js")>()),
  sendSticker: (...a: unknown[]) => sendSticker(...a),
  downloadMedia: (mxc: string) => downloadMedia(mxc),
  getStickerPacks: () => getStickerPacks(),
  getThumbnail: vi.fn(async () => ({ data_base64: "VEhVTUI=", mime_type: "image/png", filename: null })),
}));
vi.mock("../../ui/NotificationToast.js", () => ({ showError: vi.fn(), showSuccess: vi.fn(), showToast: vi.fn() }));

import { loadStickersIntoPicker, sendPickedSticker } from "./gif.js";
import { setComponents, loadMessageMedia, _emojiImageCache, _messageMediaCache } from "./context.js";
import { AppState } from "../state.js";
import { Timeline } from "../../ui/Timeline.js";
import type { StickerEntry } from "../../ui/EmojiPicker.js";
import type { AppComponents } from "../../ui/App.js";

const THUMB = "data:image/png;base64,VEhVTUI=";
const INFO = { w: 320, h: 200, mimetype: "image/png", size: 471047 };
const FULL: MediaDownload = { data_base64: "RlVMTA==", mime_type: "image/png", filename: null };

let timeline: Timeline;
let setStickers: ReturnType<typeof vi.fn>;
let n = 0;
const flush = () => new Promise((r) => setTimeout(r, 0));
const image = (id: string) =>
  timeline.getMessageElementById(id)?.querySelector<HTMLImageElement>(".message__sticker") ?? null;
/** A sticker no earlier test has put in a cache. */
const sticker = (info?: StickerEntry["info"]): StickerEntry => {
  n += 1;
  return { id: `pack::wave${n}`, name: "wave", url: `mxc://x/wave${n}`, packName: "Pack", info };
};

beforeEach(() => {
  let blobs = 0;
  URL.createObjectURL = vi.fn(() => `blob:full-${n}-${blobs++}`);
  URL.revokeObjectURL = vi.fn();
  sendSticker.mockReset().mockImplementation(async () => `$sent${n}`);
  downloadMedia.mockReset().mockResolvedValue(FULL);
  _emojiImageCache.clear();
  AppState.patch({ currentRoomId: "!r:x", ownUserId: "@me:x" });
  timeline = new Timeline();
  document.body.append(timeline.getElement());
  setStickers = vi.fn();
  setComponents({
    timeline,
    emojiPicker: { setStickers, updateStickerThumbnail: vi.fn() },
  } as unknown as AppComponents);
});

afterEach(() => document.body.replaceChildren());

describe("sendPickedSticker", () => {
  it("sends the image's info from its pack, or null when the pack has none", async () => {
    await sendPickedSticker(sticker(INFO));
    await sendPickedSticker(sticker());
    expect(sendSticker.mock.calls.map((c) => c[6])).toEqual([INFO, null]);
  });

  it("draws the full image, not the picker's thumbnail", async () => {
    const s = sticker(INFO);
    _emojiImageCache.set(s.url, THUMB);
    await sendPickedSticker(s);
    await flush();
    expect(downloadMedia).toHaveBeenCalledWith(s.url);
    expect(image(`$sent${n}`)!.src).toMatch(/^blob:full/);
    expect(image(`$sent${n}`)!.width).toBe(320);
  });

  it("still lands on the row when the send is confirmed first", async () => {
    let finish!: (m: MediaDownload) => void;
    downloadMedia.mockReturnValue(new Promise((r) => { finish = r; }));
    const s = sticker(INFO);
    _emojiImageCache.set(s.url, THUMB);
    await sendPickedSticker(s);
    expect(image(`$sent${n}`)!.src).toBe(THUMB); // stands in at the real size
    finish(FULL);
    await flush();
    expect(image(`$sent${n}`)!.src).toMatch(/^blob:full/);
  });

  it("doesn't stand the thumbnail in when the real size is unknown", async () => {
    downloadMedia.mockReturnValue(new Promise(() => {}));
    const s = sticker();
    _emojiImageCache.set(s.url, THUMB);
    await sendPickedSticker(s);
    expect(image(`$sent${n}`)!.src).not.toBe(THUMB);
  });
});

describe("loadMessageMedia", () => {
  // A second download would revoke the URL the first message is drawing.
  it("downloads an image once for messages that ask at the same time", async () => {
    const [a, b] = await Promise.all([loadMessageMedia("mxc://x/same"), loadMessageMedia("mxc://x/same")]);
    expect(a).toBe(b);
    expect(downloadMedia).toHaveBeenCalledTimes(1);
    expect(URL.revokeObjectURL).not.toHaveBeenCalled();
    expect(_messageMediaCache.get("mxc://x/same")).toBe(a);
  });

  it("tries again after a failed download", async () => {
    downloadMedia.mockRejectedValueOnce(new Error("offline"));
    await expect(loadMessageMedia("mxc://x/retry")).rejects.toThrow("offline");
    await expect(loadMessageMedia("mxc://x/retry")).resolves.toMatch(/^blob:/);
  });
});

describe("loadStickersIntoPicker", () => {
  it("keeps each image's info", async () => {
    const entry = { body: null, usage: ["sticker"] };
    getStickerPacks.mockResolvedValue([{
      pack_id: "p", display_name: "P", avatar_url: null, source: "room", room_id: "!r:x",
      emojis: [
        { ...entry, shortcode: "a", url: "mxc://x/a", info: INFO },
        { ...entry, shortcode: "b", url: "mxc://x/b", info: null },
      ],
    }]);
    await loadStickersIntoPicker();
    expect(setStickers.mock.calls[0][0].map((s: StickerEntry) => s.info)).toEqual([INFO, undefined]);
  });
});
