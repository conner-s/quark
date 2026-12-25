// What you send in a call: your microphone, and one video that is your camera,
// your screen, or a still with your initial.

import { audioConstraints, videoConstraints } from "./devices.js";
import type { CallSettings } from "./settings.js";

/**
 * What goes out while your camera is off. A call always sends a video: adding
 * one later means negotiating again, and WebKitGTK then gives the picture the
 * same payload number as the sound. People on vdo.ninja see this still; Quark
 * shows your avatar instead.
 */
class Still {
  private readonly _canvas = document.createElement("canvas");
  private readonly _timer: number;

  constructor(name: string) {
    this._canvas.width = 640;
    this._canvas.height = 360;
    let tick = 0;
    const draw = (): void => {
      const context = this._canvas.getContext("2d");
      if (!context) return;
      context.fillStyle = "#101010";
      context.fillRect(0, 0, 640, 360);
      context.fillStyle = "#c8c8c8";
      context.font = "120px monospace";
      context.textAlign = "center";
      context.textBaseline = "middle";
      context.fillText(name[0].toUpperCase(), 320, 180);
      // A canvas only sends a picture when it was drawn on, and someone who
      // joins later needs one.
      context.fillStyle = tick++ % 2 ? "#101010" : "#111111";
      context.fillRect(0, 0, 2, 2);
    };
    draw();
    this._timer = window.setInterval(draw, 500);
  }

  /** A new track each time: the SDK stops the one it replaces. */
  track(): MediaStreamTrack {
    return this._canvas.captureStream(2).getVideoTracks()[0];
  }

  stop(): void {
    window.clearInterval(this._timer);
  }
}

const stopAll = (stream: MediaStream | null): void => stream?.getTracks().forEach((t) => t.stop());

export class LocalMedia {
  /** What the other people get. */
  readonly outgoing: MediaStream;
  /** Puts a new video in the call in place of the old one, which it stops. */
  onSwap: ((from: MediaStreamTrack, to: MediaStreamTrack) => Promise<void>) | null = null;
  /** Your camera or screen changed by itself, or because of a call to this. */
  onChange: (() => void) | null = null;

  private _camera: MediaStream | null = null;
  private _screen: MediaStream | null = null;
  private _sent: MediaStreamTrack;
  private _closed = false;
  /** Swaps in progress: the SDK handles one at a time. */
  private _swapping: Promise<void> = Promise.resolve();

  private constructor(
    private readonly _settings: CallSettings,
    private readonly _microphone: MediaStream,
    private readonly _still: Still,
  ) {
    this._sent = _still.track();
    this.outgoing = new MediaStream([this._sent, ..._microphone.getAudioTracks()]);
  }

  /** Open the microphone from Settings → Calls. */
  static async open(settings: CallSettings, name: string): Promise<LocalMedia> {
    const media = navigator.mediaDevices;
    if (typeof RTCPeerConnection !== "function" || !media?.getUserMedia) {
      throw new Error("This build of Quark can't make calls.");
    }
    // Listing devices can make the desktop ask about the camera, so only do it to
    // find a chosen microphone. Names are hidden until something is open.
    let devices: MediaDeviceInfo[] = [];
    if (settings.microphone.id) {
      stopAll(await media.getUserMedia({ audio: true }));
      devices = await media.enumerateDevices();
    }
    const microphone = await media
      .getUserMedia({ audio: audioConstraints(settings, devices) })
      .catch((e: unknown) => {
        throw new Error(`Couldn't open your microphone: ${(e as Error).message}`);
      });
    return new LocalMedia(settings, microphone, new Still(name));
  }

  get muted(): boolean {
    return this._microphone.getAudioTracks().every((t) => !t.enabled);
  }

  set muted(on: boolean) {
    for (const track of this._microphone.getAudioTracks()) track.enabled = !on;
    this.onChange?.();
  }

  get camera(): boolean {
    return !!this._camera;
  }

  get sharing(): boolean {
    return !!this._screen;
  }

  /** Your own picture, if you are sending one. */
  get preview(): MediaStream | null {
    return this._screen ?? this._camera;
  }

  get microphone(): MediaStream {
    return this._microphone;
  }

  async setCamera(on: boolean): Promise<void> {
    if (on === this.camera) return;
    if (on) {
      const media = navigator.mediaDevices;
      const chosen = this._settings.camera.id;
      const video = videoConstraints(this._settings, chosen ? await media.enumerateDevices() : []);
      const camera = await media.getUserMedia({ video: Object.keys(video).length ? video : true });
      // Left the call, or pressed twice, while it was opening.
      if (this._closed || this._camera) return stopAll(camera);
      this._camera = camera;
    } else {
      const camera = this._camera;
      this._camera = null;
      // Off for real, so that its light goes out.
      stopAll(camera);
    }
    await this._update();
  }

  async setSharing(on: boolean): Promise<void> {
    if (on === this.sharing) return;
    if (on) {
      const screen = await navigator.mediaDevices.getDisplayMedia({ video: true });
      if (this._closed || this._screen) return stopAll(screen);
      this._screen = screen;
      // Fires when the desktop ends it, not on stop().
      screen.getVideoTracks()[0].addEventListener("ended", () => void this.setSharing(false));
    } else {
      const screen = this._screen;
      this._screen = null;
      stopAll(screen);
    }
    await this._update();
  }

  close(): void {
    this._closed = true;
    this._still.stop();
    for (const stream of [this._camera, this._screen, this._microphone]) stopAll(stream);
    this._sent.stop();
    this._camera = this._screen = null;
  }

  private _update(): Promise<void> {
    this.onChange?.();
    this._swapping = this._swapping.then(async () => {
      if (this._closed) return;
      // A clone, because the SDK stops what it replaces and the preview needs it.
      const next = this.preview?.getVideoTracks()[0].clone() ?? this._still.track();
      const previous = this._sent;
      this._sent = next;
      await this.onSwap?.(previous, next);
    });
    return this._swapping;
  }
}
