// The emoji picker's Stickers tab (compose box only): a search field over a
// sidebar of the packs and a grid of their stickers. The grid holds only what
// is near the screen (virtual_grid.ts) and only that is downloaded
// (app/sticker_thumbs.ts), so it opens and scrolls the same with fifty
// stickers or fifty thousand. Its keys route through picker_panel, as the
// emoji tab's do.

import { stickerThumbs } from "../app/sticker_thumbs.js";
import type { PackIcon, PackIcons } from "../app/pack_icons.js";
import { SelectionList } from "./PickerBase.js";
import { sectionedGridMove } from "./grid_nav.js";
import { pencilIcon } from "./icons.js";
import { packSymbol } from "./pack_symbols.js";
import { routePanelKey, type PanelKeys, type PickerPanel } from "./picker_panel.js";
import { samePacks, StickerSearch, type StickerEntry, type StickerPack } from "./sticker_catalog.js";
import { VirtualGrid } from "./virtual_grid.js";

export type { StickerEntry, StickerPack } from "./sticker_catalog.js";

export interface StickerBrowserCallbacks {
  onPick(sticker: StickerEntry): void;
  /** Change the icon of a pack in the sidebar. */
  onPackIcon(pack: StickerPack): void;
  onClose(): void;
  /**
   * Somewhere to put focus when the grid had it and is left with no cell to
   * give it — the picker itself, so its keys keep working.
   */
  focusFallback(): void;
}

/** Matches `.sticker-picker__cell` and `__pack-header` in base.css. */
const METRICS = { cell: 76, gap: 4, header: 26, padding: 6 };

export class StickerBrowser implements PickerPanel {
  private readonly _el: HTMLElement;
  private readonly _searchEl: HTMLInputElement;
  private readonly _railEl: HTMLElement;
  private readonly _emptyEl: HTMLElement;
  private readonly _grid: VirtualGrid;
  private readonly _list: SelectionList;
  private readonly _keys: PanelKeys;
  private readonly _cb: StickerBrowserCallbacks;

  private _packs: readonly StickerPack[] = [];
  private _search = new StickerSearch([]);
  /** What the grid lists: the packs, or what a query left of them. */
  private _shown: readonly StickerPack[] = [];
  /** The listed stickers, index-aligned with the grid's cells. */
  private _entries: StickerEntry[] = [];
  private _icons: PackIcons = new Map();
  private _rows = new Map<string, HTMLElement>();
  /** Image sources the sidebar draws, so an arriving one finds its rows. */
  private _railImages = new Map<string, HTMLImageElement[]>();
  /** Said in place of the grid when there is nothing to list. */
  private _status = "Loading stickers…";
  private _iconsEditable = false;
  private _visible: [number, number] = [0, -1];

