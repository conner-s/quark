// A grid of fixed-size cells in titled sections that keeps only the rows near
// the viewport in the document.
//
// The sticker tab made a button and an image for every sticker the room could
// use, which is thousands once a few packs are favorited. Here the scroller
// holds one tall empty box, and the headers and cells in view are placed in it
// by arithmetic, so the cost of opening and scrolling follows the size of the
// panel and not of the packs.
//
// `GridLayout` is that arithmetic, pure so it is tested without a layout
// engine. `VirtualGrid` is the DOM around it.

export interface GridSection {
  id: string;
  title: string;
  /** Cells in the section; one with none is not laid out. */
  count: number;
}

export interface GridMetrics {
  /** Cell width and height, px. */
  cell: number;
  gap: number;
  /** Header height, px. */
  header: number;
  padding: number;
}

interface Block {
  section: GridSection;
  /** Index of the section's first cell. */
  start: number;
  /** Top of its header, and of its first row of cells. */
  top: number;
  cellsTop: number;
  bottom: number;
}

/** What a stretch of the grid shows: cells `first`…`last`, and these headers. */
export interface GridRange {
  first: number;
  last: number;
  blocks: number[];
}

const NOTHING: GridRange = { first: 0, last: -1, blocks: [] };

export class GridLayout {
  readonly columns: number;
  readonly height: number;
  readonly total: number;
  readonly blocks: readonly Block[];
  private readonly _left: number;

  constructor(sections: readonly GridSection[], width: number, private readonly _m: GridMetrics) {
    const { cell, gap, header, padding } = _m;
    const room = width - 2 * padding;
    this.columns = Math.max(1, Math.floor((room + gap) / (cell + gap)));
    const used = this.columns * (cell + gap) - gap;
    this._left = padding + Math.max(0, Math.floor((room - used) / 2));

    const blocks: Block[] = [];
    let y = padding;
    let start = 0;
    for (const section of sections) {
      if (section.count === 0) continue;
      const cellsTop = y + header;
      const bottom = cellsTop + Math.ceil(section.count / this.columns) * (cell + gap);
      blocks.push({ section, start, top: y, cellsTop, bottom });
      start += section.count;
      y = bottom;
    }
    this.blocks = blocks;
    this.total = start;
    this.height = y + padding;
  }

  position(index: number): { left: number; top: number } {
    const block = this.blocks[this.blockOf(index)];
    const local = index - block.start;
    const step = this._m.cell + this._m.gap;
    return {
      left: this._left + (local % this.columns) * step,
      top: block.cellsTop + Math.floor(local / this.columns) * step,
    };
  }

  /** The block holding cell `index`. */
  blockOf(index: number): number {
    return this._lastBlock((b) => b.start <= index);
  }

  /** The block at height `y`: the last one whose header starts at or above it. */
  blockAt(y: number): number {
    return this._lastBlock((b) => b.top <= y);
  }

  range(top: number, bottom: number): GridRange {
    if (this.total === 0) return NOTHING;
    const from = this.blockAt(top);
    const to = this.blockAt(bottom);
    const blocks: number[] = [];
    for (let i = from; i <= to; i++) blocks.push(i);
    const step = this._m.cell + this._m.gap;
    const row = (b: Block, y: number): number => Math.floor((y - b.cellsTop) / step);
    const first = this.blocks[from];
    const last = this.blocks[to];
    return {
      first: first.start + Math.min(first.section.count - 1, Math.max(0, row(first, top)) * this.columns),
      last: last.start + Math.min(last.section.count, (Math.max(-1, row(last, bottom)) + 1) * this.columns) - 1,
      blocks,
    };
  }

  /** Index of the last block for which `ok` holds; blocks are in order, so it is searched for by halves. */
  private _lastBlock(ok: (b: Block) => boolean): number {
    let lo = 0;
    let hi = this.blocks.length - 1;
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      if (ok(this.blocks[mid])) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  }
}

export interface VirtualGridOptions {
  className: string;
  headerClassName: string;
  label: string;
  metrics: GridMetrics;
  /** Build the cell for `index`. The grid places it. */
  renderCell(index: number): HTMLElement;
  /** The cells on screen changed (`last` < `first` when there are none). */
  onVisible(first: number, last: number): void;
  /** Another section reached the top. */
  onSection(id: string | null): void;
}

/** Rows kept rendered beyond each edge, so a wheel notch lands on drawn cells. */
const OVERSCAN_ROWS = 2;
/** Assumed where there is no layout to read (tests, a hidden panel). */
const FALLBACK_WIDTH = 332;
const FALLBACK_HEIGHT = 360;

export class VirtualGrid {
  readonly el: HTMLElement;
  private readonly _box: HTMLElement;
  private readonly _opts: VirtualGridOptions;
  private _sections: readonly GridSection[] = [];
  private _layout: GridLayout;
  private _width = FALLBACK_WIDTH;
  private readonly _cells = new Map<number, HTMLElement>();
  private readonly _headers = new Map<number, HTMLElement>();
  private _visible = "";
  private _section: string | null = null;

