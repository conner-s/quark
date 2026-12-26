// The test call, for finding out what is wrong with calls: fork-only (PATCHES.md,
// src-tauri/src/calls.rs).
//
// Publishes this webview's camera and microphone under one stream ID and views
// another, through the VDO.Ninja SDK, so a browser on vdo.ninja can be the other
// side. It draws the call with the pieces real calls will use (src/calls/panel.ts).
// No Matrix, and nothing here is imported by the app.
//
// The package's README shows require(). Its exports map sends a bare import to
// the Node build under Node's conditions (Vitest), and that build throws without
// a native WebRTC module, so this names the browser entry. That file is
// CommonJS/UMD (`module.exports = VDONinjaSDK`) and its typings declare the
// class as the default export, which is what Vite's CommonJS interop yields.
import VDONinjaSDK from "@vdoninja/sdk/browser";
import { audioConstraints, cameraProblem, levelBar, levelMeter, useSpeaker, videoConstraints } from "../calls/devices.js";
import { DEFAULT_CALL_SETTINGS, getCallSettings } from "../calls/settings.js";
import { callButton, CallTile } from "../calls/panel.js";
import { installWebRtcWorkarounds, showCapture } from "../calls/webkitgtk.js";
import { getAppConfig, loadTheme } from "../ipc/index.js";
import { builtinTheme } from "../theme/builtins.js";
import { applyTheme } from "../theme/loader.js";

const el = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const mineInput = el<HTMLInputElement>("mine");
const theirsInput = el<HTMLInputElement>("theirs");
const passwordInput = el<HTMLInputElement>("password");
const verboseInput = el<HTMLInputElement>("verbose");
const linkInput = el<HTMLInputElement>("link");
const page = el("page");
const panel = el("panel");
const stage = el("stage");
const welcome = el("welcome");
const waiting = el("waiting");
const stateOutput = el("state");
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
/** Copy, and say so on the button. If the webview refuses, select the text for Ctrl+C. */
function copy(button: HTMLButtonElement, text: string, select: () => void): void {
  const label = button.textContent;
  navigator.clipboard.writeText(text).then(() => {
    button.textContent = "[copied]";
    window.setTimeout(() => (button.textContent = label), 1500);
  }, select);
}
el<HTMLButtonElement>("copy").addEventListener("click", (e) =>
  copy(e.currentTarget as HTMLButtonElement, linkInput.value, () => linkInput.focus()),
);
el<HTMLButtonElement>("report").addEventListener("click", (e) => {
  const checks = [...checksOutput.children].map((line) => line.textContent).join("\n");
  const report = `${checks}\n\n${statsOutput.textContent}\n\n${logOutput.textContent}`;
  copy(e.currentTarget as HTMLButtonElement, report, () => getSelection()?.selectAllChildren(logOutput));
});

log("location", location.href);
log("isSecureContext", window.isSecureContext);
log("typeof RTCPeerConnection", typeof RTCPeerConnection);
log("getUserMedia", typeof navigator.mediaDevices?.getUserMedia === "function");
log("getDisplayMedia", typeof navigator.mediaDevices?.getDisplayMedia === "function");
log("userAgent", navigator.userAgent);

installWebRtcWorkarounds();

// The theme from Quark's settings.
getAppConfig()
  .then(async ({ general }) => {
    if (general.icon_radius) document.documentElement.style.setProperty("--icon-radius", general.icon_radius);
    applyTheme(builtinTheme(general.theme) ?? (await loadTheme(general.theme)));
  })
  .catch((e) => log("theme not loaded, using the default:", e));

let sdk: VDONinjaSDK | null = null;
let settings = DEFAULT_CALL_SETTINGS;
let camera: MediaStream | null = null;
let screen: MediaStream | null = null;
/** Why there is no camera in this call, if there isn't. */
let noCamera = "";
/** The video track the other side gets: a clone of the camera's, or the screen's. */
let sentVideo: MediaStreamTrack | null = null;
let audioContext: AudioContext | null = null;
let myLevel: (() => number) | null = null;
let theirLevel: (() => number) | null = null;
/** When the other side was first connected, for the call's clock. */
let connectedAt: number | null = null;
/** When a connection to them was first tried. */
let triedAt: number | null = null;
let statsTimer: number | undefined;
let levelTimer: number | undefined;

