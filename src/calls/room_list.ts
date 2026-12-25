// Who is in each room's call, under its row in the room list. The list is redrawn
// as a whole by RoomList, which knows nothing of calls, so this watches for that
// and puts its rows back before the next frame.

import { fillAvatar } from "./panel.js";
import { callIcon } from "./icons.js";

export interface RoomPeople {
  roomId: string;
  people: { name: string; avatarUrl?: string; color: string; muted: boolean }[];
}

export class CallPeopleRows {
  private _rooms: RoomPeople[] = [];
  private _drawn = "";
  private readonly _observer: MutationObserver;

  constructor(private readonly _list: HTMLElement) {
    this._observer = new MutationObserver(() => this._draw());
    this._observer.observe(_list, { childList: true });
  }

  show(rooms: RoomPeople[]): void {
    const next = JSON.stringify(rooms);
    if (next === this._drawn) return;
    this._drawn = next;
    this._rooms = rooms;
    this._draw();
  }

  private _draw(): void {
    for (const old of this._list.querySelectorAll(".call-people, .room-list__call")) old.remove();
    for (const { roomId, people } of this._rooms) {
      for (const row of this._list.querySelectorAll(`[data-room-id="${CSS.escape(roomId)}"]`)) {
        const count = document.createElement("span");
        count.className = "room-list__call";
        count.setAttribute("aria-label", `${people.length} in a call`);
        count.append(callIcon("call"), String(people.length));
        row.querySelector(".room-list__item-name")?.after(count);

        const list = document.createElement("div");
        list.className = "call-people";
        for (const person of people) {
          const line = document.createElement("div");
          line.className = "call-people__row";
          const avatar = document.createElement("span");
          avatar.className = "call-people__avatar";
          avatar.setAttribute("aria-hidden", "true");
          fillAvatar(avatar, person.name, person.avatarUrl, person.color);
          const name = document.createElement("span");
          name.className = "call-people__name";
          name.textContent = person.name;
          line.append(avatar, name, ...(person.muted ? [callIcon("micOff")] : []));
          list.append(line);
        }
        // A click there means the room above it.
        list.addEventListener("click", () => (row as HTMLElement).click());
        row.after(list);
      }
    }
    // Our own changes aren't a redraw.
    this._observer.takeRecords();
  }
}
