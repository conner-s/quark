// The pieces of a call on screen: one tile per person, and the buttons under
// them. The look is in panel.css.

import { callIcon, type CallIcon } from "./icons.js";

function make<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text = ""): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  element.className = className;
  element.textContent = text;
  return element;
}

/** Draw someone's picture in `element`, or their initial in `color`. */
export function fillAvatar(element: HTMLElement, name: string, url: string | undefined, color: string): void {
  element.style.color = color;
  if (!url) {
    element.textContent = (name.replace(/^[@#]/, "")[0] ?? "?").toUpperCase();
    return;
  }
  if (element.querySelector("img")?.src === url) return;
  const image = make("img", "");
  image.alt = "";
  image.src = url;
  element.replaceChildren(image);
}

/** One person: their picture, or their initial while there is none, and their name. */
export class CallTile {
  readonly element = make("div", "call-tile");
  private readonly _avatar: HTMLElement;
  private readonly _note = make("div", "call-tile__note");
  private readonly _name = make("span", "call-tile__name");

  private _muted = false;

  /** `video` is the element to show, if there already is one playing. */
  constructor(private _label: string, readonly video: HTMLVideoElement = document.createElement("video")) {
    this.video.classList.add("call-tile__video");
    this._avatar = make("span", "call-tile__avatar", _label[0].toUpperCase());
    this._avatar.setAttribute("aria-hidden", "true");
    this.video.autoplay = true;
    this.video.playsInline = true;
    this.video.hidden = true;
    this._note.hidden = true;
    this._name.textContent = _label;
    this.element.append(this.video, this._avatar, this._note, this._name);
    // A phone held upright, or a screen, loses too much when cropped to fill.
    this.video.addEventListener("resize", () => {
      const { videoWidth: width, videoHeight: height } = this.video;
      this.video.classList.toggle("call-tile__video--upright", height > width);
    });
  }

  set label(label: string) {
    if (label === this._label) return;
    this._label = label;
    this.muted = this._muted;
  }

  /** Their Matrix picture, or the initial of `name` in `color` while there is none. */
  setAvatar(name: string, url: string | undefined, color: string): void {
    fillAvatar(this._avatar, name, url, color);
  }

  set picture(shown: boolean) {
    this.video.hidden = !shown;
    this._avatar.hidden = shown || !this._note.hidden;
  }

  set speaking(on: boolean) {
    this.element.classList.toggle("call-tile--speaking", on);
  }

  set muted(on: boolean) {
    this._muted = on;
    this._name.replaceChildren(...(on ? [callIcon("micOff")] : []), this._label);
  }

  /** Say something in the tile, such as why there is no picture. Nothing clears it. */
  note(...content: (string | Node)[]): void {
    this._note.replaceChildren(...content);
    this._note.hidden = content.length === 0;
    this._avatar.hidden = !this.video.hidden || !this._note.hidden;
  }

  /** Whether the picture is a screen, of which no edge may be cut off. */
  set screen(on: boolean) {
    this.video.classList.toggle("call-tile__video--screen", on);
  }

  set trouble(on: boolean) {
    this.element.classList.toggle("call-tile--trouble", on);
  }
}

/** A small button over a video. */
export function overlayButton(icon: CallIcon, label: string, onClick: () => void): HTMLButtonElement {
  const element = make("button", "call-over__btn");
  element.type = "button";
  element.title = label;
  element.setAttribute("aria-label", label);
  element.append(callIcon(icon));
  element.addEventListener("click", (e) => {
    e.stopPropagation();
    onClick();
  });
  return element;
}

export interface CallButton {
  element: HTMLButtonElement;
  set(icon: CallIcon, label: string, state?: "" | "off" | "on"): void;
}

/** A button of the bar under the tiles, showing the keys that do the same. */
export function callButton(icon: CallIcon, label: string, keys: string, onClick: () => void): CallButton {
  const element = make("button", "call-bar__btn");
  element.type = "button";
  element.addEventListener("click", onClick);
  const set: CallButton["set"] = (nextIcon, nextLabel, state = "") => {
    element.replaceChildren(
      callIcon(nextIcon),
      make("span", "call-bar__label", nextLabel),
      ...(keys ? [make("span", "call-bar__key", keys)] : []),
    );
    // The side column shows only the icon.
    element.title = keys ? `${nextLabel} (${keys})` : nextLabel;
    element.setAttribute("aria-label", nextLabel);
    element.classList.toggle("call-bar__btn--off", state === "off");
    element.classList.toggle("call-bar__btn--on", state === "on");
  };
  set(icon, label);
  return { element, set };
}
