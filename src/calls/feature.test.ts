import { describe, expect, it } from "vitest";
import { hovering, nextStream, spotlight, type Watchable } from "./feature.js";
import { clampPlace } from "./float.js";

const off: Watchable = { id: "off", picture: false, screen: false };
const cam: Watchable = { id: "cam", picture: true, screen: false };
const cam2: Watchable = { id: "cam2", picture: true, screen: false };
const screen: Watchable = { id: "screen", picture: true, screen: true };
const none = { pinned: null, current: null, hidden: new Set<string>() };

describe("hovering", () => {
  it("shows nothing when nobody has a picture", () => {
    expect(hovering([off], none)).toBeNull();
  });

  it("takes what is pinned, then a screen, then what is there already", () => {
    expect(hovering([cam, screen, cam2], { ...none, pinned: "cam2" })).toBe("cam2");
    expect(hovering([cam, screen], { ...none, current: "cam" })).toBe("screen");
    expect(hovering([cam, cam2], { ...none, current: "cam2" })).toBe("cam2");
    expect(hovering([off, cam], none)).toBe("cam");
  });

  it("falls back when the pinned one turns its camera off", () => {
    expect(hovering([off, cam], { ...none, pinned: "off" })).toBe("cam");
  });

  it("doesn't bring back one you closed", () => {
    expect(hovering([cam], { ...none, hidden: new Set(["cam"]) })).toBeNull();
    expect(hovering([cam, cam2], { ...none, hidden: new Set(["cam"]) })).toBe("cam2");
  });
});

it("shows large what is pinned, else a screen, else nobody", () => {
  expect(spotlight([off, cam, screen], "off")).toBe("off");
  expect(spotlight([cam, screen], null)).toBe("screen");
  expect(spotlight([cam, cam2], null)).toBeNull();
  // Pinned someone who left.
  expect(spotlight([cam], "gone")).toBeNull();
});

it("goes through the videos and then lets go", () => {
  const streams = [off, cam, screen];
  expect(nextStream(streams, null)).toBe("cam");
  expect(nextStream(streams, "cam")).toBe("screen");
  expect(nextStream(streams, "screen")).toBeNull();
});

it("keeps the hovering video inside the window", () => {
  const room = { width: 1000, height: 600 };
  expect(clampPlace({ right: -50, bottom: 5000, width: 320 }, 16 / 9, room)).toEqual({ right: 8, bottom: 412, width: 320 });
  expect(clampPlace({ right: 20, bottom: 20, width: 9000 }, 1, room).width).toBe(584);
  // Even when there is hardly room for it.
  expect(clampPlace({ right: 20, bottom: 20, width: 320 }, 1, { width: 150, height: 150 })).toEqual({ right: 8, bottom: 8, width: 134 });
});
