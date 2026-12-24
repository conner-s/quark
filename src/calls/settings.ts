// Call settings: which microphone, speaker and camera to use, and how the
// microphone is processed. Stored by the backend in calls.toml beside config.toml
// (src-tauri/src/calls.rs), because devices belong to this machine.

import { invoke } from "../ipc/invoke.js";
import { isTauri } from "../ipc/mock.js";

/**
 * A chosen device. Both parts are kept because a webview makes `id` up per
 * browser profile: the label finds the device again when the id doesn't.
 * Both empty means the system default.
 */
export interface DeviceChoice {
  id: string;
  label: string;
}

export interface CallSettings {
  microphone: DeviceChoice;
  speaker: DeviceChoice;
  camera: DeviceChoice;
  echo_cancellation: boolean;
  noise_suppression: boolean;
  auto_gain: boolean;
}

export const SYSTEM_DEFAULT: DeviceChoice = { id: "", label: "" };

export const DEFAULT_CALL_SETTINGS: CallSettings = {
  microphone: SYSTEM_DEFAULT,
  speaker: SYSTEM_DEFAULT,
  camera: SYSTEM_DEFAULT,
  echo_cancellation: true,
  noise_suppression: true,
  auto_gain: true,
};

/** Browser dev mode has no backend; keep the settings for the page's lifetime. */
let mockSettings = DEFAULT_CALL_SETTINGS;

export async function getCallSettings(): Promise<CallSettings> {
  return isTauri() ? invoke<CallSettings>("get_call_settings") : mockSettings;
}

export async function setCallSettings(settings: CallSettings): Promise<void> {
  if (isTauri()) return invoke<void>("set_call_settings", { settings });
  mockSettings = settings;
}
