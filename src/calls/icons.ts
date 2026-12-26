// The icons calls add to src/ui/icons.ts, drawn on the same grid.

import { strokeIcon } from "../ui/icons.js";

const line = (x1: number, y1: number, x2: number, y2: number): [string, Record<string, string>] => [
  "line",
  { x1: String(x1), y1: String(y1), x2: String(x2), y2: String(y2) },
];
const path = (d: string): [string, Record<string, string>] => ["path", { d, "stroke-linejoin": "round" }];
const rect = (x: number, y: number, width: number, height: number, rx: number): [string, Record<string, string>] => [
  "rect",
  { x: String(x), y: String(y), width: String(width), height: String(height), rx: String(rx) },
];
const SLASH = line(4, 4, 20, 20);

const ICONS = {
  mic: [rect(9, 3, 6, 11, 3), path("M5.5 11.5a6.5 6.5 0 0 0 13 0"), line(12, 18, 12, 21)],
  micOff: [path("M9 9V6a3 3 0 0 1 6 0v5"), path("M5.5 11.5a6.5 6.5 0 0 0 10 5.5"), line(12, 18, 12, 21), SLASH],
  camera: [rect(3, 6.5, 12, 11, 2), path("M15 11l6-3.5v9L15 13")],
  cameraOff: [path("M7 6.5h6a2 2 0 0 1 2 2V11l6-3.5v9"), path("M15 17.5H5a2 2 0 0 1-2-2v-7"), SLASH],
  screen: [rect(3, 4.5, 18, 12, 1.5), line(8.5, 20, 15.5, 20), path("M9 10.5l3-3 3 3"), line(12, 7.5, 12, 13.5)],
  layout: [rect(3, 4.5, 18, 15, 1.5), line(15, 4.5, 15, 19.5), line(15, 12, 21, 12)],
  link: [path("M10 14l4-4"), path("M12 7l2-2a3.5 3.5 0 0 1 5 5l-2 2"), path("M12 17l-2 2a3.5 3.5 0 0 1-5-5l2-2")],
  pin: [path("M9 4h6l-1 6 3.5 3.5h-11L10 10z"), line(12, 13.5, 12, 20)],
  popOut: [rect(3, 6, 14, 12, 1.5), path("M13 4h7v7"), line(20, 4, 12.5, 11.5)],
  back: [path("M9 5H4v14h16v-5"), path("M20 4l-8 8"), path("M12 6.5V12h5.500")],
  next: [path("M9 5l7 7-7 7")],
  close: [line(6, 6, 18, 18), line(18, 6, 6, 18)],
  leave: [path("M3.5 14.5c5-5 12-5 17 0l-2.5 2.5-3.5-1.5v-2.7a10 10 0 0 0-5 0v2.7L6 17z")],
  call: [path("M6 3.5l3 .5 1 4-2 1.5a11 11 0 0 0 6.5 6.5L16 14l4 1 .5 3a2 2 0 0 1-2 2.5A15.5 15.5 0 0 1 3.5 5.5a2 2 0 0 1 2.5-2z")],
} satisfies Record<string, [string, Record<string, string>][]>;

export type CallIcon = keyof typeof ICONS;

export function callIcon(name: CallIcon): SVGSVGElement {
  return strokeIcon(ICONS[name]);
}
