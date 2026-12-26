import { describe, expect, it, vi } from "vitest";

vi.mock("./session.js", () => ({}));

import { clock, listNames, peerTile } from "./controller.js";
import type { CallMember } from "./rooms.js";
import type { Peer } from "./session.js";

const ada: CallMember = {
  user_id: "@ada:example.org",
  device_id: "A",
  display_name: "Ada",
  avatar_url: null,
  stream_id: "quark_a",
  joined_ts: 0,
  expires_ts: 1,
  muted: true,
  camera: false,
  own: false,
};

function peer(over: Partial<Peer> = {}, width = 640): Peer {
  const video = document.createElement("video");
  Object.defineProperty(video, "videoWidth", { value: width });
  return {
    streamId: "quark_a", video, state: "live", since: 0, label: "", muted: null, camera: null, screen: false, speaking: false, ...over,
  };
}

describe("peerTile", () => {
  it("takes the name from the room, not from what the stream calls itself", () => {
    expect(peerTile(peer({ label: "Lin" }), ada, 60_000).name).toBe("Ada");
  });

  it("calls a stream nobody in the room claims a guest, once there was time to claim it", () => {
    const guest = peer({ label: "Sam" });
    expect(peerTile(guest, undefined, 1_000).name).toBe("Sam");
    expect(peerTile(guest, undefined, 60_000).name).toBe("Sam (guest)");
  });

  it("believes what someone says themselves over their older entry in the room", () => {
    expect(peerTile(peer(), ada, 0)).toMatchObject({ muted: true, picture: false });
    expect(peerTile(peer({ muted: false, camera: true }), ada, 0)).toMatchObject({ muted: false, picture: true });
  });

  it("shows a guest's picture only when there is one", () => {
    expect(peerTile(peer(), undefined, 0).picture).toBe(true);
    expect(peerTile(peer({}, 0), undefined, 0).picture).toBe(false);
  });

  it("says when someone dropped out", () => {
    expect(peerTile(peer({ state: "lost" }), ada, 0)).toMatchObject({ note: "Reconnecting…", trouble: true });
  });
});

it("counts the call's time", () => {
  expect([clock(0), clock(64_000), clock(3_725_000)]).toEqual(["0:00", "1:04", "1:02:05"]);
});

it("lists a few names and counts the rest", () => {
  expect(listNames(["ada"])).toBe("ada");
  expect(listNames(["ada", "lin", "sam"])).toBe("ada, lin and sam");
  expect(listNames(["ada", "lin", "sam", "kim"])).toBe("ada, lin and 2 others");
});
