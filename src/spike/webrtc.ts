// WebRTC spike page: fork-only and throwaway (PATCHES.md, src-tauri/src/calls.rs).
//
// Publishes this webview's camera and microphone under one stream ID and views
// another, through the VDO.Ninja SDK, so a browser on vdo.ninja can be the other
// side. No Matrix, no call UI, and nothing here is imported by the app.
//
// The package's README shows require(). Its exports map sends a bare import to
// the Node build under Node's conditions (Vitest), and that build throws without
// a native WebRTC module, so this names the browser entry. That file is
// CommonJS/UMD (`module.exports = VDONinjaSDK`) and its typings declare the
// class as the default export, which is what Vite's CommonJS interop yields.
import VDONinjaSDK from "@vdoninja/sdk/browser";

const el = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const mineInput = el<HTMLInputElement>("mine");
const theirsInput = el<HTMLInputElement>("theirs");
const passwordInput = el<HTMLInputElement>("password");
const verboseInput = el<HTMLInputElement>("verbose");
const linkInput = el<HTMLInputElement>("link");
const startButton = el<HTMLButtonElement>("start");
const viewButton = el<HTMLButtonElement>("view");
const screenButton = el<HTMLButtonElement>("screen");
const stopButton = el<HTMLButtonElement>("stop");
const localVideo = el<HTMLVideoElement>("local");
const remoteVideos = el<HTMLDivElement>("remote");
const statsOutput = el<HTMLPreElement>("stats");
const logOutput = el<HTMLPreElement>("log");

function describe(value: unknown): string {
  if (value instanceof Error) return `${value.name}: ${value.message}`;
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    return String(value);
  }
}

function log(...parts: unknown[]): void {
  const now = new Date();
  const time = `${now.toTimeString().slice(0, 8)}.${String(now.getMilliseconds()).padStart(3, "0")}`;
  logOutput.append(`${time}  ${parts.map(describe).join(" ")}\n`);
  logOutput.scrollTop = logOutput.scrollHeight;
}

// The SDK and WebKit report through the console, which a build without the Web
// Inspector can't show. Copy it into the page.
for (const level of ["log", "warn", "error"] as const) {
  const original = console[level].bind(console);
  console[level] = (...args: unknown[]) => {
    original(...args);
    log(`[console.${level}]`, ...args);
  };
}
window.addEventListener("error", (e) => log("[error]", e.message));
window.addEventListener("unhandledrejection", (e) => log("[unhandled rejection]", e.reason));

// Stream IDs: VDO.Ninja accepts letters, digits and underscores.
function randomId(): string {
  const alphabet = "abcdefghijklmnopqrstuvwxyz0123456789";
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return "quark_" + Array.from(bytes, (b) => alphabet[b % alphabet.length]).join("");
}

function updateLink(): void {
  const params = new URLSearchParams({ push: theirsInput.value, view: mineInput.value });
  if (passwordInput.value) params.set("password", passwordInput.value);
  linkInput.value = `https://vdo.ninja/?${params}`;
}

mineInput.value = randomId();
theirsInput.value = randomId();
updateLink();
for (const input of [mineInput, theirsInput, passwordInput]) {
  input.addEventListener("input", updateLink);
}
linkInput.addEventListener("focus", () => linkInput.select());
el<HTMLButtonElement>("copy").addEventListener("click", () => {
  navigator.clipboard.writeText(linkInput.value).then(
    () => log("link copied"),
    // No clipboard permission in this webview: select it for Ctrl+C.
    () => linkInput.focus(),
  );
});

log("location", location.href);
log("isSecureContext", window.isSecureContext);
log("typeof RTCPeerConnection", typeof RTCPeerConnection);
log("getUserMedia", typeof navigator.mediaDevices?.getUserMedia === "function");
log("getDisplayMedia", typeof navigator.mediaDevices?.getDisplayMedia === "function");
log("userAgent", navigator.userAgent);

