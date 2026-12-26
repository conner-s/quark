import { describe, it, expect, beforeEach, vi } from "vitest";

vi.mock("../ipc/timeline.js", () => ({ getMessageRevisions: vi.fn() }));

import { RevisionHistoryDialog } from "./RevisionHistoryDialog.js";
import { AppState } from "../app/state.js";
import { getMessageRevisions } from "../ipc/timeline.js";
import type { TimelineEvent } from "../ipc/types.js";

const revision = (sender: string, body: string, timestamp: number) =>
  ({ event_id: `$${timestamp}`, sender, body, timestamp, is_edit: true } as TimelineEvent);

describe("RevisionHistoryDialog", () => {
  let dialog: RevisionHistoryDialog;
  const versions = () =>
    Array.from(dialog.getElement().querySelectorAll(".revision-dialog__body")).map((el) => el.textContent);

  beforeEach(() => {
    AppState.set("currentRoomId", "!r:x");
    dialog = new RevisionHistoryDialog();
    document.body.replaceChildren(dialog.getElement());
    vi.mocked(getMessageRevisions).mockReset();
    vi.mocked(getMessageRevisions).mockResolvedValue([
      revision("@alice:x", "Monday", 1000),
      revision("@bob:x", "never", 2000),
      revision("@alice:x", "Tuesday", 3000),
    ]);
  });

  it("lists the original and the author's own edits, and nobody else's", async () => {
    dialog.show("$1", "Friday", "@alice:x");
    await vi.waitFor(() => expect(versions().length).toBeGreaterThan(1));
    expect(versions()).toEqual(["Friday", "Monday", "Tuesday"]);
  });

  it("lists no edits when it isn't known who wrote the message", async () => {
    dialog.show("$1", "Friday", undefined);
    await vi.waitFor(() => expect(getMessageRevisions).toHaveBeenCalled());
    for (let i = 0; i < 10; i++) await Promise.resolve();
    expect(versions()).toEqual(["Friday"]);
  });
});
