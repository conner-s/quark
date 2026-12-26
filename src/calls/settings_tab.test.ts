import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { buildCallSettings } from "./settings_tab.js";
import { DEFAULT_CALL_SETTINGS } from "./settings.js";
import type { CallSettings } from "./settings.js";
import { makeControls } from "../ui/settings/controls.js";

const store = vi.hoisted(() => ({ saved: null as CallSettings | null }));
vi.mock("./settings.js", async (original) => ({
  ...(await original<typeof import("./settings.js")>()),
  getCallSettings: async () => store.saved,
  setCallSettings: async (s: CallSettings) => void (store.saved = s),
}));

const openCallTest = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock("./rooms.js", () => ({ openCallTest }));

const MICS = [
  { kind: "audioinput", deviceId: "a", label: "Webcam Mic" },
  { kind: "audioinput", deviceId: "b", label: "Yeti" },
] as MediaDeviceInfo[];

const track = { stop: vi.fn(), label: "Yeti" };
const getUserMedia = vi.fn(async (_: MediaStreamConstraints) => ({
  getTracks: () => [track],
  getAudioTracks: () => [track],
}));
let named = false;

/** Just enough of Web Audio for the level meter. */
class FakeAudioContext {
  resume = async () => {};
  close = async () => {};
  createAnalyser = () => ({ fftSize: 0, getFloatTimeDomainData: () => {} });
  createMediaStreamSource = () => ({ connect: () => {} });
}

async function open(): Promise<HTMLElement> {
  const content = document.createElement("div");
  // jsdom has no layout, so say what "shown" would.
  Object.defineProperty(content, "offsetParent", { get: () => document.body });
  document.body.replaceChildren(content);
  await buildCallSettings({ content, controls: makeControls(), isMobile: false, close: vi.fn(), dispatch: vi.fn() });
  return content;
}
const select = (el: HTMLElement, name: string) => el.querySelector<HTMLSelectElement>(`select[aria-label=${name}]`)!;
const labels = (s: HTMLSelectElement) => [...s.options].map((o) => o.textContent);
const button = (el: HTMLElement, text: string) => [...el.querySelectorAll("button")].find((b) => b.textContent === text)!;

beforeEach(() => {
  vi.useFakeTimers();
  store.saved = DEFAULT_CALL_SETTINGS;
  named = true;
  track.stop.mockClear();
  getUserMedia.mockClear();
  vi.stubGlobal("AudioContext", FakeAudioContext);
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: {
      enumerateDevices: async () => (named ? MICS : MICS.map((d) => ({ ...d, deviceId: "", label: "" }))),
      getUserMedia,
      getSupportedConstraints: () => ({ echoCancellation: true }),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    },
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, "mediaDevices");
});

describe("Settings → Calls", () => {
  it("opens no device until a test is pressed", async () => {
    await open();
    expect(getUserMedia).not.toHaveBeenCalled();
  });

  it("saves a picked microphone by id and name, and tests that one", async () => {
    const el = await open();
    const mic = select(el, "microphone");
    mic.value = "b";
    mic.dispatchEvent(new Event("change"));
    expect(store.saved!.microphone).toEqual({ id: "b", label: "Yeti" });
    button(el, "[test microphone]").click();
    await vi.advanceTimersByTimeAsync(0);
    expect(getUserMedia.mock.calls[0][0].audio).toMatchObject({ deviceId: { exact: "b" } });
  });

  it("says so when the microphone stays silent", async () => {
    const el = await open();
    button(el, "[test microphone]").click();
    await vi.advanceTimersByTimeAsync(4000);
    expect(el.textContent).toContain("No sound. Is it muted?");
  });

  it("closes the microphone when the tab goes away", async () => {
    const el = await open();
    button(el, "[test microphone]").click();
    await vi.advanceTimersByTimeAsync(100);
    expect(track.stop).not.toHaveBeenCalled();
    el.remove();
    await vi.advanceTimersByTimeAsync(300);
    expect(track.stop).toHaveBeenCalled();
  });

  it("keeps showing a chosen device that isn't there", async () => {
    store.saved = { ...DEFAULT_CALL_SETTINGS, microphone: { id: "x", label: "Headset" } };
    expect(labels(select(await open(), "microphone"))).toContain("Headset (not connected)");
    named = false;
    expect(labels(select(await open(), "microphone"))).toContain("Headset");
  });

  it("offers only the processing this webview has", async () => {
    const el = await open();
    expect(el.textContent).toContain("Echo cancellation");
    expect(el.textContent).not.toContain("Noise suppression");
  });
});

it("opens the test call, and says so when it can't", async () => {
  openCallTest.mockRejectedValueOnce(new Error("no test call"));
  const content = await open();
  button(content, "[open test call]").click();
  await vi.advanceTimersByTimeAsync(0);
  expect(openCallTest).toHaveBeenCalledOnce();
  expect(document.querySelector(".toast--error")?.textContent).toContain("no test call");
});
