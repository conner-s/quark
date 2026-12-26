import { describe, it, expect } from "vitest";
import { parsePackIcons } from "./pack_icons.js";

describe("parsePackIcons", () => {
  it("reads each kind, and skips what it doesn't know or can't draw", () => {
    const icons = parsePackIcons({
      icons: {
        a: { kind: "emoji", glyph: "🦆" },
        b: { kind: "image", url: "mxc://x/b" },
        c: { kind: "symbol", name: "star" },
        remote: { kind: "image", url: "https://elsewhere.example/pixel.png" },
        newer: { kind: "hologram" },
        broken: "🦆",
        empty: { kind: "emoji", glyph: "" },
      },
    });
    expect([...icons.keys()]).toEqual(["a", "b", "c"]);
    expect(icons.get("a")).toEqual({ kind: "emoji", glyph: "🦆" });
  });

  it("reads nothing from a missing or malformed event", () => {
    for (const content of [null, undefined, {}, { icons: null }, { icons: "x" }, "x"]) {
      expect(parsePackIcons(content).size).toBe(0);
    }
  });
});