function describeTrack(track: MediaStreamTrack): string {
  return `${track.kind} "${track.label}" ${describe(track.getSettings())}`;
}

function play(video: HTMLVideoElement, what: string): void {
  video.play().catch((e) => log(`${what}: play() refused:`, e));
}

/** The people on the other side, by the SDK's id for their connection. */
interface Peer {
  tile: CallTile;
  /** Settles once its sound goes to the chosen speaker, which has to come before the stream. */
  ready: Promise<void>;
}
const peers = new Map<string, Peer>();
let me: CallTile | null = null;

function peerFor(uuid: string): Peer {
  let peer = peers.get(uuid);
  if (!peer) {
    const tile = new CallTile("them");
    tile.video.addEventListener("resize", () => (tile.picture = tile.video.videoWidth > 0));
    const ready = useSpeaker(tile.video, settings.speaker).catch((e) =>
      log("speaker refused, using the default:", e),
    );
    peers.set(uuid, (peer = { tile, ready }));
    lastArrivalAt = performance.now();
    showStage();
  }
  return peer;
}

/** Follow each peer's connection: say when it drops, and take the tile away once it is gone. */
function followPeers(): void {
  for (const [uuid, { tile }] of peers) {
    const pc = (sdk?.connections.get(uuid)?.viewer as { pc?: RTCPeerConnection } | undefined)?.pc;
    if (!pc || pc.connectionState === "closed") {
      log(`${uuid} left`);
      tile.video.srcObject = null;
      peers.delete(uuid);
      theirLevel = null;
      askToOpen("They left the call. Open the link there again, then look again.", true);
      showStage();
      continue;
    }
    const lost = pc.connectionState === "disconnected" || pc.connectionState === "failed";
    // A page that closes without a goodbye stays "connected" for a while.
    const silent = performance.now() - lastArrivalAt > 5000;
    tile.trouble = lost || silent;
    tile.note(...(lost ? ["Reconnecting…"] : silent ? ["Nothing is arriving from them."] : []));
  }
}

function askToOpen(text: string, again = false): void {
  el("waiting-text").textContent = text;
  el("view").hidden = !again;
}

/** Everyone in the call, or what to do next. */
function showStage(): void {
  welcome.hidden = !!me;
  waiting.hidden = !camera || peers.size > 0;
  stage.replaceChildren(welcome, waiting, ...[...peers.values()].map((p) => p.tile.element), ...(me ? [me.element] : []));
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
/** When something last came from the other side, or they joined. */
let lastArrivalAt = 0;
/** When each level was last above silence. */
const heard = { mine: 0, theirs: 0 };
const talked = { mine: -Infinity, theirs: -Infinity };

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
  if (Object.entries(seen.received).some(([kind, n]) => n > (lastReceived[kind] ?? 0))) lastArrivalAt = performance.now();
  followPeers();
  if (!Object.keys(seen.linked).length) triedAt = null;
  else triedAt ??= Date.now();
  if (!seen.linked.publisher && !seen.linked.viewer) connectedAt = null;
  else connectedAt ??= Date.now();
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
  const problems: Record<CheckName, string> = {
    myPicture: outgoing("video"),
    mySound: outgoing("audio") || (recently(heard.mine) ? "" : "it arrives, but your microphone is silent"),
    theirPicture: incoming("video"),
    theirSound: incoming("audio") || (recently(heard.theirs) ? "" : "it arrives, but it is silent"),
  };
  // Connecting takes a few seconds, so nothing is wrong yet.
  const early = triedAt === null || Date.now() - triedAt < 8000;
  for (const name of Object.keys(CHECKS) as CheckName[]) {
    if (!problems[name]) check(name, "ok");
    else if (early) check(name, "off", triedAt === null ? "" : "checking…");
    else check(name, "bad", problems[name]);
  }
  if (noCamera && !screen) check("myPicture", "bad", noCamera);
  // Your own doing, so not a fault.
  if (isOff("audio")) check("mySound", "off", "you are muted");
  if (isOff("video") && !screen) check("myPicture", "off", "your camera is off");
}

const CHECKS = {
  myPicture: "Your picture reaches them",
  mySound: "Your sound reaches them",
  theirPicture: "Their picture arrives",
  theirSound: "Their sound arrives",
};
type CheckName = keyof typeof CHECKS;
const MARKS = { ok: "✓", bad: "✗", off: "–" };

