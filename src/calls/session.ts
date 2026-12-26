// The media side of a call: everyone in its VDO.Ninja room, through the SDK.
// Knows streams, not Matrix users; `controller.ts` puts the two together.
//
// The SDK's exports map sends a bare import to its Node build under Node's
// conditions (Vitest), which throws without a native WebRTC module, so this names
// the browser entry.

import VDONinjaSDK from "@vdoninja/sdk/browser";
import { levelMeter, useSpeaker } from "./devices.js";
import type { LocalMedia } from "./media.js";
import type { CallAccess } from "./rooms.js";
import type { CallSettings } from "./settings.js";

/** Someone else's stream in the call. */
export interface Peer {
  streamId: string;
  /** Plays their sound too, so it has to stay in the page. */
  video: HTMLVideoElement;
  state: "connecting" | "live" | "lost";
  since: number;
  /** The name they gave: a guest's, typed on vdo.ninja. Proves nothing. */
  label: string;
  /** Null until they say so themselves; then their room entry is older news. */
  muted: boolean | null;
  camera: boolean | null;
  /** Whether their picture is a screen. Only people in Quark say. */
  screen: boolean;
  speaking: boolean;
}

interface Connection {
  peer: Peer;
  uuid: string | null;
  /** Settles once their sound goes to the chosen speaker, which has to come before the stream. */
  ready: Promise<void>;
  level: (() => number) | null;
  talkedAt: number;
  received: number;
  receivedAt: number;
}

/** Quark's own message between the people in a call. */
interface Flags {
  muted: boolean;
  /** Whether there is a picture: their camera or a screen. */
  camera: boolean;
  screen: boolean;
}

/** About as loud as talking. */
const TALKING = 0.4;
/** How long a pause for breath lasts. */
const BREATH_MS = 600;
/** Sound and picture both arrive all the time, so a gap this long is a fault. */
const SILENCE_MS = 6000;

function readFlags(data: unknown): Flags | null {
  const flags = (data as { quark_call?: Partial<Flags> } | null)?.quark_call;
  return typeof flags?.muted === "boolean" && typeof flags.camera === "boolean"
    ? { muted: flags.muted, camera: flags.camera, screen: flags.screen === true }
    : null;
}

export class CallSession {
  /** Someone came, left or changed. */
  onChange: (() => void) | null = null;
  /** The level meters were read. */
  onLevels: (() => void) | null = null;
  speaking = false;

  private readonly _sdk: VDONinjaSDK;
  private readonly _connections = new Map<string, Connection>();
  private readonly _audio = new AudioContext();
  private readonly _timers: number[] = [];
  private readonly _ownLevel: () => number;
  private _ownTalkedAt = -Infinity;
  /** Streams that belong to someone the room says is in the call. */
  private _expected = new Set<string>();
  private _closed = false;

  constructor(
    private readonly _access: CallAccess,
    private readonly _streamId: string,
    private readonly _media: LocalMedia,
    private readonly _settings: CallSettings,
  ) {
    void this._audio.resume();
    this._ownLevel = levelMeter(this._audio, _media.microphone);
    this._sdk = new VDONinjaSDK({
      // Left out, the SDK derives it from this page's hostname, and its stream
      // hashes then match nothing on vdo.ninja.
      salt: "vdo.ninja",
      password: _access.password,
      // Any TURN server can crash WebKitGTK's web process (PATCHES.md). A
      // browser on the other side still has its own.
      turnServers: false,
    });
  }

  get peers(): Peer[] {
    return [...this._connections.values()].map((c) => c.peer);
  }