  constructor(opts: VirtualGridOptions) {
    this._opts = opts;
    this.el = document.createElement("div");
    this.el.className = opts.className;
    this.el.setAttribute("role", "grid");
    this.el.setAttribute("aria-label", opts.label);
    this._box = document.createElement("div");
    this._box.style.position = "relative";
    this.el.appendChild(this._box);
    this._layout = new GridLayout([], this._width, opts.metrics);
    this.el.addEventListener("scroll", () => this._draw(), { passive: true });
    if (typeof ResizeObserver !== "undefined") new ResizeObserver(() => this.measure()).observe(this.el);
  }

  get columns(): number {
    return this._layout.columns;
  }

  /** Replace what is listed, scrolled to the top. */
  setSections(sections: readonly GridSection[]): void {
    this._sections = sections;
    this.el.scrollTop = 0;
    this._relayout();
  }

  /** Re-read the panel's size, keeping the row at the top there if the columns change. */
  measure(): void {
    const width = this.el.clientWidth;
    if (width === 0) return; // hidden
    if (width !== this._width) {
      const kept = this._layout.total > 0 ? this._layout.range(this.el.scrollTop, this.el.scrollTop).first : 0;
      const atTop = this.el.scrollTop === 0;
      this._width = width;
      this._relayout();
      if (!atTop && this._layout.total > 0) this.el.scrollTop = this._layout.position(kept).top;
    }
    this._draw();
  }

  scrollToTop(): void {
    this.el.scrollTop = 0;
    this._draw();
  }

  scrollToSection(id: string): void {
    const block = this._layout.blocks.find((b) => b.section.id === id);
    if (!block) return;
    this.el.scrollTop = block.top;
    this._draw();
    // The last sections can't reach the top; the one asked for is still it.
    this._setSection(id);
  }

  /** Scroll cell `index` into view if it isn't, and return it. */
  reveal(index: number): HTMLElement | null {
    if (index < 0 || index >= this._layout.total) return null;
    const { top } = this._layout.position(index);
    const { cell, header } = this._opts.metrics;
    const block = this._layout.blocks[this._layout.blockOf(index)];
    // With its header, for a section's first row.
    const from = top === block.cellsTop ? top - header : top;
    if (from < this.el.scrollTop) this.el.scrollTop = from;
    else if (top + cell > this.el.scrollTop + this._height()) this.el.scrollTop = top + cell - this._height();
    this._draw();
    return this._cells.get(index) ?? null;
  }

  /** The cell at `index`, if it is rendered. */
  cell(index: number): HTMLElement | null {
    return this._cells.get(index) ?? null;
  }

  /** The index of a rendered cell, or -1. */
  indexOf(el: Element | null): number {
    for (const [index, cell] of this._cells) if (cell === el) return index;
    return -1;
  }

  /** Every rendered cell with its index. */
  rendered(): Iterable<[number, HTMLElement]> {
    return this._cells.entries();
  }

  private _height(): number {
    return this.el.clientHeight || FALLBACK_HEIGHT;
  }

  private _relayout(): void {
    this._layout = new GridLayout(this._sections, this._width, this._opts.metrics);
    this._cells.clear();
    this._headers.clear();
    this._box.replaceChildren();
    this._box.style.height = `${this._layout.height}px`;
    this._visible = "";
    this._draw();
  }

  private _draw(): void {
    const top = this.el.scrollTop;
    const bottom = top + this._height();
    const margin = OVERSCAN_ROWS * (this._opts.metrics.cell + this._opts.metrics.gap);
    const near = this._layout.range(top - margin, bottom + margin);

    for (const [index, el] of this._cells) {
      if (index >= near.first && index <= near.last) continue;
      // The focused cell stays: removing it would drop the keyboard out of the picker.
      if (el === document.activeElement) continue;
      el.remove();
      this._cells.delete(index);
    }
    for (let index = near.first; index <= near.last; index++) {
      if (this._cells.has(index)) continue;
      const el = this._opts.renderCell(index);
      const at = this._layout.position(index);
      el.style.position = "absolute";
      el.style.left = `${at.left}px`;
      el.style.top = `${at.top}px`;
      this._cells.set(index, el);
      this._box.appendChild(el);
    }

    const blocks = new Set(near.blocks);
    for (const [i, el] of this._headers) {
      if (blocks.has(i)) continue;
      el.remove();
      this._headers.delete(i);
    }
    for (const i of blocks) {
      if (this._headers.has(i)) continue;
      const { section, top: y } = this._layout.blocks[i];
      const el = document.createElement("div");
      el.className = this._opts.headerClassName;
      el.textContent = section.title;
      el.style.position = "absolute";
      el.style.top = `${y}px`;
      el.style.height = `${this._opts.metrics.header}px`;
      this._headers.set(i, el);
      this._box.appendChild(el);
    }

    const seen = this._layout.range(top, bottom);
    const key = `${seen.first}-${seen.last}`;
    if (key !== this._visible) {
      this._visible = key;
      this._opts.onVisible(seen.first, seen.last);
    }
    this._setSection(this._layout.total > 0 ? this._layout.blocks[this._layout.blockAt(top + 4)].section.id : null);
  }

  private _setSection(id: string | null): void {
    if (id === this._section) return;
    this._section = id;
    this._opts.onSection(id);
  }
}
