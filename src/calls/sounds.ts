// The sounds calls make, written as notes rather than shipped as files.

import { useSpeaker } from "./devices.js";
import type { DeviceChoice } from "./settings.js";

function note(context: AudioContext, destination: AudioNode, frequency: number, at: number, length: number, volume: number): void {
  const tone = context.createOscillator();
  const envelope = context.createGain();
  tone.frequency.value = frequency;
  envelope.gain.setValueAtTime(0, at);
  envelope.gain.linearRampToValueAtTime(volume, at + 0.02);
  envelope.gain.exponentialRampToValueAtTime(0.001, at + length - 0.02);
  tone.connect(envelope).connect(destination);
  tone.start(at);
  tone.stop(at + length);
}

/** Two rising notes, twice: easy to tell from a system sound. For trying out a speaker. */
export function playChime(context: AudioContext, destination: AudioNode): void {
  const start = context.currentTime + 0.1;
  [523, 784, 523, 784].forEach((frequency, i) => note(context, destination, frequency, start + i * 0.32, 0.32, 0.35));
}

const RING_EVERY_S = 3;

/** Someone calling, `times` over: three notes up and back down. */
export function playRing(context: AudioContext, destination: AudioNode, times: number): void {
  // All of it now, not one at a time from a timer: a webview behind other
  // windows runs its timers late or not at all.
  for (let ring = 0; ring < times; ring++) {
    const start = context.currentTime + 0.1 + ring * RING_EVERY_S;
    [659, 784, 988, 784, 659].forEach((frequency, i) => note(context, destination, frequency, start + i * 0.2, 0.36, 0.3));
  }
}

/** The ringtone, on the speaker chosen for calls. One at a time, whoever is calling. */
export class Ringtone {
  private _stop: (() => void) | null = null;

  /** Ring for `seconds`, or once if that is 0. */
  async start(speaker: DeviceChoice, seconds: number): Promise<void> {
    this.stop();
    const context = new AudioContext();
    const audio = new Audio();
    let stopped = false;
    this._stop = () => {
      stopped = true;
      audio.pause();
      audio.srcObject = null;
      void context.close().catch(() => undefined);
    };
    await context.resume();
    await useSpeaker(audio, speaker).catch((e) => console.warn("[calls] speaker refused:", e));
    if (stopped) return;
    const output = context.createMediaStreamDestination();
    audio.srcObject = output.stream;
    playRing(context, output, Math.max(1, Math.floor(seconds / RING_EVERY_S)));
    await audio.play();
  }

  stop(): void {
    this._stop?.();
    this._stop = null;
  }
}
