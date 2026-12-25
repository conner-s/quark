// A call as the app shows it: the panel with everyone's tiles, the line that says
// a room has a call you are not in, and the strip that keeps the buttons in reach
// while you read another room. Draws what it is given; `controller.ts` decides.
// From the "Quark call interface" design.

import { callIcon } from "./icons.js";
import { callButton, CallTile, type CallButton } from "./panel.js";

export interface TileData {
  /** Their stream, which is also what tells two people apart. */
  id: string;
  name: string;
  /** Whose initial to draw, where that isn't `name`. */
  initial?: string;
  avatarUrl?: string;
  color: string;
  muted: boolean;
  /** Whether to show `video` rather than their avatar. */
  picture: boolean;
  video?: HTMLVideoElement;
  /** What is wrong, or what is being waited for. */
  note?: string;
  trouble?: boolean;
}

export interface PanelData {
  title: string;
  /** Everyone, yourself last. */
  tiles: TileData[];
  state: string;
  muted: boolean;
  camera: boolean;
  sharing: boolean;
  /** The call's room isn't the one on screen. */
  away: boolean;
}

export interface CallHandlers {
  join(muted: boolean): void;
  mute(): void;
  camera(): void;
  share(): void;
  layout(): void;
  leave(): void;
  link(): void;
  /** Go to the call's room. */
  open(): void;
}

const LAYOUT_KEY = "call-beside";

function button(className: string, text: string, onClick: () => void): HTMLButtonElement {
  const element = document.createElement("button");
  element.type = "button";
  element.className = className;
  element.textContent = text;
  element.addEventListener("click", onClick);
  return element;
}

function div(className: string, ...children: (Node | string)[]): HTMLDivElement {
  const element = document.createElement("div");
  element.className = className;
  element.append(...children);
  return element;
}

/** The mute, camera, share and leave buttons: in the panel's bar and in the strip. */
class Controls {
  readonly mute: CallButton;
  readonly camera: CallButton;
  readonly share: CallButton;
  readonly leave: CallButton;

  constructor(on: CallHandlers) {
    this.mute = callButton("mic", "mute", "gm", () => on.mute());
    this.camera = callButton("camera", "camera", "gv", () => on.camera());
    this.share = callButton("screen", "share", "gs", () => on.share());
    this.leave = callButton("leave", "leave", "gq", () => on.leave());
    this.leave.element.classList.add("call-bar__btn--leave");
  }

  show({ muted, camera, sharing }: PanelData): void {
    this.mute.set(muted ? "micOff" : "mic", muted ? "unmute" : "mute", muted ? "off" : "");
    this.camera.set(camera ? "camera" : "cameraOff", camera ? "stop camera" : "camera", camera ? "on" : "");
    this.share.set("screen", sharing ? "stop sharing" : "share", sharing ? "on" : "");
  }
}

export class CallView {
  /** Your own tile, for the preview of what you send. */
  own: CallTile | null = null;

  private readonly _panel = div("call-panel call-panel--room");
  private readonly _stage = div("call-panel__stage");
  private readonly _state = div("call-bar__state");
  private readonly _clock = document.createElement("b");
  private readonly _text = document.createElement("span");
  private readonly _line = div("call-line");
  private readonly _strip = div("call-strip");
  private readonly _stripRoom = document.createElement("span");
  private readonly _stripClock = document.createElement("span");
  private readonly _controls: Controls[];
  private readonly _tiles = new Map<string, CallTile>();
  private _beside = localStorage.getItem(LAYOUT_KEY) === "true";

  constructor(contentArea: HTMLElement, layoutRoot: HTMLElement, private readonly _on: CallHandlers) {
    const bar = new Controls(_on);
    const strip = new Controls(_on);
    this._controls = [bar, strip];

    const link = callButton("link", "guest link", "", () => _on.link());
    const layout = callButton("layout", "layout", "gl", () => _on.layout());
    this._state.append(this._clock, this._text);
    this._panel.setAttribute("role", "region");
    this._panel.setAttribute("aria-label", "Call");
    this._panel.append(
      this._stage,
      div(
        "call-bar",
        this._state,
        ...[bar.mute, bar.camera, bar.share, link, layout, bar.leave].map((b) => b.element),
      ),
      this._resizeHandle(),
    );

    const where = button("call-strip__where", "", () => _on.open());
    where.append(callIcon("call"), this._stripRoom, this._stripClock);
    where.title = "Back to the call";
    this._strip.append(
      where,
      div("call-strip__controls", ...[strip.mute, strip.camera, strip.share, strip.leave].map((b) => b.element)),
    );

    contentArea.querySelector(".room-header")?.after(this._line, this._panel);
    layoutRoot.append(this._strip);
    this._line.hidden = this._panel.hidden = this._strip.hidden = true;
    this._applyLayout();
  }

