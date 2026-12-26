// The symbols offered as a sticker pack's icon: strokes on icons.ts's 24×24
// grid, so they take the theme's colour where an emoji would not. Stored by
// name (app/pack_icons.ts), so a name here is never reused for another shape.

import { strokeIcon } from "./icons.js";

type Shape = [string, Record<string, string>];
const path = (d: string): Shape => ["path", { d, "stroke-linejoin": "round" }];
const circle = (cx: number, cy: number, r: number): Shape => ["circle", { cx: `${cx}`, cy: `${cy}`, r: `${r}` }];
const dot = (cx: number, cy: number): Shape => ["circle", { cx: `${cx}`, cy: `${cy}`, r: "0.6", fill: "currentColor" }];

const SHAPES: Record<string, Shape[]> = {
  star: [path("M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.9L12 16.9l-5.2 2.8 1-5.9-4.3-4.1 5.9-.8z")],
  heart: [path("M12 20C5.5 15.5 3.5 12 3.5 8.8A4.3 4.3 0 0 1 12 7.2a4.3 4.3 0 0 1 8.5 1.6C20.5 12 18.5 15.5 12 20z")],
  smile: [circle(12, 12, 8.5), path("M8 14.2c1 1.6 2.4 2.3 4 2.3s3-.7 4-2.3"), dot(9, 9.8), dot(15, 9.8)],
  flame: [path("M12 3.5c.6 3.4 5.5 5.6 5.5 10.6a5.5 5.5 0 0 1-11 0c0-2.2 1.1-3.6 2.4-4.8.3 1.5 1 2.3 1.9 2.7C10.5 9 10.8 6 12 3.5z")],
  bolt: [path("M13.5 3L5.5 13.5h5.5L10 21l8.5-11h-6z")],
  sun: [circle(12, 12, 4), path("M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6L7 7M17 17l1.4 1.4M18.4 5.6L17 7M7 17l-1.4 1.4")],
  moon: [path("M19.5 14.5A8 8 0 0 1 9.5 4.5a8 8 0 1 0 10 10z")],
  cat: [path("M5 19.5V5l4 3.2h6L19 5v14.5z"), dot(9.3, 12.5), dot(14.7, 12.5), path("M10.8 15.6l1.2 1 1.2-1")],
  paw: [path("M12 12.5c-2.5 0-5 2.6-5 4.8 0 3 3 1.8 5 1.8s5 1.2 5-1.8c0-2.2-2.5-4.8-5-4.8z"), circle(6, 10.5, 1.5), circle(9.8, 6.5, 1.5), circle(14.2, 6.5, 1.5), circle(18, 10.5, 1.5)],
  bird: [path("M3.5 9.5l3-1.2A4 4 0 0 1 14 9.5l6.5 5.5H12a6 6 0 0 1-5.5-5.5"), path("M11 15v4.5M14.5 15v4.5"), dot(9.8, 8.4)],
  fish: [path("M3.5 12c3-5 9.5-6 13.5 0-4 6-10.5 5-13.5 0z"), path("M17 12l3.5-3.5v7z"), dot(7.6, 11.4)],
  bug: [path("M8 10h8v4.5a4 4 0 0 1-8 0z"), path("M9 10a3 3 0 0 1 6 0M12 10v8.5M4.5 9L8 11.5M19.5 9L16 11.5M4 15h4M16 15h4M5.5 20l3-2.5M18.5 20l-3-2.5")],
  leaf: [path("M5 19C4 10 9 4.5 19.5 4.5 20 14 15 19.5 7.5 17"), path("M5 19.5c2-4.5 5-7.5 9-9.5")],
  ghost: [path("M5.5 20V11a6.5 6.5 0 0 1 13 0v9l-2.6-2-2 2-1.9-2-1.9 2-2-2z"), dot(9.7, 11), dot(14.3, 11)],
  skull: [path("M8.5 17A7 7 0 1 1 15.5 17v3h-7z"), circle(9.3, 11, 1.4), circle(14.7, 11, 1.4), path("M12 17v3")],
  crown: [path("M4 18.5L3.5 7.5 8.5 11 12 5l3.5 6 5-3.5-.5 11z")],
  gem: [path("M7.5 4.5h9l4 5L12 20 3.5 9.5z"), path("M3.5 9.5h17M9 9.5l3 10 3-10")],
  music: [path("M9 17.5V5.5l10-2v12"), circle(6.8, 17.5, 2.2), circle(16.8, 15.5, 2.2)],
  gamepad: [path("M7.5 7.5h9a5 5 0 0 1 4.6 7c-.8 2.6-3 3-4.6 1l-1-1h-7l-1 1c-1.6 2-3.8 1.6-4.6-1a5 5 0 0 1 4.6-7z"), path("M8.5 9.8v3M7 11.3h3"), dot(15, 12.3), dot(17, 10.3)],
  cup: [path("M5 9h11v6a4.5 4.5 0 0 1-4.5 4.5h-2A4.5 4.5 0 0 1 5 15z"), path("M16 10.5h1.5a2.5 2.5 0 0 1 0 5H16M8.5 3.5v2.5M12.5 3.5v2.5")],
  camera: [path("M4 7.5h4l1.5-2.5h5L16 7.5h4v11H4z"), circle(12, 12.8, 3.2)],
  flag: [path("M6 21V4M6 4.5c4-2 7 2 12.5 0v8.5c-5.5 2-8.5-2-12.5 0")],
  bookmark: [path("M6.5 4h11v16.5L12 16.5l-5.5 4z")],
  folder: [path("M3.5 6h6l2 2.5h9V19h-17z")],
};

export const PACK_SYMBOLS: readonly string[] = Object.keys(SHAPES);

/** A symbol by name, or null for one this build doesn't have. */
export function packSymbol(name: string): SVGSVGElement | null {
  return PACK_SYMBOLS.includes(name) ? strokeIcon(SHAPES[name]) : null;
}