// Two workarounds for WebKitGTK 2.54.3 that the SDK has no options for:
//
// - Its webrtcbin doesn't implement "balanced", WebRTC's default bundle policy,
//   and falls back to one transport per track. A browser puts them all on one,
//   so only the first track connects.
// - It offers ICE candidates over TCP but receives nothing on them. ICE then
//   connects, DTLS never does, and which of TCP and UDP wins is a race. Keep the
//   TCP candidates from the SDK, so the other side only learns the UDP ones.
if (typeof RTCPeerConnection === "function") {
  window.RTCPeerConnection = class extends RTCPeerConnection {
    constructor(configuration?: RTCConfiguration) {
      super({ ...configuration, bundlePolicy: "max-bundle" });
      // First listener on the connection, so it runs before the SDK's.
      this.addEventListener("icecandidate", (e) => {
        if (/ tcp /i.test(e.candidate?.candidate ?? "")) e.stopImmediatePropagation();
      });
    }
  };
}

let sdk: VDONinjaSDK | null = null;
let camera: MediaStream | null = null;
let screen: MediaStream | null = null;
/** The screen track has the camera's place in the published stream. */
let screenPublished = false;
let statsTimer: number | undefined;

function describeTrack(track: MediaStreamTrack): string {
  return `${track.kind} "${track.label}" ${describe(track.getSettings())}`;
}

function play(video: HTMLVideoElement, what: string): void {
  video.play().catch((e) => log(`${what}: play() refused:`, e));
}

function remoteVideo(uuid: string, streamID: string | null): HTMLVideoElement {
  const id = `remote-${uuid}`;
  const existing = document.getElementById(id);
  if (existing) return existing as HTMLVideoElement;
  const figure = document.createElement("figure");
  const video = document.createElement("video");
  video.id = id;
  video.autoplay = true;
  video.playsInline = true;
  video.controls = true;
  const caption = document.createElement("figcaption");
  caption.textContent = `remote ${streamID ?? ""} (${uuid})`;
  figure.append(video, caption);
  remoteVideos.append(figure);
  return video;
}

function view(): void {
  if (!sdk) return;
  const theirs = theirsInput.value;
  log("view", theirs);
  // Resolves with null after 15 s if nobody publishes that ID yet, and the SDK
  // then waits 15 minutes before asking again, so ask again here. "View again"
  // does the same by hand.
  const asked = sdk;
  sdk.view(theirs).then(
    (pc) => {
      if (pc) return log(`viewing ${theirs}`);
      if (sdk !== asked) return;
      log(`${theirs} is not live yet: open the link. Trying again`);
      view();
    },
    (e) => log("view failed:", e),
  );
}

// One line per RTP stream, so it shows whether audio and video flow each way.
async function showStats(): Promise<void> {
  if (!sdk) return;
  const lines: string[] = [];
  for (const [uuid, connections] of sdk.connections) {
    for (const role of ["publisher", "viewer"] as const) {
      const pc = (connections[role] as { pc?: RTCPeerConnection } | undefined)?.pc;
      if (!pc) continue;
      lines.push(`${role} ${uuid}: ice=${pc.iceConnectionState} connection=${pc.connectionState}`);
      // WebKitGTK resolves with undefined when its GStreamer pipeline has failed.
      const report = (await pc.getStats()) as RTCStatsReport | undefined;
      if (!report) {
        lines.push("  no stats: the GStreamer pipeline is closed");
        continue;
      }
      report.forEach((stat) => {
        if (stat.type === "outbound-rtp") {
          lines.push(`  out ${stat.kind}: ${stat.bytesSent} bytes, ${stat.packetsSent} packets`);
        } else if (stat.type === "inbound-rtp") {
          lines.push(
            `  in  ${stat.kind}: ${stat.bytesReceived} bytes, ${stat.packetsReceived} packets, ${stat.packetsLost} lost`,
          );
        }
      });
    }
  }
  statsOutput.textContent = lines.join("\n");
}

