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
import { audioConstraints, levelBar, levelMeter, useSpeaker, videoConstraints } from "../calls/devices.js";
import { DEFAULT_CALL_SETTINGS, getCallSettings } from "../calls/settings.js";
import { installWebRtcWorkarounds } from "../calls/webkitgtk.js";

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
const checksOutput = el<HTMLUListElement>("checks");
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
el<HTMLButtonElement>("report").addEventListener("click", () => {
  const checks = [...checksOutput.children].map((line) => line.textContent).join("\n");
  const report = `${checks}\n\n${statsOutput.textContent}\n\n${logOutput.textContent}`;
  navigator.clipboard.writeText(report).then(
    () => log("report copied"),
    () => getSelection()?.selectAllChildren(logOutput),
  );
});

log("location", location.href);
log("isSecureContext", window.isSecureContext);
log("typeof RTCPeerConnection", typeof RTCPeerConnection);
log("getUserMedia", typeof navigator.mediaDevices?.getUserMedia === "function");
log("getDisplayMedia", typeof navigator.mediaDevices?.getDisplayMedia === "function");
log("userAgent", navigator.userAgent);

installWebRtcWorkarounds();

let sdk: VDONinjaSDK | null = null;
let settings = DEFAULT_CALL_SETTINGS;
let camera: MediaStream | null = null;
let screen: MediaStream | null = null;
/** The video track the other side gets: a clone of the camera's, or the screen's. */
let sentVideo: MediaStreamTrack | null = null;
let audioContext: AudioContext | null = null;
let myLevel: (() => number) | null = null;
let theirLevel: (() => number) | null = null;
let statsTimer: number | undefined;
let levelTimer: number | undefined;

function describeTrack(track: MediaStreamTrack): string {
  return `${track.kind} "${track.label}" ${describe(track.getSettings())}`;
}

function play(video: HTMLVideoElement, what: string): void {
  video.play().catch((e) => log(`${what}: play() refused:`, e));
}

/** The peer's player, on the chosen speaker before it gets anything to play. */
const players = new Map<string, Promise<HTMLVideoElement>>();

function remoteVideo(uuid: string, streamID: string | null): Promise<HTMLVideoElement> {
  let player = players.get(uuid);
  if (!player) players.set(uuid, (player = makeRemoteVideo(uuid, streamID)));
  return player;
}