const checkRows = new Map(
  (Object.keys(CHECKS) as CheckName[]).map((name) => {
    const row = document.createElement("li");
    const [mark, text, level] = ["mark", "text", "level"].map((part) => {
      const span = document.createElement("span");
      span.className = `test-call__${part}`;
      return span;
    });
    if (name === "mySound") level.id = "my-level";
    if (name === "theirSound") level.id = "their-level";
    row.append(mark, " ", text, " ", level);
    checksOutput.append(row);
    return [name, { row, mark, text }];
  }),
);

function check(name: CheckName, result: keyof typeof MARKS, detail = ""): void {
  const { row, mark, text } = checkRows.get(name)!;
  row.className = `test-call__check--${result}`;
  mark.textContent = MARKS[result];
  text.textContent = CHECKS[name] + (detail && `: ${detail}`);
}

function clearChecks(): void {
  for (const name of Object.keys(CHECKS) as CheckName[]) check(name, "off");
}

/** Whether you turned your microphone or camera off. */
function isOff(kind: "audio" | "video"): boolean {
  return camera?.getTracks().some((t) => t.kind === kind && !t.enabled) ?? false;
}

function showLevels(): void {
  const mine = myLevel?.() ?? 0;
  const theirs = theirLevel?.() ?? 0;
  if (mine > 0.05) heard.mine = performance.now();
  if (theirs > 0.05) heard.theirs = performance.now();
  el("my-level").textContent = levelBar(mine);
  el("their-level").textContent = levelBar(theirs);
  // About as loud as talking, and a breath doesn't end it.
  const now = performance.now();
  if (mine > 0.4) talked.mine = now;
  if (theirs > 0.4) talked.theirs = now;
  if (me) me.speaking = now - talked.mine < 600;
  for (const { tile } of peers.values()) tile.speaking = now - talked.theirs < 600;
  showState();
}

