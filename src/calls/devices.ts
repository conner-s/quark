// Finding, naming and using capture and playback devices.

import type { CallSettings, DeviceChoice } from "./settings.js";

export interface DeviceOption extends DeviceChoice {
  /**
   * The sound card itself rather than the sound server's device for it.
   * GStreamer lists both on Linux. Opening the card fails or stays silent while
   * PipeWire has it, so these go last.
   */
  raw: boolean;
}

// ALSA's long card names: "HD-Audio Generic at 0x90300000 irq 138",
// "Yeti Stereo Microphone at usb-0000:00:14.0-1, full speed".
const RAW_CARD = / at (0x[0-9a-f]+|usb-)/i;

/**
 * The devices of one kind that can be offered: named (names are hidden until the
 * microphone or camera has been opened once), without the "default" stand-in,
 * each once. WebKitGTK lists some speakers several times.
 */
export function deviceOptions(devices: MediaDeviceInfo[], kind: MediaDeviceKind): DeviceOption[] {
  const byId = new Map<string, DeviceOption>();
  for (const { kind: k, deviceId: id, label } of devices) {
    if (k === kind && label && id && id !== "default") byId.set(id, { id, label, raw: RAW_CARD.test(label) });
  }
  return [...byId.values()].sort((a, b) => Number(a.raw) - Number(b.raw));
}

/** The connected device a choice refers to; undefined for the default or an unplugged one. */
export function findDevice(options: DeviceOption[], choice: DeviceChoice): DeviceOption | undefined {
  if (!choice.id) return undefined;
  return options.find((o) => o.id === choice.id) ?? options.find((o) => o.label === choice.label);
}

export function audioConstraints(settings: CallSettings, devices: MediaDeviceInfo[]): MediaTrackConstraints {
  const mic = findDevice(deviceOptions(devices, "audioinput"), settings.microphone);
  return {
    echoCancellation: settings.echo_cancellation,
    noiseSuppression: settings.noise_suppression,
    autoGainControl: settings.auto_gain,
    ...(mic ? { deviceId: { exact: mic.id } } : {}),
  };
}

export function videoConstraints(settings: CallSettings, devices: MediaDeviceInfo[]): MediaTrackConstraints {
  const camera = findDevice(deviceOptions(devices, "videoinput"), settings.camera);
  return camera ? { deviceId: { exact: camera.id } } : {};
}

/**
 * Why a camera didn't open, in words. When the desktop was told not to share the
 * camera, it is missing from the list rather than refused, and WebKitGTK reports
 * that as an "Invalid constraint".
 */
export function cameraProblem(e: unknown): string {
  const { name = "", message = String(e) } = (e ?? {}) as Partial<Error>;
  return name === "OverconstrainedError" || name === "NotFoundError"
    ? "no camera found. If one is connected, check that your desktop's privacy settings let apps use it"
    : message;
}

/**
 * Send an element's sound to the chosen speaker. Call it on an element that has
 * no source yet: WebKitGTK 2.54.3 ignores a change made while one is playing,
 * and going back to the default, `setSinkId("")`, crashes its web process. So to
 * change speaker, make a new element.
 */
export async function useSpeaker(element: HTMLMediaElement, choice: DeviceChoice): Promise<void> {
  if (!choice.id || typeof element.setSinkId !== "function") return;
  const speaker = findDevice(
    deviceOptions(await navigator.mediaDevices.enumerateDevices(), "audiooutput"),
    choice,
  );
  if (speaker) await element.setSinkId(speaker.id);
}

/** Loudness of `stream`'s audio, 0 to 1, read by calling the result. */
export function levelMeter(context: AudioContext, stream: MediaStream): () => number {
  const analyser = context.createAnalyser();
  analyser.fftSize = 2048;
  context.createMediaStreamSource(stream).connect(analyser);
  const samples = new Float32Array(analyser.fftSize);
  return () => {
    analyser.getFloatTimeDomainData(samples);
    const rms = Math.sqrt(samples.reduce((sum, x) => sum + x * x, 0) / samples.length);
    // -60 dB (a quiet room) reads 0, full scale reads 1.
    return Math.min(1, Math.max(0, 1 + Math.log10(Math.max(rms, 1e-6)) / 3));
  };
}

/** A level as a row of blocks. */
export function levelBar(level: number, width = 20): string {
  const filled = Math.round(level * width);
  return "█".repeat(filled) + "░".repeat(width - filled);
}
