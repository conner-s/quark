import { beforeEach, describe, expect, it, vi } from "vitest";
import { CallPeopleRows } from "./room_list.js";
import { CallView, type CallHandlers, type PanelData, type TileData } from "./view.js";

const handlers = Object.fromEntries(
  ["join", "mute", "camera", "share", "layout", "leave", "link", "open", "pin", "popOut", "next", "hide"].map((name) => [name, vi.fn()]),
) as unknown as CallHandlers;

const tile = (id: string, over: Partial<TileData> = {}): TileData => ({
  id, name: id, color: "red", muted: false, picture: false, screen: false, video: document.createElement("video"), ...over,
});
const panel = (tiles: TileData[], over: Partial<PanelData> = {}): PanelData => ({
  title: "dev", tiles, state: "", muted: false, camera: false, sharing: false, away: false,
  spotlight: null, pinned: null, hovering: null, more: false, ...over,
});
const names = (): string[] => [...document.querySelectorAll(".call-tile__name")].map((e) => e.textContent ?? "");

let view: CallView;
beforeEach(() => {
  localStorage.clear();
  document.body.className = "";
  document.body.innerHTML = '<div id="root"><div id="area"><div class="room-header"></div></div></div>';
  view = new CallView(document.getElementById("area")!, document.getElementById("root")!, handlers);
});

describe("CallView", () => {
  it("never takes a playing video out of the page when others come and go", () => {
    const [ada, lin] = [tile("ada"), tile("lin")];
    const me = tile("you", { video: undefined });
    view.show(panel([ada, me]));
    const element = ada.video!.closest(".call-tile")!;
    const moved: Node[] = [];
    const observer = new MutationObserver(() => undefined);
    observer.observe(element.parentElement!, { childList: true });
    view.show(panel([ada, lin, me]));
    view.show(panel([ada, me]));
    for (const { removedNodes } of observer.takeRecords()) moved.push(...removedNodes);
    expect(moved).not.toContain(element);
    expect(names()).toEqual(["ada", "you"]);
  });

  it("keeps the panel in the page while another room is open, and shows the strip", () => {
    view.show(panel([tile("ada")], { away: true }));
    expect(document.querySelector<HTMLElement>(".call-panel")!.hidden).toBe(false);
    expect(document.querySelector<HTMLElement>(".call-strip")!.hidden).toBe(false);
    expect(document.body.classList).toContain("quark-call-away");
  });

  it("only makes room beside the chat in the call's own room", () => {
    view.show(panel([tile("ada")]));
    view.toggleLayout();
    expect(document.body.classList).toContain("quark-call-beside");
    view.show(panel([tile("ada")], { away: true }));
    expect(document.body.classList).not.toContain("quark-call-beside");
    view.show(null);
    expect(document.body.className).toBe("");
  });

  it("hovers one video while you read another room, without moving it in the page", () => {
    const [ada, lin] = [tile("ada", { picture: true }), tile("lin", { picture: true })];
    view.show(panel([ada, lin]));
    const parent = lin.video!.parentElement;
    view.show(panel([ada, lin], { away: true, hovering: "lin", more: true }));
    expect(document.body.classList).toContain("quark-call-float");
    expect([...document.querySelectorAll(".call-tile--hovering")]).toEqual([parent]);
    document.querySelector<HTMLButtonElement>('.call-float__tools [aria-label^="Open in"]')!.click();
    expect(handlers.popOut).toHaveBeenLastCalledWith("lin");
    view.show(panel([ada, lin]));
    expect(document.body.classList).not.toContain("quark-call-float");
    expect(document.querySelector<HTMLElement>(".call-panel")!.style.width).toBe("");
  });

  it("shows a pinned video large, and only offers a window for a picture", () => {
    view.show(panel([tile("ada", { picture: true }), tile("lin")], { spotlight: "ada", pinned: "ada" }));
    const [ada, lin] = document.querySelectorAll(".call-tile");
    expect(ada.classList).toContain("call-tile--large");
    expect(ada.querySelector("[aria-pressed=true]")).not.toBeNull();
    expect(lin.classList).not.toContain("call-tile--picture");
  });

  it("offers to join a call you are not in", () => {
    view.showLine({ who: "ada is in a call", since: "since 14:06" });
    document.querySelector<HTMLButtonElement>(".call-btn--quiet")!.click();
    expect(handlers.join).toHaveBeenCalledWith(true);
  });
});

describe("CallPeopleRows", () => {
  it("puts its rows back after the list is redrawn", async () => {
    const list = document.createElement("div");
    const draw = (): void => {
      list.innerHTML = '<div class="room-list__item" data-room-id="!a:x"><span class="room-list__item-name">a</span></div>';
    };
    draw();
    const rows = new CallPeopleRows(list);
    rows.show([{ roomId: "!a:x", people: [{ name: "ada", color: "red", muted: true }] }]);
    draw();
    await Promise.resolve();
    expect(list.querySelectorAll(".call-people__row")).toHaveLength(1);
    expect(list.querySelector(".room-list__call")!.textContent).toBe("1");
    rows.show([]);
    expect(list.querySelector(".call-people")).toBeNull();
  });
});
