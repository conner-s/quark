import { describe, it, expect, vi, afterEach } from "vitest";
import { cameraProblem, audioConstraints, deviceOptions, findDevice, levelBar, useSpeaker, videoConstraints } from "./devices.js";
import { DEFAULT_CALL_SETTINGS } from "./settings.js";

const device = (kind: MediaDeviceKind, deviceId: string, label: string): MediaDeviceInfo =>
  ({ kind, deviceId, label, groupId: "" }) as MediaDeviceInfo;

// What WebKitGTK lists on a real machine: a "default" stand-in, repeats, and the
// sound cards beside PipeWire's devices for them.
const DEVICES = [
  device("audioinput", "m1", "Webcam Mic"),
  device("audioinput", "m2", "HD-Audio Generic at 0x90300000 irq 138"),
  device("audioinput", "m3", "Yeti Stereo"),
  device("videoinput", "c1", "Facecam"),
  device("audiooutput", "default", "Default - Speakers"),
  device("audiooutput", "s1", "Speakers"),
  device("audiooutput", "s1", "Speakers"),
  device("audiooutput", "s2", "Headset"),
];

describe("deviceOptions", () => {
  it("lists each device once, without the default stand-in", () => {
    expect(deviceOptions(DEVICES, "audiooutput").map((o) => o.id)).toEqual(["s1", "s2"]);
  });
  it("puts bare sound cards last", () => {
    expect(deviceOptions(DEVICES, "audioinput").map((o) => [o.id, o.raw])).toEqual([
      ["m1", false],
      ["m3", false],
      ["m2", true],
    ]);
  });
  it("leaves out devices whose name is still hidden", () => {
    expect(deviceOptions([device("audioinput", "", "")], "audioinput")).toEqual([]);
  });
});

describe("findDevice", () => {
  const mics = deviceOptions(DEVICES, "audioinput");
  it("falls back to the name when the id is from another profile", () => {
    expect(findDevice(mics, { id: "elsewhere", label: "Yeti Stereo" })?.id).toBe("m3");
  });
  it("finds nothing for the system default or an unplugged device", () => {
    expect(findDevice(mics, { id: "", label: "" })).toBeUndefined();
    expect(findDevice(mics, { id: "gone", label: "Gone" })).toBeUndefined();
  });
});

describe("constraints", () => {
  it("ask for the chosen devices, and for any when there is no choice", () => {
    const settings = { ...DEFAULT_CALL_SETTINGS, microphone: { id: "m3", label: "Yeti Stereo" }, echo_cancellation: false };
    expect(audioConstraints(settings, DEVICES)).toMatchObject({ deviceId: { exact: "m3" }, echoCancellation: false });
    expect(videoConstraints(settings, DEVICES)).toEqual({});
  });
});

describe("useSpeaker", () => {
  afterEach(() => vi.unstubAllGlobals());
  const element = () => ({ setSinkId: vi.fn(async () => {}) }) as unknown as HTMLMediaElement;

  it("sets the chosen speaker", async () => {
    vi.stubGlobal("navigator", { mediaDevices: { enumerateDevices: async () => DEVICES } });
    const el = element();
    await useSpeaker(el, { id: "s2", label: "Headset" });
    expect(el.setSinkId).toHaveBeenCalledWith("s2");
  });
  it("never resets to the default, which crashes WebKitGTK", async () => {
    vi.stubGlobal("navigator", { mediaDevices: { enumerateDevices: async () => DEVICES } });
    const el = element();
    await useSpeaker(el, { id: "", label: "" });
    await useSpeaker(el, { id: "gone", label: "Gone" });
    expect(el.setSinkId).not.toHaveBeenCalled();
  });
});

it("levelBar keeps its width", () => {
  expect(levelBar(0, 4)).toBe("░░░░");
  expect(levelBar(0.5, 4)).toBe("██░░");
  expect(levelBar(1, 4)).toBe("████");
});

it("explains a camera that the desktop keeps back", () => {
  expect(cameraProblem(new DOMException("Invalid constraint", "OverconstrainedError"))).toContain("privacy settings");
  expect(cameraProblem(new DOMException("Device in use", "NotReadableError"))).toBe("Device in use");
});