function showState(): void {
  const seconds = connectedAt === null ? null : Math.floor((Date.now() - connectedAt) / 1000);
  const clock = seconds === null ? "" : `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
  const text = clock ? (peers.size ? "connected" : "they left or have not joined yet") : sdk ? "waiting for the other side" : "";
  if (stateOutput.textContent === clock + text) return;
  const time = document.createElement("b");
  time.textContent = clock;
  stateOutput.replaceChildren(...(clock ? [time] : []), text);
}

/** The devices from Settings → Calls. A missing camera leaves a call with sound only. */
async function captureDevices(): Promise<MediaStream> {
  noCamera = "";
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
    noCamera = cameraProblem(e);
    return media.getUserMedia({ audio });
  }
}

const startButton = el<HTMLButtonElement>("start");
/** From pressing start until the call is left. */
let starting = false;

async function start(): Promise<void> {
  if (starting) return;
  starting = true;
  startButton.textContent = "[starting…]";
  startButton.disabled = true;
  for (const input of [mineInput, theirsInput, passwordInput, verboseInput]) input.disabled = true;
  try {
    settings = await getCallSettings().catch((e) => {
      log("no saved devices, using the defaults:", e);
      return DEFAULT_CALL_SETTINGS;
    });
    me = new CallTile("you");
    me.video.muted = true;
    me.note("Opening your microphone and camera. If your desktop asks, allow it.");
    showStage();
    camera = await captureDevices();
    for (const track of camera.getTracks()) log("local", describeTrack(track));
    log("speaker:", settings.speaker.label || "system default");
    audioContext = new AudioContext();
    void audioContext.resume();
    myLevel = levelMeter(audioContext, new MediaStream(camera.getAudioTracks()));
    me.note();
    askToOpen("Open this link on the other device, and allow its camera and microphone.");
    showStage();
    showMe();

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
      const { tile, ready } = peerFor(uuid);
      const { video } = tile;
      await ready;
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
    for (const { element } of inCall) element.disabled = false;
  } catch (e) {
    log("start failed:", e);
    await stop();
  }
}

/** Your own tile and the buttons, from what is being sent. */
function showMe(): void {
  const muted = isOff("audio");
  const cameraOff = isOff("video");
  muteButton.set(muted ? "micOff" : "mic", muted ? "unmute" : "mute", muted ? "off" : "");
  cameraButton.set(cameraOff ? "cameraOff" : "camera", cameraOff ? "camera off" : "camera", cameraOff ? "off" : "");
  shareButton.set("screen", screen ? "stop sharing" : "share", screen ? "on" : "");
  if (!me) return;
  me.muted = muted;
  const source = screen ?? camera;
  if (me.video.srcObject !== source) {
    me.video.classList.toggle("call-tile__video--screen", !!screen);
    me.video.classList.toggle("call-tile__video--mirror", !screen);
    if (source) showCapture(me.video, source).catch((e) => log("own picture: play() refused:", e));
  }
  me.picture = !!screen || (!cameraOff && !!camera?.getVideoTracks().length);
}

function toggle(kind: "audio" | "video"): void {
  const on = isOff(kind);
  for (const track of camera?.getTracks() ?? []) if (track.kind === kind) track.enabled = on;
  if (kind === "video" && sentVideo && !screen) sentVideo.enabled = on;
  log(`${kind === "audio" ? "microphone" : "camera"} ${on ? "on" : "off"}`);
  showMe();
}

// Screen capture, which on Wayland goes through the desktop portal. The screen
// takes the camera's place until the capture ends.
async function shareScreen(): Promise<void> {
  if (screen) return endScreen();
  try {
    screen = await navigator.mediaDevices.getDisplayMedia({ video: true });
    const [track] = screen.getVideoTracks();
    log("screen", describeTrack(track));
    // Fires when the portal or the compositor ends the capture, not on stop().
    track.addEventListener("ended", () => void endScreen());
    showMe();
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
  showMe();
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
  await endScreen();
  for (const { tile } of peers.values()) tile.video.srcObject = null;
  peers.clear();
  if (me) me.video.srcObject = null;
  me = null;
  connectedAt = triedAt = null;
  lastReceived = {};
  showStage();
  showMe();
  showLevels();
  clearChecks();
  statsOutput.textContent = "";
  for (const { element } of inCall) element.disabled = true;
  starting = false;
  startButton.textContent = "[start test call]";
  startButton.disabled = false;
  for (const input of [mineInput, theirsInput, passwordInput, verboseInput]) input.disabled = false;
  log("stopped");
}

// ── Buttons and keys ────────────────────────────────────────────────────────

const muteButton = callButton("mic", "mute", "gm", () => toggle("audio"));
const cameraButton = callButton("camera", "camera", "gv", () => toggle("video"));
const shareButton = callButton("screen", "share", "gs", () => void shareScreen());
const layoutButton = callButton("layout", "layout", "gl", () => setBeside(!wantsBeside));
const leaveButton = callButton("leave", "leave", "gq", () => void stop());
leaveButton.element.classList.add("call-bar__btn--leave");
/** What only works in a call. */
const inCall = [muteButton, cameraButton, shareButton, leaveButton];
el("bar").append(...[muteButton, cameraButton, shareButton, layoutButton, leaveButton].map((b) => b.element));

const LAYOUT_KEY = "test-call-beside";
let wantsBeside = localStorage.getItem(LAYOUT_KEY) === "true";
const roomForBeside = window.matchMedia("(min-width: 760px)");

/** The call above the results or beside them; above when a column would not fit. */
function setBeside(beside: boolean): void {
  wantsBeside = beside;
  localStorage.setItem(LAYOUT_KEY, String(beside));
  const applied = beside && roomForBeside.matches;
  page.classList.toggle("test-call--beside", applied);
  panel.classList.toggle("call-panel--side", applied);
}
roomForBeside.addEventListener("change", () => setBeside(wantsBeside));

startButton.addEventListener("click", () => void start());
el("view").addEventListener("click", view);

const KEYS = new Map([
  ["c", startButton],
  ["m", muteButton.element],
  ["v", cameraButton.element],
  ["s", shareButton.element],
  ["l", layoutButton.element],
  ["q", leaveButton.element],
]);
/** When g was pressed: the first key of each pair. */
let prefixAt = -Infinity;
document.addEventListener("keydown", (e) => {
  if (e.ctrlKey || e.altKey || e.metaKey || e.repeat || (e.target as Element).matches("input:not([type=checkbox])")) return;
  const second = performance.now() - prefixAt < 1000;
  prefixAt = !second && e.key === "g" ? performance.now() : -Infinity;
  if (second) KEYS.get(e.key)?.click();
});

for (const { element } of inCall) element.disabled = true;
setBeside(wantsBeside);
clearChecks();
showLevels();
