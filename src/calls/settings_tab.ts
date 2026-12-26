// The contents of Settings → Calls: choose the microphone, speaker and camera,
// and try each one before a call. Changes save as they are made.
//
// Nothing opens a device until its test is pressed, and leaving the tab or
// closing the dialog stops it, so the recording light never comes on unasked.

import "./settings_tab.css";
import { showError } from "../ui/NotificationToast.js";
import type { SettingsTabContext } from "../ui/settings/types.js";
import { audioConstraints, cameraProblem, deviceOptions, findDevice, levelBar, levelMeter, useSpeaker, videoConstraints } from "./devices.js";
import { getCallSettings, setCallSettings, SYSTEM_DEFAULT } from "./settings.js";
import { openCallTest } from "./rooms.js";
import { playChime, playRing } from "./sounds.js";
import { showCapture } from "./webkitgtk.js";
import type { CallSettings, DeviceChoice, RingFor } from "./settings.js";

type DeviceKey = "microphone" | "speaker" | "camera";
type ProcessingKey = "echo_cancellation" | "noise_suppression" | "auto_gain";

const KIND: Record<DeviceKey, MediaDeviceKind> = {
  microphone: "audioinput",
  speaker: "audiooutput",
  camera: "videoinput",
};

const PROCESSING: [ProcessingKey, keyof MediaTrackSupportedConstraints, string][] = [
  ["echo_cancellation", "echoCancellation", "Echo cancellation (turn off if you always wear headphones)"],
  ["noise_suppression", "noiseSuppression", "Noise suppression"],
  ["auto_gain", "autoGainControl", "Automatic volume"],
];

const RING_FOR: [RingFor, string][] = [
  ["direct", "Direct messages"],
  ["all", "Every room"],
  ["none", "Nothing"],
];

/** How long the microphone may stay silent before the hint says so. */
const SILENCE_MS = 3000;
const HEAR_DELAY_S = 2;