async function start(): Promise<void> {
  startButton.disabled = true;
  for (const input of [mineInput, theirsInput, passwordInput, verboseInput]) input.disabled = true;
  try {
    camera = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true },
      video: true,
    });
    for (const track of camera.getTracks()) log("local", describeTrack(track));
    localVideo.srcObject = camera;
    play(localVideo, "local preview");

    // The salt has to be given: left out, the SDK derives it from this page's
    // hostname ("localhost"), and its stream hashes then match nothing on vdo.ninja.
    sdk = new VDONinjaSDK({
      salt: "vdo.ninja",
      debug: verboseInput.checked,
      // Any TURN server can crash the web process in WebKitGTK 2.54.3: it hands
      // librice two TURN sockets per network interface and claims as many TURN
      // configs (webkitGstWebRTCIceStreamGatherCandidates), so librice reads past
      // the end of the configs. The browser on the other side still has its TURN.
      turnServers: false,
      ...(passwordInput.value ? { password: passwordInput.value } : {}),
    });

    for (const name of [
      "connected",
      "disconnected",
      "reconnecting",
      "reconnected",
      "reconnectFailed",
      "peerConnected",
      "peerDisconnected",
      "dataChannelOpen",
      "dataChannelClose",
    ]) {
      sdk.on(name, (e) => {
        const { connection: _, ...detail } = ((e as CustomEvent).detail ?? {}) as Record<string, unknown>;
        log(`sdk ${name}`, detail);
      });
    }
    sdk.on("track", (e) => {
      const { track, streams, uuid, streamID } = e.detail;
      log(`remote track from ${streamID} (${uuid}):`, describeTrack(track));
      const video = remoteVideo(uuid, streamID);
      // The peer's own stream when it names one, so audio and video stay in sync.
      const stream = streams?.[0] ?? (video.srcObject as MediaStream | null) ?? new MediaStream();
      if (!stream.getTracks().includes(track)) stream.addTrack(track);
      if (video.srcObject !== stream) video.srcObject = stream;
      play(video, `remote ${uuid}`);
    });

    await sdk.connect();
    // A stream of its own: replaceTrack() edits the stream it was given, and
    // `camera` has to keep the camera track for the swap back.
    const published = await sdk.publish(new MediaStream(camera.getTracks()), {
      streamID: mineInput.value,
    });
    log("published", published);
    log("other side:", linkInput.value);
    view();

    statsTimer = window.setInterval(() => void showStats().catch((e) => log("stats failed:", e)), 2000);
    viewButton.disabled = stopButton.disabled = false;
  } catch (e) {
    log("start failed:", e);
    await stop();
  }
}

// Screen capture, which on Wayland goes through the desktop portal. It works
// without a connection, as a local preview. While publishing, the screen takes
// the camera's place in the published stream until the capture ends.
async function shareScreen(): Promise<void> {
  if (screen) return endScreen();
  try {
    screen = await navigator.mediaDevices.getDisplayMedia({ video: true });
    const [screenTrack] = screen.getVideoTracks();
    log("screen", describeTrack(screenTrack));
    // Fires when the portal or the compositor ends the capture, not on stop().
    screenTrack.addEventListener("ended", () => void endScreen());
    localVideo.srcObject = screen;
    play(localVideo, "screen preview");
    screenButton.textContent = "Stop sharing";
    const cameraTrack = camera?.getVideoTracks()[0];
    if (sdk && cameraTrack) {
      await sdk.replaceTrack(cameraTrack, screenTrack);
      screenPublished = true;
    }
  } catch (e) {
    log("screen share failed:", e);
    await endScreen();
  }
}

async function endScreen(): Promise<void> {
  if (!screen) return;
  const [screenTrack] = screen.getVideoTracks();
  for (const track of screen.getTracks()) track.stop();
  screen = null;
  screenButton.textContent = "Share screen";
  localVideo.srcObject = camera;
  log("screen capture ended");
  const cameraTrack = camera?.getVideoTracks()[0];
  if (sdk && cameraTrack && screenPublished) {
    // WebKitGTK 2.54.3 sends no more video after this second swap, whether or not
    // the screen track is stopped first. It reports no error.
    await sdk.replaceTrack(screenTrack, cameraTrack).catch((e) => log("restoring the camera failed:", e));
    log("known WebKitGTK bug: the other side's picture freezes here");
  }
  screenPublished = false;
}

async function stop(): Promise<void> {
  window.clearInterval(statsTimer);
  await sdk?.disconnect().catch((e) => log("disconnect failed:", e));
  sdk = null;
  for (const track of camera?.getTracks() ?? []) track.stop();
  camera = null;
  await endScreen();
  localVideo.srcObject = null;
  remoteVideos.replaceChildren();
  statsOutput.textContent = "";
  viewButton.disabled = stopButton.disabled = true;
  startButton.disabled = false;
  for (const input of [mineInput, theirsInput, passwordInput, verboseInput]) input.disabled = false;
  log("stopped");
}

startButton.addEventListener("click", () => void start());
viewButton.addEventListener("click", view);
screenButton.addEventListener("click", () => void shareScreen());
stopButton.addEventListener("click", () => void stop());
