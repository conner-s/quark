import { describe, it, expect, vi } from "vitest";
import { callButton, CallTile } from "./panel.js";

const shown = (tile: CallTile, part: string) => !tile.element.querySelector<HTMLElement>(`.call-tile__${part}`)!.hidden;

describe("CallTile", () => {
  it("shows the initial until there is a picture, and a note instead of it", () => {
    const tile = new CallTile("ada");
    expect([shown(tile, "avatar"), shown(tile, "video")]).toEqual([true, false]);
    expect(tile.element.querySelector(".call-tile__avatar")!.textContent).toBe("A");
    tile.note("Reconnecting…");
    expect([shown(tile, "avatar"), shown(tile, "note")]).toEqual([false, true]);
    tile.note();
    expect([shown(tile, "avatar"), shown(tile, "note")]).toEqual([true, false]);
    tile.picture = true;
    expect([shown(tile, "avatar"), shown(tile, "video")]).toEqual([false, true]);
    tile.picture = false;
    expect(shown(tile, "avatar")).toBe(true);
  });

  it("marks a muted person beside their name", () => {
    const tile = new CallTile("ada");
    const name = tile.element.querySelector(".call-tile__name")!;
    tile.muted = true;
    expect(name.querySelector("svg")).not.toBeNull();
    tile.muted = false;
    expect(name.innerHTML).toBe("ada");
  });
});

it("callButton names its action and keys, and changes both ways", () => {
  const onClick = vi.fn();
  const mute = callButton("mic", "mute", "gm", onClick);
  mute.element.click();
  expect(onClick).toHaveBeenCalledOnce();
  expect(mute.element.title).toBe("mute (gm)");
  mute.set("micOff", "unmute", "off");
  expect(mute.element.getAttribute("aria-label")).toBe("unmute");
  expect(mute.element.className).toBe("call-bar__btn call-bar__btn--off");
  mute.set("mic", "mute");
  expect(mute.element.className).toBe("call-bar__btn");
});
