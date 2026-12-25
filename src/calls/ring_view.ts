// The card that says someone is calling, over whatever is on screen.
// From the "Quark call interface" design.

import { mountOverlay } from "../ui/overlay.js";
import { fillAvatar } from "./panel.js";

export interface RingCard {
  roomId: string;
  text: string;
  name: string;
  avatarUrl?: string;
  color: string;
  /** The call you would leave by joining this one. */
  leaves: string | null;
}

function button(className: string, label: string, keys: string, onClick: () => void): HTMLButtonElement {
  const element = document.createElement("button");
  element.type = "button";
  element.className = className;
  const key = document.createElement("span");
  key.className = "call-bar__key";
  key.textContent = keys;
  element.append(`[${label}]`, key);
  element.addEventListener("click", onClick);
  return element;
}

export class RingCards {
  private readonly _element = document.createElement("div");
  private _drawn = "[]";

  constructor(private readonly _join: (roomId: string) => void, private readonly _decline: (roomId: string) => void) {
    this._element.className = "call-rings";
    this._element.setAttribute("role", "alert");
    mountOverlay(this._element);
  }

  show(cards: RingCard[]): void {
    // Drawing again while a button is being pressed would lose the click.
    const next = JSON.stringify(cards);
    if (next === this._drawn) return;
    this._drawn = next;
    this._element.replaceChildren(...cards.map((card, i) => this._card(card, i === 0)));
  }

  /** The keys act on the first. */
  private _card({ roomId, text, name, avatarUrl, color, leaves }: RingCard, first: boolean): HTMLElement {
    const avatar = document.createElement("span");
    avatar.className = "call-people__avatar";
    avatar.setAttribute("aria-hidden", "true");
    fillAvatar(avatar, name, avatarUrl, color);
    const words = document.createElement("div");
    words.className = "call-ring__text";
    words.textContent = text;
    if (leaves) {
      const also = document.createElement("div");
      also.className = "call-line__when";
      also.textContent = `Joining leaves ${leaves}`;
      words.append(also);
    }
    const row = (...children: Node[]): HTMLElement => {
      const element = document.createElement("div");
      element.className = "call-ring__row";
      element.append(...children);
      return element;
    };
    const card = document.createElement("div");
    card.className = "call-ring";
    card.append(
      row(avatar, words),
      row(
        button("call-btn", "join", first ? "ga" : "", () => this._join(roomId)),
        button("call-btn call-btn--quiet", "not now", first ? "gn" : "", () => this._decline(roomId)),
      ),
    );
    return card;
  }
}
