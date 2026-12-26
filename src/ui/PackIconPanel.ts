// The picker's Symbols tab, offered when choosing a sticker pack's icon: the
// symbols, and a way back to the pack's own picture.

import { SelectionList } from "./PickerBase.js";
import { PACK_SYMBOLS, packSymbol } from "./pack_symbols.js";
import { routePanelKey, type PickerPanel } from "./picker_panel.js";

export interface PackIconPanelCallbacks {
  onSymbol(name: string): void;
  onReset(): void;
  onClose(): void;
}

/** Matches `.pack-icon-panel__grid` in base.css. */
const COLUMNS = 7;

export class PackIconPanel implements PickerPanel {
  private readonly _el: HTMLElement;
  private readonly _cells: HTMLButtonElement[];
  private readonly _list: SelectionList;
  private readonly _cb: PackIconPanelCallbacks;

  constructor(callbacks: PackIconPanelCallbacks) {
    this._cb = callbacks;
    this._el = document.createElement("div");
    this._el.className = "emoji-picker__section";

    const grid = document.createElement("div");
    grid.className = "pack-icon-panel__grid";
    grid.setAttribute("role", "grid");
    grid.setAttribute("aria-label", "Symbols");
    this._cells = PACK_SYMBOLS.map((name, i) => {
      const cell = document.createElement("button");
      cell.type = "button";
      cell.className = "emoji-picker__cell";
      cell.setAttribute("role", "gridcell");
      cell.tabIndex = -1;
      cell.title = name;
      cell.setAttribute("aria-label", name);
      cell.appendChild(packSymbol(name)!);
      cell.addEventListener("click", () => this._pick(i));
      return cell;
    });
    grid.append(...this._cells);

    const reset = document.createElement("button");
    reset.type = "button";
    reset.className = "pack-icon-panel__reset";
    reset.textContent = "[use the pack's own picture]";
    reset.addEventListener("click", () => this._cb.onReset());
    this._cells.push(reset);
    this._el.append(grid, reset);

    this._list = new SelectionList({
      columns: COLUMNS,
      highlight: { kind: "tabindex" },
      getItems: () => this._cells,
      onSelect: (i) => this._pick(i),
      onAction: (action) => {
        if (action !== "close") return false;
        this._cb.onClose();
        return true;
      },
    });
  }

  getElement(): HTMLElement {
    return this._el;
  }

  reset(): void {
    this._list.resetIndex();
  }

  focusInitial(): boolean {
    this._list.setFocus(0);
    return true;
  }

  focusSearch(): void {
    this.focusInitial(); // no search field; the grid is all there is
  }

  handleKeydown(e: KeyboardEvent): boolean {
    return routePanelKey(e, {
      searchEl: null,
      list: this._list,
      indexOf: (el) => this._cells.indexOf(el as HTMLButtonElement),
      pick: (i) => this._pick(i),
      close: () => this._cb.onClose(),
      focusSearch: () => this.focusSearch(),
      focusGrid: (i) => {
        this._list.setFocus(i);
        return true;
      },
      searchEnter: () => {},
    });
  }

  private _pick(index: number): void {
    const name = PACK_SYMBOLS[index];
    if (name === undefined) this._cb.onReset();
    else this._cb.onSymbol(name);
  }
}