export async function buildCallSettings({ content, controls }: SettingsTabContext): Promise<void> {
  const { section, loading } = controls.loadingSection(content);
  const media = navigator.mediaDevices as MediaDevices | undefined;
  let settings: CallSettings;
  try {
    settings = await getCallSettings();
  } catch (e) {
    loading.textContent = `Could not load call settings: ${message(e)}`;
    return;
  }
  if (!media) {
    loading.textContent = "This webview can't use a microphone or camera.";
    return;
  }
  loading.remove();
  section.classList.add("call-settings");

  const save = (change: Partial<CallSettings>): void => {
    settings = { ...settings, ...change };
    setCallSettings(settings).catch((e) => showError(`Could not save call settings: ${message(e)}`));
  };

  // ── Device lists ──────────────────────────────────────────────────────────

  const selects = {} as Record<DeviceKey, HTMLSelectElement>;

  const deviceRow = (key: DeviceKey, onPick: () => void): HTMLElement => {
    const row = controls.selectRow("Device", "", [], (id) => {
      const option = deviceOptions(known, KIND[key]).find((o) => o.id === id);
      save({ [key]: option ? { id, label: option.label } : SYSTEM_DEFAULT });
      onPick();
    });
    selects[key] = row.querySelector("select")!;
    selects[key].setAttribute("aria-label", key);
    return row;
  };

  let known: MediaDeviceInfo[] = [];

  const refreshDevices = async (): Promise<void> => {
    known = await media.enumerateDevices();
    for (const key of Object.keys(KIND) as DeviceKey[]) fillSelect(selects[key], known, KIND[key], settings[key]);
    names.hidden = known.some((d) => d.label);
  };

  // ── Microphone ────────────────────────────────────────────────────────────

  section.append(controls.sectionTitle("Microphone"));
  const names = hint("Device names appear once you test the microphone or camera.");
  const meter = document.createElement("span");
  meter.className = "call-settings__meter";
  meter.setAttribute("role", "meter");
  meter.setAttribute("aria-label", "Microphone level");
  meter.textContent = levelBar(0);
  const micHint = hint("");
  const hear = controls.checkbox(`Hear yourself, ${HEAR_DELAY_S} seconds late (wear headphones)`, false, () => void mic.restart());
  const hearBox = hear.querySelector("input")!;

  const mic = new DeviceTest(content, "test microphone", async (live) => {
    const stream = live.keep(await media.getUserMedia({ audio: audioConstraints(settings, known) }));
    await refreshDevices();
    const context = live.audioContext();
    const level = levelMeter(context, stream);
    let heardAt = performance.now();
    live.every(80, () => {
      const now = level();
      meter.textContent = levelBar(now);
      meter.setAttribute("aria-valuenow", now.toFixed(2));
      if (now > 0.05) heardAt = performance.now();
      const silent = performance.now() - heardAt > SILENCE_MS;
      micHint.classList.toggle("call-settings__problem", silent);
      micHint.textContent = silent
        ? "No sound. Is it muted? If not, pick another device above."
        : `Speak: the bar should move. Using ${stream.getAudioTracks()[0].label}.`;
    });
    live.onStop(() => {
      meter.textContent = levelBar(0);
      micHint.textContent = "";
    });
    if (!hearBox.checked) return;
    const delay = context.createDelay(HEAR_DELAY_S);
    delay.delayTime.value = HEAR_DELAY_S;
    const late = context.createMediaStreamDestination();
    context.createMediaStreamSource(stream).connect(delay).connect(late);
    await live.play(late.stream, settings.speaker);
  });

  const meterRow = document.createElement("div");
  meterRow.className = "settings-dialog__row";
  meterRow.append(mic.button, meter);
  section.append(deviceRow("microphone", () => void mic.restart()), names, meterRow, micHint, hear);

  // ── Speaker ───────────────────────────────────────────────────────────────

  section.append(controls.sectionTitle("Speaker"));
  const speaker = new DeviceTest(content, "play test sound", async (live) => {
    const context = live.audioContext();
    const chime = context.createMediaStreamDestination();
    playChime(context, chime);
    await live.play(chime.stream, settings.speaker);
    live.after(1600);
  });
  const speakerRow = document.createElement("div");
  speakerRow.className = "settings-dialog__row";
  speakerRow.append(speaker.button);
  section.append(
    deviceRow("speaker", () => {
      void speaker.restart();
      void mic.restart();
    }),
    speakerRow,
  );
  if (typeof HTMLMediaElement.prototype.setSinkId !== "function") {
    selects.speaker.disabled = true;
    section.append(hint("This webview always plays on the system's default speaker."));
  }

  // ── Ringing ───────────────────────────────────────────────────────────────

  section.append(controls.sectionTitle("Ring for"));
  const ring = new DeviceTest(content, "play ringtone", async (live) => {
    const context = live.audioContext();
    const tone = context.createMediaStreamDestination();
    playRing(context, tone, 1);
    await live.play(tone.stream, settings.speaker);
    live.after(1600);
  });
  const ringRow = document.createElement("div");
  ringRow.className = "settings-dialog__row";
  ringRow.append(ring.button);
  const ringFor = controls.selectRow("Calls in", settings.ring_for, RING_FOR, (choice) => save({ ring_for: choice as RingFor }));
  ringFor.querySelector("select")!.setAttribute("aria-label", "ring for");
  section.append(
    ringFor,
    hint('With "Direct messages", other rooms show one quiet notice. Muted rooms never ring.'),
    ringRow,
  );

  // ── Camera ────────────────────────────────────────────────────────────────

  section.append(controls.sectionTitle("Camera"));
  const preview = document.createElement("video");
  preview.className = "call-settings__preview";
  preview.muted = true;
  preview.playsInline = true;
  preview.hidden = true;
  const cameraHint = hint("");
  const camera = new DeviceTest(content, "show camera", async (live) => {
    const opened = media.getUserMedia({ video: videoConstraints(settings, known) }).catch((e) => {
      throw new Error(cameraProblem(e));
    });
    const stream = live.keep(await opened);
    await refreshDevices();
    preview.hidden = false;
    live.onStop(() => {
      preview.srcObject = null;
      preview.hidden = true;
      cameraHint.textContent = "";
    });
    await showCapture(preview, stream);
    if (preview.srcObject !== stream) return;
    const track = stream.getVideoTracks()[0];
    const { width, height, frameRate } = track.getSettings();
    cameraHint.textContent = `${track.label} · ${width}×${height}${frameRate ? ` at ${Math.round(frameRate)} fps` : ""}`;
    cameraHint.scrollIntoView({ block: "nearest" });
  });
  const cameraRow = document.createElement("div");
  cameraRow.className = "settings-dialog__row";
  cameraRow.append(camera.button);
  section.append(deviceRow("camera", () => void camera.restart()), cameraRow, preview, cameraHint);

  // ── Sound processing ──────────────────────────────────────────────────────

  // Only what this webview has: WebKitGTK offers echo cancellation alone.
  const supported = media.getSupportedConstraints();
  const offered = PROCESSING.filter(([, constraint]) => supported[constraint]);
  if (offered.length) {
    section.append(controls.sectionTitle("Sound processing"));
    for (const [key, , label] of offered) {
      section.append(
        controls.checkbox(label, settings[key], (on) => {
          save({ [key]: on });
          void mic.restart();
        }),
      );
    }
  }
  // ── Test call ─────────────────────────────────────────────────────────────

  section.append(controls.sectionTitle("Something wrong?"));
  const testCall = document.createElement("button");
  testCall.type = "button";
  testCall.className = "settings-dialog__btn";
  testCall.textContent = "[open test call]";
  testCall.addEventListener("click", () => {
    openCallTest().catch((e) => showError(`Could not open the test call: ${message(e)}`));
  });
  const testRow = document.createElement("div");
  testRow.className = "settings-dialog__row";
  testRow.append(testCall);
  section.append(
    hint("Call yourself from your phone, without a room. It shows which of picture and sound gets through each way."),
    testRow,
  );

  section.append(hint("Changes save as you make them and apply to the next call."));

  await refreshDevices();
  const onDeviceChange = (): void => void (content.isConnected ? refreshDevices() : stopWatching());
  const stopWatching = (): void => media.removeEventListener("devicechange", onDeviceChange);
  media.addEventListener("devicechange", onDeviceChange);
}

