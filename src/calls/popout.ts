// A call's video in a window of its own, which stays above other windows
// (src-tauri/src/calls/popout.rs). The window is blank and filled in from here:
// it shares this page's world, so it can show the same stream. The sound stays
// where it was.
//
// Styled through element.style: the window inherits this page's CSP, which
// refuses style sheets written on the spot.

export interface PopOutView {
  name: string;
  /** Null while their camera is off. */
  stream: MediaStream | null;
}

interface PopOut {
  window: Window;
  video: HTMLVideoElement;
  label: HTMLElement;
}

const style = (element: HTMLElement, rules: Partial<CSSStyleDeclaration>): void => void Object.assign(element.style, rules);

export class PopOuts {
  private readonly _open = new Map<string, PopOut>();
  private _timer: number | undefined;

  /** `onChange`: one was opened or closed, by you or by its own window. */
  constructor(private readonly _onChange: () => void) {
    window.addEventListener("pagehide", () => this.closeAll());
  }

  has(id: string): boolean {
    return this._open.has(id);
  }

  open(id: string, view: PopOutView): void {
    const known = this._open.get(id);
    if (known) return known.window.focus();
    const popup = window.open("about:blank", "", "popup,width=640,height=360");
    if (!popup) throw new Error("this webview can't open a window");
    const { document: page } = popup;
    const video = page.createElement("video");
    video.autoplay = true;
    video.playsInline = true;
    video.muted = true;
    const label = page.createElement("div");
    style(page.body, { margin: "0", background: "#000", overflow: "hidden" });
    style(video, { position: "fixed", inset: "0", width: "100%", height: "100%", objectFit: "contain" });
    style(label, {
      position: "fixed", inset: "0", display: "flex", alignItems: "center", justifyContent: "center",
      color: "#c8c8c8", font: "16px monospace", pointerEvents: "none",
    });
    page.body.append(video, label);

    const fullscreen = (): void => {
      if (page.fullscreenElement) void page.exitFullscreen();
      else void page.documentElement.requestFullscreen().catch(() => undefined);
    };
    page.addEventListener("dblclick", fullscreen);
    page.addEventListener("keydown", (e) => {
      if (e.key === "f") fullscreen();
      else if (e.key === "q" || (e.key === "Escape" && !page.fullscreenElement)) popup.close();
    });
    this._open.set(id, { window: popup, video, label });
    // A window that is closed says so to nobody.
    this._timer ??= window.setInterval(() => this._sweep(), 400);
    this._fill(id, view);
    this._onChange();
  }

  /** Who is still in the call. Windows of anyone else close. */
  update(views: Map<string, PopOutView>): void {
    for (const [id, popOut] of this._open) {
      const view = views.get(id);
      if (view) this._fill(id, view);
      else popOut.window.close();
    }
    this._sweep();
  }

  closeAll(): void {
    this.update(new Map());
  }

  private _fill(id: string, { name, stream }: PopOutView): void {
    const { window: popup, video, label } = this._open.get(id)!;
    if (popup.closed) return;
    if (popup.document.title !== name) popup.document.title = name;
    label.textContent = stream ? "" : `${name}'s camera is off`;
    if (video.srcObject === stream) return;
    video.srcObject = stream;
    if (stream) void video.play().catch((e: Error) => console.warn("[calls] pop-out:", e.message));
  }

  private _sweep(): void {
    let changed = false;
    for (const [id, { window: popup, video }] of this._open) {
      if (!popup.closed) continue;
      video.srcObject = null;
      this._open.delete(id);
      changed = true;
    }
    if (!this._open.size) {
      window.clearInterval(this._timer);
      this._timer = undefined;
    }
    if (changed) this._onChange();
  }
}
