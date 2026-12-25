// The pieces of a call on screen: one tile per person, and the buttons under
// them. The look is in panel.css.

import { callIcon, type CallIcon } from "./icons.js";

function make<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text = ""): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  element.className = className;
  element.textContent = text;
  return element;
}

/** One person: their picture, or their initial while there is none, and their name. */
export class CallTile {
  readonly element = make("div", "call-tile");
  readonly video = make("video", "call-tile__video");
  private readonly _avatar: HTMLElement;
  private readonly _note = make("div", "call-tile__note");
  private readonly _name = make("span", "call-tile__name");

  constructor(private readonly _label: string) {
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

  set picture(shown: boolean) {
    this.video.hidden = !shown;
    this._avatar.hidden = shown || !this._note.hidden;
  }

  set speaking(on: boolean) {
    this.element.classList.toggle("call-tile--speaking", on);
  }

  set muted(on: boolean) {
    this._name.replaceChildren(...(on ? [callIcon("micOff")] : []), this._label);
  }

  /** Say something in the tile, such as why there is no picture. Nothing clears it. */
  note(...content: (string | Node)[]): void {
    this._note.replaceChildren(...content);
    this._note.hidden = content.length === 0;
    this._avatar.hidden = !this.video.hidden || !this._note.hidden;
  }

  set trouble(on: boolean) {
    this.element.classList.toggle("call-tile--trouble", on);
  }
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
      make("span", "call-bar__key", keys),
    );
    // The side column shows only the icon.
    element.title = `${nextLabel} (${keys})`;
    element.setAttribute("aria-label", nextLabel);
    element.classList.toggle("call-bar__btn--off", state === "off");
    element.classList.toggle("call-bar__btn--on", state === "on");
  };
  set(icon, label);
  return { element, set };
}