  async start(name: string): Promise<void> {
    const sdk = this._sdk;
    sdk.on("track", (e) => void this._onTrack(e.detail));
    sdk.on("peerInfo", ({ detail }) => {
      const label = detail.info.label;
      const peer = this._byStream(detail.streamID);
      if (peer && typeof label === "string") peer.peer.label = label.slice(0, 40);
      this.onChange?.();
    });
    sdk.on("dataChannelOpen", ({ detail }) => this._tell(detail.uuid));
    sdk.on("dataReceived", ({ detail }) => {
      const flags = readFlags(detail.data);
      const connection = [...this._connections.values()].find((c) => c.uuid === detail.uuid);
      if (!flags || !connection) return;
      Object.assign(connection.peer, flags);
      this.onChange?.();
    });
    // vdo.ninja's page says when its camera goes off.
    sdk.on("remoteVideoMuteState", (e) => {
      const { streamID, muted } = (e as CustomEvent<{ streamID: string | null; muted: boolean }>).detail;
      const connection = this._byStream(streamID);
      // Quark sends a still instead, and says it in its own message.
      if (!connection || connection.peer.muted !== null) return;
      connection.peer.camera = !muted;
      this.onChange?.();
    });
    sdk.on("listing", (e) => {
      const { list } = (e as CustomEvent<{ list?: unknown[] }>).detail;
      for (const item of list ?? []) {
        this._see(typeof item === "string" ? item : (item as { streamID?: string } | null)?.streamID);
      }
    });
    sdk.on("videoaddedtoroom", (e) => this._see((e as CustomEvent<{ streamID?: string | null }>).detail.streamID));

    await sdk.connect();
    this._media.onSwap = (from, to) => sdk.replaceTrack(from, to);
    await sdk.joinRoom({ room: this._access.room, password: this._access.password });
    await sdk.publish(this._media.outgoing, { streamID: this._streamId, label: name });
    this._timers.push(
      window.setInterval(() => this._readLevels(), 150),
      window.setInterval(() => void this._follow(), 2000),
    );
    for (const id of this._expected) this._see(id);
  }

  /** The streams of the people the room says are in the call. */
  expect(streamIds: string[]): void {
    const left = [...this._expected].filter((id) => !streamIds.includes(id));
    this._expected = new Set(streamIds);
    // Said goodbye in the room: nothing to reconnect to.
    for (const id of left) {
      const connection = this._connections.get(id);
      if (connection && connection.peer.state !== "live") this._forget(connection);
    }
    if (this._sdk.state.connected) for (const id of streamIds) this._see(id);
  }

  /** Tell the others in Quark that your microphone or camera went on or off. */
  tellFlags(): void {
    this._tell();
  }

  async close(): Promise<void> {
    this._closed = true;
    for (const timer of this._timers) window.clearInterval(timer);
    this._media.onSwap = null;
    for (const { peer } of this._connections.values()) peer.video.srcObject = null;
    this._connections.clear();
    await this._sdk.disconnect().catch(() => undefined);
    await this._audio.close().catch(() => undefined);
  }

  private _tell(uuid?: string): void {
    // Whoever connects later is told then.
    const reached = [...this._sdk.connections.values()].flatMap((c) => [c.publisher, c.viewer]);
    if (!reached.some((c) => (c as { dataChannel?: RTCDataChannel } | undefined)?.dataChannel?.readyState === "open")) return;
    const flags: Flags = { muted: this._media.muted, camera: !!this._media.preview, screen: this._media.sharing };
    this._sdk.sendData({ quark_call: flags }, uuid);
  }

  private _byStream(streamId: string | null | undefined): Connection | undefined {
    return streamId ? this._connections.get(streamId) : undefined;
  }

  /** Start watching a stream that isn't yours and isn't being watched. */
  private _see(streamId: string | null | undefined): void {
    if (!streamId || streamId === this._streamId || this._connections.has(streamId) || this._closed) return;
    const video = document.createElement("video");
    const peer: Peer = {
      streamId,
      video,
      state: "connecting",
      since: performance.now(),
      label: "",
      muted: null,
      camera: null,
      screen: false,
      speaking: false,
    };
    const connection: Connection = {
      peer,
      uuid: null,
      // The default speaker is better than none.
      ready: useSpeaker(video, this._settings.speaker).catch((e) => console.warn("[calls] speaker refused:", e)),
      level: null,
      talkedAt: -Infinity,
      received: 0,
      receivedAt: performance.now(),
    };
    this._connections.set(streamId, connection);
    this.onChange?.();
    void this._view(connection);
  }

