import { describe, it, expect, afterEach, vi } from "vitest";
import { GridLayout, VirtualGrid } from "./virtual_grid.js";

const M = { cell: 76, gap: 4, header: 26, padding: 6 };
const S = (id: string, count: number) => ({ id, title: id, count });

describe("GridLayout", () => {
  // 332 wide: 4 columns. a: 6 cells (2 rows), b: none, c: 1.
  const layout = new GridLayout([S("a", 6), S("b", 0), S("c", 1)], 332, M);

  it("fits columns to the width, never fewer than one", () => {
    expect(layout.columns).toBe(4);
    expect(new GridLayout([S("a", 1)], 20, M).columns).toBe(1);
  });

  it("puts each section on fresh rows under its header, skipping empty ones", () => {
    expect(layout.total).toBe(7);
    expect(layout.blocks.map((b) => b.section.id)).toEqual(["a", "c"]);
    expect(layout.position(0)).toEqual({ left: 8, top: 32 });
    expect(layout.position(5)).toEqual({ left: 88, top: 112 });
    expect(layout.position(6)).toEqual({ left: 8, top: 6 + 26 + 160 + 26 });
  });

  it("finds exactly the cells any stretch touches", () => {
    const big = new GridLayout([S("a", 6), S("c", 1), S("d", 4003), S("e", 9)], 332, M);
    for (let top = -50; top < big.height + 50; top += 37) {
      const { first, last } = big.range(top, top + 300);
      for (let i = 0; i < big.total; i++) {
        const y = big.position(i).top;
        if (y < top + 300 && y + M.cell > top) {
          expect(i).toBeGreaterThanOrEqual(first);
          expect(i).toBeLessThanOrEqual(last);
        }
      }
      expect(last - first).toBeLessThan(6 * big.columns);
    }
  });

  it("has nothing to show when empty", () => {
    expect(new GridLayout([], 332, M).range(0, 300)).toEqual({ first: 0, last: -1, blocks: [] });
  });
});

describe("VirtualGrid", () => {
  const make = () => {
    const onVisible = vi.fn();
    const onSection = vi.fn();
    const grid = new VirtualGrid({
      className: "g", headerClassName: "h", label: "grid", metrics: M, onVisible, onSection,
      renderCell: (i) => {
        const b = document.createElement("button");
        b.textContent = String(i);
        return b;
      },
    });
    document.body.append(grid.el);
    return { grid, onVisible, onSection, cells: () => grid.el.querySelectorAll("button") };
  };
  afterEach(() => document.body.replaceChildren());

  it("keeps a screenful in the document, however long the list", () => {
    const { grid, cells } = make();
    grid.setSections([S("a", 50_000)]);
    const n = cells().length;
    expect(n).toBeLessThan(60);
    for (const at of [1000, 500_000, 999_000]) {
      grid.el.scrollTop = at;
      grid.el.dispatchEvent(new Event("scroll"));
      expect(cells().length).toBeLessThan(60);
    }
  });

  it("reveals any cell by scrolling to it", () => {
    const { grid } = make();
    grid.setSections([S("a", 30_000), S("b", 20_000)]);
    expect(grid.cell(49_999)).toBeNull();
    const el = grid.reveal(49_999);
    expect(el?.textContent).toBe("49999");
    expect(grid.indexOf(el)).toBe(49_999);
    expect(grid.reveal(50_000)).toBeNull();
  });

  it("keeps the focused cell when it is scrolled away", () => {
    const { grid } = make();
    grid.setSections([S("a", 5000)]);
    const cell = grid.reveal(0)!;
    cell.focus();
    grid.el.scrollTop = 40_000;
    grid.el.dispatchEvent(new Event("scroll"));
    expect(document.activeElement).toBe(cell);
  });

  it("reports what is on screen and which section is at the top", () => {
    const { grid, onVisible, onSection } = make();
    grid.setSections([S("a", 400), S("b", 400)]);
    expect(onVisible.mock.lastCall![0]).toBe(0);
    expect(onSection).toHaveBeenLastCalledWith("a");
    grid.scrollToSection("b");
    expect(onVisible.mock.lastCall![0]).toBe(400);
    expect(onSection).toHaveBeenLastCalledWith("b");
  });
});