/** What a running test holds, all released by `stop()`. */
class LiveTest {
  private _cleanups: (() => void)[] = [];
  private _stopped = false;

  constructor(private readonly _onEnd: () => void) {}

  onStop(cleanup: () => void): void {
    if (this._stopped) cleanup();
    else this._cleanups.push(cleanup);
  }

  keep(stream: MediaStream): MediaStream {
    this.onStop(() => stream.getTracks().forEach((t) => t.stop()));
    return stream;
  }

  audioContext(): AudioContext {
    const context = new AudioContext();
    void context.resume();
    this.onStop(() => void context.close());
    return context;
  }

  every(ms: number, run: () => void): void {
    const timer = window.setInterval(run, ms);
    this.onStop(() => window.clearInterval(timer));
  }

  /** End the test by itself after `ms`. */
  after(ms: number): void {
    const timer = window.setTimeout(this._onEnd, ms);
    this.onStop(() => window.clearTimeout(timer));
  }

  async play(stream: MediaStream, speaker: DeviceChoice): Promise<void> {
    const audio = new Audio();
    this.onStop(() => {
      audio.pause();
      audio.srcObject = null;
    });
    await useSpeaker(audio, speaker);
    if (this._stopped) return;
    audio.srcObject = stream;
    await audio.play();
  }

  stop(): void {
    this._stopped = true;
    for (const cleanup of this._cleanups.splice(0).reverse()) cleanup();
  }
}

/** A button that starts and stops one test. */
class DeviceTest {
  readonly button: HTMLButtonElement;
  private _live: LiveTest | null = null;

  constructor(
    private readonly _host: HTMLElement,
    private readonly _label: string,
    private readonly _run: (live: LiveTest) => Promise<void>,
  ) {
    this.button = document.createElement("button");
    this.button.type = "button";
    this.button.className = "settings-dialog__btn";
    this.button.addEventListener("click", () => (this._live ? this.stop() : void this.start()));
    this._paint();
  }

  async start(): Promise<void> {
    this.stop();
    const live = new LiveTest(() => this._live === live && this.stop());
    this._live = live;
    this._paint();
    // The dialog tells a tab nothing when it closes, so watch for it.
    live.every(250, () => {
      if (!this._host.isConnected || this._host.offsetParent === null) this.stop();
    });
    try {
      await this._run(live);
    } catch (e) {
      if (this._live !== live) return;
      showError(`${this._label}: ${message(e)}`);
      this.stop();
    }
  }

  stop(): void {
    this._live?.stop();
    this._live = null;
    this._paint();
  }

  /** Pick up a changed setting, if the test is running. */
  async restart(): Promise<void> {
    if (this._live) await this.start();
  }

  private _paint(): void {
    this.button.textContent = this._live ? "[stop]" : `[${this._label}]`;
  }
}

function fillSelect(select: HTMLSelectElement, devices: MediaDeviceInfo[], kind: MediaDeviceKind, choice: DeviceChoice): void {
  const options = deviceOptions(devices, kind);
  const chosen = findDevice(options, choice);
  const add = (parent: HTMLElement, value: string, text: string): void => {
    const option = document.createElement("option");
    option.value = value;
    option.textContent = text;
    parent.append(option);
  };
  select.replaceChildren();
  add(select, "", "System default");
  for (const o of options.filter((o) => !o.raw)) add(select, o.id, o.label);
  // Without names there is no telling whether it is connected.
  if (choice.id && !chosen) add(select, choice.id, options.length ? `${choice.label} (not connected)` : choice.label);
  const raw = options.filter((o) => o.raw);
  if (raw.length) {
    const group = document.createElement("optgroup");
    group.label = "Sound cards (only if nothing above works)";
    for (const o of raw) add(group, o.id, o.label);
    select.append(group);
  }
  select.value = chosen?.id ?? choice.id;
}

function hint(text: string): HTMLElement {
  const el = document.createElement("div");
  el.className = "settings-dialog__hint";
  el.textContent = text;
  return el;
}

function message(e: unknown): string {
  return e instanceof Error ? e.message || e.name : String(e);
}