  private async _view(connection: Connection): Promise<void> {
    const { streamId } = connection.peer;
    // Resolves with null after 15 s if nobody publishes the stream, and the SDK
    // then waits 15 minutes before asking again, so ask again here. Once there
    // is a connection, the SDK repairs it by itself.
    while (!this._closed && this._connections.get(streamId) === connection) {
      try {
        if (await this._sdk.view(streamId)) return;
      } catch (e) {
        console.warn("[calls] view failed:", e);
        await new Promise((resolve) => window.setTimeout(resolve, 5000));
      }
      if (!this._expected.has(streamId)) return this._forget(connection);
    }
  }

  private _forget(connection: Connection): void {
    const { streamId, video } = connection.peer;
    if (this._connections.get(streamId) !== connection) return;
    this._connections.delete(streamId);
    video.srcObject = null;
    this._sdk.stopViewing(streamId);
    this.onChange?.();
  }

  private async _onTrack({ track, streams, uuid, streamID }: {
    track: MediaStreamTrack;
    streams?: MediaStream[];
    uuid: string;
    streamID: string | null;
  }): Promise<void> {
    const connection = this._byStream(streamID);
    if (!connection) return;
    connection.uuid = uuid;
    const { video } = connection.peer;
    await connection.ready;
    // Their own stream when they name one, so that sound and picture stay in step.
    const stream = streams?.[0] ?? (video.srcObject as MediaStream | null) ?? new MediaStream();
    if (!stream.getTracks().includes(track)) stream.addTrack(track);
    if (video.srcObject !== stream) video.srcObject = stream;
    if (track.kind === "audio") connection.level = levelMeter(this._audio, new MediaStream([track]));
    // The second track interrupts playing the first: not a failure.
    video.play().catch((e: Error) => {
      if (e.name !== "AbortError") console.warn("[calls] play() refused:", e);
    });
    this._tell(uuid);
  }

  private _readLevels(): void {
    const now = performance.now();
    if (!this._media.muted && this._ownLevel() > TALKING) this._ownTalkedAt = now;
    this.speaking = now - this._ownTalkedAt < BREATH_MS;
    for (const connection of this._connections.values()) {
      if ((connection.level?.() ?? 0) > TALKING) connection.talkedAt = now;
      connection.peer.speaking = now - connection.talkedAt < BREATH_MS;
    }
    this.onLevels?.();
  }

  /** Notice who dropped out, who came back, and who went quiet altogether. */
  private async _follow(): Promise<void> {
    const now = performance.now();
    for (const connection of [...this._connections.values()]) {
      const { peer } = connection;
      const viewer = connection.uuid ? this._sdk.connections.get(connection.uuid)?.viewer : undefined;
      const pc = (viewer as { pc?: RTCPeerConnection } | undefined)?.pc;
      if (!pc || pc.connectionState === "closed") {
        if (!connection.uuid) continue; // Never reached yet: `_view` is asking.
        if (this._expected.has(peer.streamId)) peer.state = "lost";
        else this._forget(connection);
        continue;
      }
      // WebKitGTK resolves with undefined when its GStreamer pipeline has failed.
      const report = (await pc.getStats().catch(() => undefined)) as RTCStatsReport | undefined;
      let received = 0;
      report?.forEach((stat) => {
        if (stat.type === "inbound-rtp") received += stat.packetsReceived ?? 0;
      });
      if (received !== connection.received) connection.receivedAt = now;
      connection.received = received;
      if (pc.connectionState === "connected") {
        peer.state = now - connection.receivedAt > SILENCE_MS ? "lost" : received > 0 ? "live" : peer.state;
      } else if (pc.connectionState !== "connecting" && pc.connectionState !== "new") {
        peer.state = "lost";
      }
    }
    this.onChange?.();
  }
}