async function makeRemoteVideo(uuid: string, streamID: string | null): Promise<HTMLVideoElement> {
  const figure = document.createElement("figure");
  const video = document.createElement("video");
  video.autoplay = true;
  video.playsInline = true;
  video.controls = true;
  const caption = document.createElement("figcaption");
  caption.textContent = `remote ${streamID ?? ""} (${uuid})`;
  figure.append(video, caption);
  remoteVideos.append(figure);
  await useSpeaker(video, settings.speaker).catch((e) => log("speaker refused, using the default:", e));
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

interface Seen {
  sent: Record<string, boolean>;
  sentTo: Record<string, boolean>;
  received: Record<string, number>;
  linked: Record<string, boolean>;
}
let lastReceived: Record<string, number> = {};
/** When each level was last above silence. */
const heard = { mine: 0, theirs: 0 };

// One line per RTP stream, and the four checks drawn from them.
async function showStats(): Promise<void> {
  if (!sdk) return;
  const lines: string[] = [];
  const seen: Seen = { sent: {}, sentTo: {}, received: {}, linked: {} };
  for (const connections of sdk.connections.values()) {
    for (const role of ["publisher", "viewer"] as const) {
      const pc = (connections[role] as { pc?: RTCPeerConnection } | undefined)?.pc;
      if (!pc) continue;
      seen.linked[role] ||= pc.connectionState === "connected";
      lines.push(`${role}: ice=${pc.iceConnectionState} connection=${pc.connectionState}`);
      // WebKitGTK resolves with undefined when its GStreamer pipeline has failed.
      const report = (await pc.getStats()) as RTCStatsReport | undefined;
      if (!report) {
        lines.push("  no stats: the GStreamer pipeline is closed");
        continue;
      }
      report.forEach((stat) => {
        const codec = (report.get(stat.codecId) as { mimeType?: string } | undefined)?.mimeType ?? "?";
        if (stat.type === "outbound-rtp") {
          seen.sent[stat.kind] = stat.packetsSent > 0;
          const size = stat.kind === "video" ? ` ${stat.frameWidth}x${stat.frameHeight} ${stat.framesPerSecond} fps` : "";
          lines.push(`  out ${stat.kind} ${codec}:${size} ${stat.bytesSent} bytes, ${stat.packetsSent} packets`);
        } else if (stat.type === "remote-inbound-rtp") {
          // The other side acknowledges this stream, so it understands it.
          seen.sentTo[stat.kind] = stat.roundTripTime > 0;
          lines.push(`      ${stat.kind} acknowledged, ${stat.packetsLost} lost, ${Math.round(stat.roundTripTime * 1000)} ms`);
        } else if (stat.type === "inbound-rtp") {
          seen.received[stat.kind] = stat.kind === "video" ? stat.framesDecoded : stat.packetsReceived;
          lines.push(`  in  ${stat.kind} ${codec}: ${stat.bytesReceived} bytes, ${stat.packetsReceived} packets, ${stat.packetsLost} lost`);
        } else if (stat.type === "local-candidate" || stat.type === "remote-candidate") {
          lines.push(`  ${stat.type}: ${stat.candidateType} ${stat.protocol}`);
        }
      });
    }
  }
  statsOutput.textContent = lines.join("\n");
  showChecks(seen);
  lastReceived = seen.received;
}

function showChecks(seen: Seen): void {
  const now = performance.now();
  const flows = (kind: string): boolean => (seen.received[kind] ?? 0) > (lastReceived[kind] ?? 0);
  const outgoing = (kind: string): string => {
    if (!seen.linked.publisher) return "not connected to them yet";
    if (!seen.sent[kind]) return "nothing is being sent";
    return seen.sentTo[kind] ? "" : "sent, but their side does not confirm it";
  };
  const incoming = (kind: string): string => {
    if (!seen.linked.viewer) return "not connected to them yet";
    return flows(kind) ? "" : "nothing is arriving";
  };
  const recently = (when: number): boolean => now - when < 5000;
  const checks: [string, string][] = [
    ["Your picture reaches them", outgoing("video")],
    ["Your sound reaches them", outgoing("audio") || (recently(heard.mine) ? "" : "it arrives, but your microphone is silent")],
    ["Their picture arrives", incoming("video")],
    ["Their sound arrives", incoming("audio") || (recently(heard.theirs) ? "" : "it arrives, but it is silent")],
  ];
  checksOutput.replaceChildren(
    ...checks.map(([what, problem]) => {
      const line = document.createElement("li");
      line.className = problem ? "bad" : "ok";
      line.textContent = `${problem ? "✗" : "✓"} ${what}${problem ? `: ${problem}` : ""}`;
      return line;
    }),
  );
}

function showLevels(): void {
  const mine = myLevel?.() ?? 0;
  const theirs = theirLevel?.() ?? 0;
  if (mine > 0.05) heard.mine = performance.now();
  if (theirs > 0.05) heard.theirs = performance.now();
  el("my-level").textContent = levelBar(mine);
  el("their-level").textContent = levelBar(theirs);
}

/** The devices from Settings → Calls. A missing camera leaves a call with sound only. */
async function captureDevices(): Promise<MediaStream> {
  const media = navigator.mediaDevices;
  // Names, and so a saved device, can only be looked up once something is open.
  const probe = await media.getUserMedia({ audio: true });
  const devices = await media.enumerateDevices();
  probe.getTracks().forEach((t) => t.stop());
  for (const d of devices) if (d.label) log(`found ${d.kind}: ${d.label}`);
  const audio = audioConstraints(settings, devices);
  try {
    return await media.getUserMedia({ audio, video: videoConstraints(settings, devices) });
  } catch (e) {
    log("camera failed, sending sound only:", e);
    return media.getUserMedia({ audio });
  }
}

async function start(): Promise<void> {
  startButton.disabled = true;
  for (const input of [mineInput, theirsInput, passwordInput, verboseInput]) input.disabled = true;
  try {
    settings = await getCallSettings().catch((e) => {
      log("no saved devices, using the defaults:", e);
      return DEFAULT_CALL_SETTINGS;
    });
    camera = await captureDevices();
    for (const track of camera.getTracks()) log("local", describeTrack(track));
    log("speaker:", settings.speaker.label || "system default");
    audioContext = new AudioContext();
    void audioContext.resume();
    myLevel = levelMeter(audioContext, new MediaStream(camera.getAudioTracks()));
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
    sdk.on("track", async (e) => {
      const { track, streams, uuid, streamID } = e.detail;
      log(`remote track from ${streamID} (${uuid}):`, describeTrack(track));
      const video = await remoteVideo(uuid, streamID);
      // The peer's own stream when it names one, so audio and video stay in sync.
      const stream = streams?.[0] ?? (video.srcObject as MediaStream | null) ?? new MediaStream();
      if (!stream.getTracks().includes(track)) stream.addTrack(track);
      if (video.srcObject !== stream) video.srcObject = stream;
      if (track.kind === "audio" && audioContext) theirLevel = levelMeter(audioContext, new MediaStream([track]));
      play(video, `remote ${uuid}`);
    });

    await sdk.connect();
    // The SDK stops a track when it replaces it, so it gets a clone of the
    // camera's and `camera` keeps running for the swap back.
    sentVideo = camera.getVideoTracks()[0]?.clone() ?? null;
    const sent = new MediaStream([...(sentVideo ? [sentVideo] : []), ...camera.getAudioTracks()]);
    const published = await sdk.publish(sent, { streamID: mineInput.value });
    log("published", published);
    log("other side:", linkInput.value);
    view();

    statsTimer = window.setInterval(() => void showStats().catch((e) => log("stats failed:", e)), 2000);
    levelTimer = window.setInterval(showLevels, 100);
    viewButton.disabled = stopButton.disabled = false;
  } catch (e) {
    log("start failed:", e);
    await stop();
  }
}

// Screen capture, which on Wayland goes through the desktop portal. It works
// without a connection, as a local preview. While publishing, the screen takes
// the camera's place until the capture ends.
async function shareScreen(): Promise<void> {
  if (screen) return endScreen();
  try {
    screen = await navigator.mediaDevices.getDisplayMedia({ video: true });
    const [track] = screen.getVideoTracks();
    log("screen", describeTrack(track));
    // Fires when the portal or the compositor ends the capture, not on stop().
    track.addEventListener("ended", () => void endScreen());
    localVideo.srcObject = screen;
    play(localVideo, "screen preview");
    screenButton.textContent = "Stop sharing";
    await sendVideo(track.clone());
  } catch (e) {
    log("screen share failed:", e);
    await endScreen();
  }
}

async function endScreen(): Promise<void> {
  if (!screen) return;
  for (const track of screen.getTracks()) track.stop();
  screen = null;
  screenButton.textContent = "Share screen";
  localVideo.srcObject = camera;
  if (camera) play(localVideo, "local preview");
  log("screen capture ended");
  const track = camera?.getVideoTracks()[0];
  if (track) await sendVideo(track.clone()).catch((e) => log("restoring the camera failed:", e));
}

/** Put `track` in the call in place of the video being sent, which stops. */
async function sendVideo(track: MediaStreamTrack): Promise<void> {
  if (!sdk || !sentVideo) return track.stop();
  await sdk.replaceTrack(sentVideo, track);
  sentVideo = track;
}

async function stop(): Promise<void> {
  window.clearInterval(statsTimer);
  window.clearInterval(levelTimer);
  await sdk?.disconnect().catch((e) => log("disconnect failed:", e));
  sdk = null;
  for (const track of camera?.getTracks() ?? []) track.stop();
  camera = null;
  sentVideo?.stop();
  sentVideo = null;
  myLevel = theirLevel = null;
  void audioContext?.close();
  audioContext = null;
  players.clear();
  lastReceived = {};
  showLevels();
  checksOutput.replaceChildren();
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
