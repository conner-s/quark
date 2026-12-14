import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("../ipc/media.js", () => ({ downloadMedia: vi.fn() }));
vi.mock("./actions/context.js", () => ({ emojiImages: { cached: vi.fn(), resolve: vi.fn() } }));
vi.mock("../ui/NotificationToast.js", () => ({ showError: vi.fn() }));

import { hasReactionImage, openReactionViewer } from "./reaction_viewer.js";
import { downloadMedia } from "../ipc/media.js";
import { emojiImages } from "./actions/context.js";
import { showError } from "../ui/NotificationToast.js";

const MXC = "mxc://example.org/blob";
const viewer = { show: vi.fn() };

beforeEach(() => {
  vi.clearAllMocks();
});

describe("hasReactionImage", () => {
  it("is true only for custom emoji keys", () => {
    expect(hasReactionImage(MXC)).toBe(true);
    expect(hasReactionImage("👍")).toBe(false);
    expect(hasReactionImage(undefined)).toBe(false);
  });
});

describe("openReactionViewer", () => {
  it("opens the original image, savable by its mxc:// URL", async () => {
    vi.mocked(downloadMedia).mockResolvedValue({ data_base64: "R0lG", mime_type: "image/gif", filename: "blob.gif" });
    await openReactionViewer(viewer, MXC);
    expect(downloadMedia).toHaveBeenCalledWith(MXC);
    expect(viewer.show).toHaveBeenCalledWith("data:image/gif;base64,R0lG", expect.any(String), {
      mxcUrl: MXC, mimeType: "image/gif", filename: "blob.gif",
    });
  });

  it("falls back to the chip's thumbnail when the original can't be fetched", async () => {
    vi.mocked(downloadMedia).mockRejectedValue(new Error("offline"));
    vi.mocked(emojiImages.cached).mockReturnValue("data:image/png;base64,AA==");
    await openReactionViewer(viewer, MXC);
    expect(viewer.show).toHaveBeenCalledWith("data:image/png;base64,AA==", expect.any(String), { mxcUrl: MXC });
    expect(showError).not.toHaveBeenCalled();
  });

  it("says so when there is nothing to show", async () => {
    vi.mocked(downloadMedia).mockRejectedValue(new Error("offline"));
    vi.mocked(emojiImages.cached).mockReturnValue(undefined);
    await openReactionViewer(viewer, MXC);
    expect(viewer.show).not.toHaveBeenCalled();
    expect(showError).toHaveBeenCalled();
  });
});