  constructor(callbacks: StickerBrowserCallbacks) {
    this._cb = callbacks;

    this._el = document.createElement("div");
    this._el.className = "emoji-picker__section";

    this._searchEl = document.createElement("input");
    this._searchEl.type = "text";
    this._searchEl.className = "sticker-picker__search";
    this._searchEl.placeholder = "Search stickers…";
    this._searchEl.setAttribute("aria-label", "Search stickers");
    this._searchEl.setAttribute("autocomplete", "off");
    this._searchEl.setAttribute("spellcheck", "false");
    this._searchEl.addEventListener("input", () => this._applyFilter());
    this._el.appendChild(this._searchEl);

    const body = document.createElement("div");
    body.className = "sticker-picker__body";
    this._el.appendChild(body);

    this._railEl = document.createElement("nav");
    this._railEl.className = "sticker-picker__packs";
    this._railEl.setAttribute("aria-label", "Sticker packs");
    this._railEl.addEventListener("click", (e) => {
      const target = e.target as Element;
      const pack = this._packOf(target);
      if (!pack) return;
      if (target.closest(".sticker-picker__pack-edit")) this._editIcon(pack);
      else this.jumpToPack(pack.id);
    });
    this._railEl.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      const pack = this._packOf(e.target as Element);
      if (pack) this._editIcon(pack);
    });
    body.appendChild(this._railEl);

    this._grid = new VirtualGrid({
      className: "sticker-picker__grid",
      headerClassName: "sticker-picker__pack-header",
      label: "Sticker grid",
      metrics: METRICS,
      renderCell: (i) => this._cell(i),
      onVisible: (first, last) => {
        this._visible = [first, last];
        this._wantImages();
      },
      onSection: (id) => this._markPack(id),
    });
    this._grid.el.addEventListener("click", (e) => {
      const cell = (e.target as Element).closest(".sticker-picker__cell");
      if (cell) this._pick(this._grid.indexOf(cell));
    });
    body.appendChild(this._grid.el);

    this._emptyEl = document.createElement("div");
    this._emptyEl.className = "emoji-picker__empty";
    body.appendChild(this._emptyEl);

    this._list = new SelectionList({
      columns: 1,
      highlight: { kind: "tabindex" },
      virtual: { count: () => this._entries.length, reveal: (i) => this._grid.reveal(i) },
      onSelect: (i) => this._pick(i),
      move: (from, action) => sectionedGridMove(this._shown.map((p) => p.stickers.length), this._grid.columns, from, action),
      onEdge: (action) => {
        if (action === "nav-up") this.focusSearch();
      },
      onAction: (action) => this._onAction(action),
    });

    this._keys = {
      searchEl: this._searchEl,
      list: this._list,
      indexOf: (el) => this._grid.indexOf(el),
      pick: (i) => this._pick(i),
      close: () => this._cb.onClose(),
      focusSearch: () => this.focusSearch(),
      focusGrid: (i) => this.focusGrid(i),
      // Enter in the field sends the first sticker that matches.
      searchEnter: () => this._pick(0),
    };

    stickerThumbs.onLoaded((url, imageUrl) => this._showImage(url, imageUrl));
    this._renderEmpty();
  }

  getElement(): HTMLElement {
    return this._el;
  }

  // ── Data ──────────────────────────────────────────────────────────────────

  /**
   * Replace the packs. The tab shows whatever it last had while the room's
   * packs load, so the user may already be in the grid when these arrive: a
   * focused sticker keeps focus if it is still listed, and focus otherwise
   * moves to the first one rather than falling out of the picker with the
   * cell it was on. A load that brings back the same packs changes nothing.
   */
  setPacks(packs: readonly StickerPack[]): void {
    this._setStatus("No stickers here yet. Add a pack under Emoji in the room's, the space's or your own settings.");
    if (samePacks(packs, this._packs)) return;
    const focusedIndex = this._grid.indexOf(document.activeElement);
    const focusedId = this._entries[focusedIndex]?.id;
    this._packs = packs;
    this._search = new StickerSearch(packs);
    this._renderRail();
    this._applyFilter();
    if (focusedIndex < 0) return;
    const index = Math.max(0, this._entries.findIndex((s) => s.id === focusedId));
    if (!this.focusGrid(index)) this._cb.focusFallback();
  }

  /** Say why there is nothing to list, where there isn't. */
  setStatus(text: string): void {
    this._setStatus(text);
  }

  setIcons(icons: PackIcons): void {
    this._icons = icons;
    this._renderRail();
  }

  /** Whether the sidebar offers to change a pack's icon. */
  setIconsEditable(editable: boolean): void {
    this._iconsEditable = editable;
    this._railEl.classList.toggle("sticker-picker__packs--editable", editable);
  }

  // ── PickerPanel ───────────────────────────────────────────────────────────

  reset(): void {
    stickerThumbs.retry();
    if (this._searchEl.value) {
      this._searchEl.value = "";
      this._applyFilter();
    }
    this._list.resetIndex();
    this._grid.scrollToTop();
    this._wantImages();
  }

  /** The sticker tab opens on its grid. */
  focusInitial(): boolean {
    this._grid.measure();
    this._wantImages();
    return this.focusGrid(0);
  }

  focusSearch(): void {
    this._searchEl.focus();
  }

  focusGrid(index = 0): boolean {
    if (this._entries.length === 0) return false;
    this._list.setFocus(index);
    return true;
  }

  handleKeydown(e: KeyboardEvent): boolean {
    return routePanelKey(e, this._keys);
  }

  /** Show a pack: clears any search, and focuses its first sticker at the top. */
  jumpToPack(id: string): void {
    if (this._searchEl.value) {
      this._searchEl.value = "";
      this._applyFilter();
    }
    let start = 0;
    for (const pack of this._shown) {
      if (pack.id === id) {
        this._grid.scrollToSection(id);
        this._list.setFocus(start);
        this._markPack(id);
        return;
      }
      start += pack.stickers.length;
    }
  }

  // ── Keys ──────────────────────────────────────────────────────────────────

  private _onAction(action: string): boolean {
    switch (action) {
      case "close":
        this._cb.onClose();
        return true;
      case "picker-search":
        this.focusSearch();
        return true;
      case "picker-prev-section":
        this._cyclePack(-1);
        return true;
      case "picker-next-section":
        this._cyclePack(1);
        return true;
      case "picker-section-icon": {
        const pack = this._shown[this._packIndexAt(this._list.focusIndex)];
        if (pack) this._editIcon(pack);
        return true;
      }
      default:
        return false;
    }
  }

  private _cyclePack(dir: -1 | 1): void {
    const n = this._shown.length;
    if (n === 0) return;
    this.jumpToPack(this._shown[(this._packIndexAt(this._list.focusIndex) + dir + n) % n].id);
  }

  private _packIndexAt(index: number): number {
    let start = 0;
    for (let i = 0; i < this._shown.length; i++) {
      start += this._shown[i].stickers.length;
      if (index < start) return i;
    }
    return 0;
  }

  private _pick(index: number): void {
    const sticker = this._entries[index];
    if (sticker) this._cb.onPick(sticker);
  }

  private _editIcon(pack: StickerPack): void {
    if (this._iconsEditable) this._cb.onPackIcon(pack);
  }

  // ── Grid ──────────────────────────────────────────────────────────────────

  private _applyFilter(): void {
    this._shown = this._searchEl.value.trim() ? this._search.find(this._searchEl.value) : this._packs;
    this._entries = this._shown.flatMap((p) => p.stickers);
    this._list.resetIndex();
    this._grid.setSections(this._shown.map((p) => ({ id: p.id, title: p.name, count: p.stickers.length })));
    for (const pack of this._packs) this._rows.get(pack.id)?.classList.add("sticker-picker__pack--unmatched");
    for (const pack of this._shown) this._rows.get(pack.id)?.classList.remove("sticker-picker__pack--unmatched");
    this._renderEmpty();
  }

  private _setStatus(text: string): void {
    this._status = text;
    this._renderEmpty();
  }

  private _renderEmpty(): void {
    const empty = this._entries.length === 0;
    this._emptyEl.textContent = !empty ? "" : this._packs.length > 0 ? "No stickers match" : this._status;
    this._emptyEl.style.display = empty ? "" : "none";
    this._grid.el.style.display = empty ? "none" : "";
    this._railEl.style.display = this._packs.length > 0 ? "" : "none";
  }

  private _cell(index: number): HTMLElement {
    const sticker = this._entries[index];
    const cell = document.createElement("button");
    cell.className = "sticker-picker__cell";
    cell.type = "button";
    cell.setAttribute("role", "gridcell");
    cell.setAttribute("tabindex", "-1");
    cell.setAttribute("aria-label", sticker.name);
    cell.title = sticker.name;
    const img = document.createElement("img");
    img.alt = "";
    img.className = "sticker-picker__img";
    img.decoding = "async";
    cell.appendChild(img);
    this._setImage(img, stickerThumbs.get(sticker.url));
    return cell;
  }

  /** Give `img` its picture, or leave it out until there is one. */
  private _setImage(img: HTMLImageElement, src: string | undefined): void {
    img.hidden = src === undefined;
    if (src !== undefined) img.src = src;
    img.parentElement?.classList.toggle("sticker-picker__pending", src === undefined);
  }

  /** Ask for what is on screen: the stickers, then the sidebar's icons. */
  private _wantImages(): void {
    if (this._el.style.display === "none") return; // another tab is showing
    const [first, last] = this._visible;
    const urls = this._entries.slice(first, last + 1).map((s) => s.url);
    stickerThumbs.want([...urls, ...this._railImages.keys()]);
  }

  private _showImage(url: string, imageUrl: string): void {
    for (const [index, cell] of this._grid.rendered()) {
      if (this._entries[index]?.url === url) this._setImage(cell.querySelector("img")!, imageUrl);
    }
    for (const img of this._railImages.get(url) ?? []) this._setImage(img, imageUrl);
  }

  // ── Sidebar ───────────────────────────────────────────────────────────────

  private _packOf(el: Element): StickerPack | undefined {
    const id = el.closest<HTMLElement>(".sticker-picker__pack")?.dataset.packId;
    return this._packs.find((p) => p.id === id);
  }

  private _renderRail(): void {
    this._rows = new Map();
    this._railImages = new Map();
    const active = this._railEl.querySelector<HTMLElement>(".sticker-picker__pack--active")?.dataset.packId;
    const frag = document.createDocumentFragment();
    for (const pack of this._packs) {
      const row = document.createElement("div");
      row.className = "sticker-picker__pack";
      row.dataset.packId = pack.id;

      const open = document.createElement("button");
      open.type = "button";
      open.className = "sticker-picker__pack-open";
      open.tabIndex = -1;
      open.title = pack.name;
      open.setAttribute("aria-label", pack.name);
      const name = document.createElement("span");
      name.className = "sticker-picker__pack-name";
      name.textContent = pack.name;
      open.append(this._packIcon(pack), name);

      const edit = document.createElement("button");
      edit.type = "button";
      edit.className = "sticker-picker__pack-edit";
      edit.tabIndex = -1;
      edit.title = "Change icon";
      edit.setAttribute("aria-label", `Change the icon of ${pack.name}`);
      edit.appendChild(pencilIcon());

      row.append(open, edit);
      this._rows.set(pack.id, row);
      frag.appendChild(row);
    }
    this._railEl.replaceChildren(frag);
    if (active) this._markPack(active);
    this._wantImages();
  }

  /** The icon the user chose, else the pack's own, else its first sticker. */
  private _packIcon(pack: StickerPack): HTMLElement {
    const el = document.createElement("span");
    el.className = "sticker-picker__pack-icon";
    el.setAttribute("aria-hidden", "true");
    const own: PackIcon = { kind: "image", url: pack.iconUrl ?? pack.stickers[0].url };
    const icon = this._icons.get(pack.id) ?? own;
    if (icon.kind === "emoji") {
      el.textContent = icon.glyph;
      return el;
    }
    const symbol = icon.kind === "symbol" ? packSymbol(icon.name) : null;
    if (symbol) {
      el.appendChild(symbol);
      return el;
    }
    // A symbol from a newer build falls back to the pack's own picture.
    const url = icon.kind === "image" ? icon.url : own.url;
    const img = document.createElement("img");
    img.alt = "";
    el.appendChild(img);
    this._setImage(img, stickerThumbs.get(url));
    const images = this._railImages.get(url);
    if (images) images.push(img);
    else this._railImages.set(url, [img]);
    return el;
  }

  private _markPack(id: string | null): void {
    for (const [packId, row] of this._rows) {
      const active = packId === id;
      if (row.classList.contains("sticker-picker__pack--active") === active) continue;
      row.classList.toggle("sticker-picker__pack--active", active);
      if (active) this._keepInRail(row);
    }
  }

  /** Scroll the sidebar, and only it, to show `row`. */
  private _keepInRail(row: HTMLElement): void {
    const rail = this._railEl;
    const top = row.offsetTop;
    if (top < rail.scrollTop) rail.scrollTop = top;
    else if (top + row.offsetHeight > rail.scrollTop + rail.clientHeight) {
      rail.scrollTop = top + row.offsetHeight - rail.clientHeight;
    }
  }
}
