import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from "vitest";

const getThumbnail = vi.fn(async () => ({ data_base64: "VEg=", mime_type: "image/png", filename: null }));
vi.mock("../ipc/index.js", async (importActual) => ({
  ...(await importActual<typeof import("../ipc/index.js")>()),
  getThumbnail: (...a: unknown[]) => getThumbnail(...(a as [])),
}));

import { StickerBrowser, type StickerPack } from "./StickerBrowser.js";
import { registerDefaultBindings } from "../app/registry.js";
import { keymapManager } from "../vim/keybindings.js";

/** Packs of `size` stickers with images no earlier test has loaded. */
let run = 0;
const packs = (n: number, size: number): StickerPack[] =>
  Array.from({ length: n }, (_, p) => ({
    id: `pack${p}`,
    name: `Pack ${p}`,
    stickers: Array.from({ length: size }, (_, i) => ({
      id: `pack${p}::s${i}`, name: `sticker ${p}-${i}`, url: `mxc://x/${run}-${p}-${i}`, packName: `Pack ${p}`,
    })),
  }));

let browser: StickerBrowser;
const cb = { onPick: vi.fn(), onPackIcon: vi.fn(), onClose: vi.fn(), focusFallback: vi.fn() };
const el = () => browser.getElement();
const cells = () => el().querySelectorAll<HTMLElement>(".sticker-picker__cell");
const focused = () => document.activeElement?.getAttribute("aria-label");
const active = () => el().querySelector<HTMLElement>(".sticker-picker__pack--active")?.dataset.packId;
const row = (id: string) => el().querySelector<HTMLElement>(`[data-pack-id="${id}"]`)!;
const press = (key: string) =>
  document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
const search = (q: string) => {
  const field = el().querySelector<HTMLInputElement>(".sticker-picker__search")!;
  field.value = q;
  field.dispatchEvent(new Event("input"));
};

beforeAll(() => registerDefaultBindings());
beforeEach(() => {
  run++;
  URL.createObjectURL = vi.fn(() => "blob:x");
  vi.clearAllMocks();
  browser = new StickerBrowser(cb);
  browser.setIconsEditable(true);
  el().addEventListener("keydown", (e) => browser.handleKeydown(e));
  document.body.append(el());
});
afterEach(() => {
  document.body.replaceChildren();
  keymapManager.resetSequence();
});

describe("tens of thousands of stickers", () => {
  it("draws and downloads only what is on screen", async () => {
    browser.setPacks(packs(100, 500));
    browser.reset();
    browser.focusInitial();
    await new Promise((r) => setTimeout(r, 10));
    expect(cells().length).toBeLessThan(60);
    // A screenful, and an icon per pack in the sidebar.
    expect(getThumbnail.mock.calls.length).toBeLessThan(140);
  });

  it("downloads nothing while another tab is showing", () => {
    el().style.display = "none";
    browser.setPacks(packs(2, 50));
    browser.reset();
    expect(getThumbnail).not.toHaveBeenCalled();
  });

  it("walks to the last sticker and picks it", () => {
    browser.setPacks(packs(100, 500));
    browser.focusInitial();
    press("G");
    expect(focused()).toBe("sticker 99-499");
    expect(active()).toBe("pack99");
    press("Enter");
    expect(cb.onPick).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: "pack99::s499" }));
  });

  it("moves by rows across packs, and up off the first to the search field", () => {
    browser.setPacks(packs(2, 5)); // 4 columns: a second row of one
    browser.focusInitial();
    press("j");
    expect(focused()).toBe("sticker 0-4");
    press("j");
    expect(focused()).toBe("sticker 1-0");
    press("k");
    press("k");
    press("k");
    expect(focused()).toBe("Search stickers");
  });
});

describe("the sidebar", () => {
  it("lists the packs by name, and a click goes to one", () => {
    browser.setPacks(packs(40, 300));
    expect([...el().querySelectorAll(".sticker-picker__pack-name")].slice(0, 2).map((n) => n.textContent)).toEqual(["Pack 0", "Pack 1"]);
    row("pack30").querySelector<HTMLElement>(".sticker-picker__pack-open")!.click();
    expect(focused()).toBe("sticker 30-0");
    expect(active()).toBe("pack30");
  });

  it("follows the scroll, and [ and ] step through it", () => {
    browser.setPacks(packs(40, 300));
    browser.focusInitial();
    press("]");
    expect(active()).toBe("pack1");
    press("[");
    press("[");
    expect(active()).toBe("pack39");
    const grid = el().querySelector<HTMLElement>(".sticker-picker__grid")!;
    grid.scrollTop = 0;
    grid.dispatchEvent(new Event("scroll"));
    expect(active()).toBe("pack0");
  });

  it("dims the packs a search leaves out", () => {
    browser.setPacks(packs(3, 5));
    search("2-1");
    expect(cells().length).toBe(1);
    expect(row("pack0").className).toContain("--unmatched");
    expect(row("pack2").className).not.toContain("--unmatched");
    search("pack 1");
    expect(cells().length).toBe(5);
    search("nope");
    expect(el().textContent).toContain("No stickers match");
  });

  it("shows the icon chosen, else the pack's own, else its first sticker", async () => {
    const [a, b, c, d] = packs(4, 2);
    b.iconUrl = "data:image/png;base64,Qg==";
    browser.setPacks([a, b, c, d]);
    browser.setIcons(new Map([
      ["pack2", { kind: "emoji", glyph: "🦆" }],
      ["pack3", { kind: "symbol", name: "not-in-this-build" }],
    ]));
    const icon = (id: string) => row(id).querySelector<HTMLElement>(".sticker-picker__pack-icon")!;
    await new Promise((r) => setTimeout(r, 0));
    expect(icon("pack0").querySelector("img")!.src).toBe("blob:x");
    expect(icon("pack1").querySelector("img")!.src).toBe(b.iconUrl);
    expect(icon("pack2").textContent).toBe("🦆");
    expect(icon("pack3").querySelector("img")!.hidden).toBe(false);
  });

  it("offers to change an icon by pencil, right-click or `i`, where that is allowed", () => {
    browser.setPacks(packs(2, 3));
    row("pack1").querySelector<HTMLElement>(".sticker-picker__pack-edit")!.click();
    row("pack1").dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    browser.jumpToPack("pack1");
    press("i");
    expect(cb.onPackIcon.mock.calls.map(([p]) => p.id)).toEqual(["pack1", "pack1", "pack1"]);
    browser.setIconsEditable(false);
    press("i");
    expect(cb.onPackIcon).toHaveBeenCalledTimes(3);
  });
});

it("keeps its place when a reload brings back the same packs", () => {
  browser.setPacks(packs(10, 300));
  browser.jumpToPack("pack5");
  const cell = document.activeElement;
  browser.setPacks(packs(10, 300));
  expect(document.activeElement).toBe(cell);
});