  /** The call you are in, or null. */
  show(data: PanelData | null): void {
    document.body.classList.toggle("quark-in-call", !!data);
    this._panel.hidden = !data;
    this._strip.hidden = !data?.away;
    document.body.classList.toggle("quark-call-away", !!data?.away);
    document.body.classList.toggle("quark-call-beside", !!data && !data.away && this._beside);
    if (!data) {
      this._tiles.clear();
      this._stage.replaceChildren();
      this.own = null;
      return;
    }
    for (const controls of this._controls) controls.show(data);
    this._text.textContent = data.state;
    this._stripRoom.textContent = data.title;
    this._showTiles(data.tiles);
  }

  setClock(clock: string): void {
    this._clock.textContent = this._stripClock.textContent = clock;
  }

  setSpeaking(isSpeaking: (id: string) => boolean): void {
    for (const [id, tile] of this._tiles) tile.speaking = isSpeaking(id);
  }

  /** Say that the open room has a call you are not in, or hide the line. */
  showLine(text: { who: string; since: string } | null): void {
    this._line.hidden = !text;
    if (!text) return;
    const who = document.createElement("span");
    who.textContent = text.who;
    const since = document.createElement("span");
    since.className = "call-line__when";
    since.textContent = text.since;
    // Rebuilding a button that is being pressed would lose the click.
    const actions =
      this._line.querySelector(".call-line__actions") ??
      div(
        "call-line__actions",
        button("call-btn", "[join]", () => this._on.join(false)),
        button("call-btn call-btn--quiet", "[join muted]", () => this._on.join(true)),
      );
    for (const child of [...this._line.children]) if (child !== actions) child.remove();
    this._line.prepend(callIcon("call"), who, since);
    if (!actions.isConnected) this._line.append(actions);
  }

  toggleLayout(): void {
    this._beside = !this._beside;
    localStorage.setItem(LAYOUT_KEY, String(this._beside));
    this._applyLayout();
  }

  private _applyLayout(): void {
    this._panel.classList.toggle("call-panel--side", this._beside);
    const inRoom = document.body.classList.contains("quark-in-call") && !document.body.classList.contains("quark-call-away");
    document.body.classList.toggle("quark-call-beside", this._beside && inRoom);
  }

  private _showTiles(tiles: TileData[]): void {
    const ids = new Set(tiles.map((t) => t.id));
    for (const [id, tile] of this._tiles) {
      if (ids.has(id)) continue;
      tile.element.remove();
      this._tiles.delete(id);
    }
    for (const data of tiles) {
      let tile = this._tiles.get(data.id);
      if (!tile) {
        tile = new CallTile(data.name, data.video);
        this._tiles.set(data.id, tile);
        if (!data.video) this.own = tile;
      }
      tile.label = data.name;
      tile.setAvatar(data.initial ?? data.name, data.avatarUrl, data.color);
      tile.note(...(data.note ? [data.note] : []));
      tile.trouble = !!data.trouble;
      tile.muted = data.muted;
      tile.picture = data.picture;
    }
    // Only when it differs: moving a playing video in the page pauses it.
    const order = tiles.map((t) => this._tiles.get(t.id)!.element);
    if (order.some((element, i) => this._stage.children[i] !== element)) {
      for (const [i, element] of order.entries()) {
        if (this._stage.children[i] !== element) this._stage.insertBefore(element, this._stage.children[i] ?? null);
      }
    }
  }

  /** Drag the edge towards the chat: the panel's height above it, its width beside it. */
  private _resizeHandle(): HTMLElement {
    const handle = div("call-panel__resize");
    handle.addEventListener("pointerdown", (start) => {
      start.preventDefault();
      handle.setPointerCapture(start.pointerId);
      const { width, height } = this._panel.getBoundingClientRect();
      const move = (e: PointerEvent): void => {
        const [name, size, least, most] = this._beside
          ? ["--call-width", width + start.clientX - e.clientX, 200, 700]
          : ["--call-height", height + e.clientY - start.clientY, 160, window.innerHeight * 0.75];
        document.documentElement.style.setProperty(name as string, `${Math.min(most as number, Math.max(least as number, size as number))}px`);
      };
      handle.addEventListener("pointermove", move);
      handle.addEventListener("lostpointercapture", () => handle.removeEventListener("pointermove", move), { once: true });
    });
    return handle;
  }
}
