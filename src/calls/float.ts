// The video that hovers over Quark while you read another room. It is the call
// panel itself, shrunk to one tile: taking a playing video out of the page and
// putting it elsewhere would pause it, sound and all.

const KEY = "call-float";
const RATIO = 16 / 9;
const LEAST_WIDTH = 200;
/** Kept between it and the window's edges. */
const MARGIN = 8;

interface Place {
  /** Distances from the window's right and bottom edges, so that it stays in its corner. */
  right: number;
  bottom: number;
  width: number;
}

export function clampPlace(place: Place, ratio: number, room: { width: number; height: number }): Place {
  const most = Math.min(room.width - 2 * MARGIN, (room.height - 2 * MARGIN) * ratio);
  const width = Math.max(Math.min(LEAST_WIDTH, most), Math.min(place.width, most));
  const within = (value: number, size: number, space: number): number =>
    Math.max(MARGIN, Math.min(value, space - size - MARGIN));
  return {
    width,
    right: within(place.right, width, room.width),
    bottom: within(place.bottom, width / ratio, room.height),
  };
}

function savedPlace(): Place {
  try {
    const { right, bottom, width } = JSON.parse(localStorage.getItem(KEY) ?? "") as Place;
    if ([right, bottom, width].every(Number.isFinite)) return { right, bottom, width };
  } catch {
    /* none saved */
  }
  // Above the message box.
  return { right: 20, bottom: 96, width: 320 };
}

export class Float {
  private _place = savedPlace();
  private _ratio = RATIO;
  private _on = false;

  constructor(private readonly _panel: HTMLElement, handle: HTMLElement) {
    this._drag(_panel, (start, dx, dy) => ({ ...start, right: start.right - dx, bottom: start.bottom - dy }));
    this._drag(handle, (start, dx) => ({ ...start, width: start.width - dx }));
    window.addEventListener("resize", () => this._apply());
  }

  /** Hover, showing `video`, or stop. */
  show(video: HTMLVideoElement | null): void {
    this._on = !!video;
    // A phone held upright would fill the window's height.
    if (video?.videoHeight) this._ratio = Math.max(3 / 4, video.videoWidth / video.videoHeight);
    this._apply();
  }

  private _apply(): void {
    const { style } = this._panel;
    if (!this._on) {
      for (const name of ["right", "bottom", "width", "height"]) style.removeProperty(name);
      return;
    }
    const place = clampPlace(this._place, this._ratio, { width: window.innerWidth, height: window.innerHeight });
    style.right = `${place.right}px`;
    style.bottom = `${place.bottom}px`;
    style.width = `${place.width}px`;
    style.height = `${place.width / this._ratio}px`;
  }

  private _drag(grip: HTMLElement, move: (start: Place, dx: number, dy: number) => Place): void {
    grip.addEventListener("pointerdown", (down) => {
      if (!this._on || down.button !== 0 || (down.target as Element).closest("button")) return;
      down.preventDefault();
      down.stopPropagation();
      grip.setPointerCapture(down.pointerId);
      const room = { width: window.innerWidth, height: window.innerHeight };
      const start = clampPlace(this._place, this._ratio, room);
      const onMove = (e: PointerEvent): void => {
        this._place = clampPlace(move(start, e.clientX - down.clientX, e.clientY - down.clientY), this._ratio, room);
        this._apply();
      };
      grip.addEventListener("pointermove", onMove);
      grip.addEventListener(
        "lostpointercapture",
        () => {
          grip.removeEventListener("pointermove", onMove);
          localStorage.setItem(KEY, JSON.stringify(this._place));
        },
        { once: true },
      );
    });
  }
}
