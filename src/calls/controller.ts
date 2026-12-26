// Calls in the app: joining and leaving a room's call, and keeping what is on
// screen and what the room is told in step with it.
//
// Who is in a call comes from two places. The room says who (rooms.ts), before
// you join and for everyone; VDO.Ninja says which streams there are
// (session.ts). A stream that nobody in the room claims is a guest's.

import { downloadMedia } from "../ipc/index.js";
import { isTauri } from "../ipc/mock.js";
import { resolveDisplayName, selectRoom } from "../app/actions.js";
import { _avatarDataUrl, _mediaToBlobUrl } from "../app/actions/context.js";
import { AppState } from "../app/state.js";
import type { AppComponents } from "../ui/App.js";
import { hashColor } from "../ui/avatarColors.js";
import { getConfig as getNotificationConfig } from "../app/notifications.js";
import { getAccountMute } from "../ipc/notifications.js";
import { askConfirm } from "../ui/ConfirmDialog.js";
import { showError, showSuccess, showToast } from "../ui/NotificationToast.js";
import { cameraProblem } from "./devices.js";
import { hovering, nextStream, spotlight, type Watchable } from "./feature.js";
import { callIcon } from "./icons.js";
import { LocalMedia } from "./media.js";
import { PopOuts, type PopOutView } from "./popout.js";
import { Ringer, RING_MS } from "./ringer.js";
import { RingCards } from "./ring_view.js";
import { CallPeopleRows } from "./room_list.js";
import {
  CallRooms, closeCallNotice, enterCall, guestLink, leaveCall, memberName, openCallTest, setUpCall, showCallNotice, type CallMember, type RoomCall,
} from "./rooms.js";
import type { CallSession, Peer } from "./session.js";
import { DEFAULT_CALL_SETTINGS, getCallSettings } from "./settings.js";
import { Ringtone } from "./sounds.js";
import { CallView, type CallHandlers, type TileData } from "./view.js";
import { showCapture } from "./webkitgtk.js";

/** Entries lapse after 5 minutes (`EXPIRES` in calls/rooms.rs). */
const RENEW_MS = 3 * 60_000;
/** Pressing mute a few times in a row should not be a few events in the room. */
const FLAGS_DELAY_MS = 1500;
/** Opening a microphone takes a moment; much longer means someone has to answer. */
const DESKTOP_ASKS_MS = 3000;
/** How long a stream may go unclaimed before it is a guest's. */
const UNCLAIMED_MS = 6000;

interface ActiveCall {
  roomId: string;
  /** What the others see you called. */
  name: string;
  streamId: string;
  joinedAt: number;
  media: LocalMedia;
  session: CallSession;
  /** Everyone from the room who was in it, by stream: a stream outlives its entry by a moment. */
  known: Map<string, CallMember>;
  /** Set once connected: before that, the room isn't told. */
  entered: boolean;
}

/** VDO.Ninja sees this, so it says nothing about who you are. */
function randomStreamId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return "quark_" + Array.from(bytes, (b) => (b % 36).toString(36)).join("");
}

const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export function clock(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  const [h, m, s] = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60];
  const pad = (n: number): string => String(n).padStart(2, "0");
  return h ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

/** "ada", "ada and lin", "ada, lin and 2 others". */
export function listNames(names: string[]): string {
  if (names.length <= 1) return names.join("");
  if (names.length <= 3) return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
  return `${names.slice(0, 2).join(", ")} and ${names.length - 2} others`;
}

/** What to show for a stream, given what the room and the stream itself say. */
export function peerTile(
  peer: Peer,
  member: CallMember | undefined,
  now: number,
): Pick<TileData, "name" | "muted" | "picture" | "screen" | "note" | "trouble"> {
  const settled = now - peer.since > UNCLAIMED_MS;
  const who = member ? memberName(member) : `${peer.label || "someone"}${settled ? " (guest)" : ""}`;
  // What they last said themselves beats their entry in the room, which is slower.
  const camera = peer.camera ?? member?.camera ?? true;
  const picture = peer.state !== "connecting" && camera && peer.video.videoWidth > 0;
  const screen = picture && peer.screen;
  return {
    name: peer.state === "connecting" ? `${who} · connecting…` : screen ? `${who}'s screen` : who,
    muted: peer.muted ?? member?.muted ?? false,
    picture,
    screen,
    ...(peer.state === "lost" ? { note: "Reconnecting…", trouble: true } : {}),
  };
}

export class Calls implements CallHandlers {
  readonly rooms = new CallRooms();
  private _components: AppComponents | null = null;
  private _view: CallView | null = null;
  private _rows: CallPeopleRows | null = null;
  private _headerButton: HTMLButtonElement | null = null;
  private _active: ActiveCall | null = null;
  private _cards: RingCards | null = null;
  private readonly _ringer = new Ringer({
    room: (id) => {
      const room = AppState.get("roomListCache").find((r) => r.room_id === id);
      return room && { name: room.name || "a room", direct: room.is_direct, muted: room.muted ?? false };
    },
    ownUserId: () => AppState.get("ownUserId"),
    busy: () => !!this._active,
    focused: () => document.hasFocus(),
    settings: () => getCallSettings().catch(() => DEFAULT_CALL_SETTINGS),
    notifications: getNotificationConfig,
    accountMuted: getAccountMute,
    sound: new Ringtone(),
    toast: (text) => void showToast(text),
    notice: showCallNotice,
    closeNotice: closeCallNotice,
    onChange: () => this._drawRings(),
  });
  private _joining = false;
  private _pinned: string | null = null;
  private _hovered: string | null = null;
  /** Videos you closed the hovering window of, until you are back in the call's room. */
  private readonly _hidden = new Set<string>();
  private readonly _popOuts = new PopOuts(() => this._draw());
  private _listening = false;
  private _renewTimer: number | undefined;
  private _flagsTimer: number | undefined;

  /** Put calls in the app. Once, before the session starts. */
  mount(components: AppComponents): void {
    this._components = components;
    const { mainLayout, roomList, roomHeader } = components;
    this._view = new CallView(mainLayout.querySelector<HTMLElement>(".content-area")!, mainLayout, this);
    this._rows = new CallPeopleRows(roomList.getScrollElement());

    const header = document.createElement("button");
    header.type = "button";
    header.className = "room-header__call-btn";
    header.hidden = true;
    header.addEventListener("click", () => this.join(false));
    roomHeader.getElement().querySelector(".room-header__meta")?.prepend(header);
    this._headerButton = header;
    this._cards = new RingCards(
      (roomId) => void this.answer(roomId),
      (roomId) => this._ringer.settle(roomId, true),
    );

    this.rooms.onChange(() => {
      const active = this._active;
      if (active) active.session.expect(this._others(active.roomId).map((m) => m.stream_id));
      this._ringer.update(this.rooms.all());
      this._draw();
    });
    AppState.on("currentRoomId", (_key, roomId) => {
      // Whether you may turn calls on is only known by asking.
      if (roomId && !this.rooms.get(roomId)) void this.rooms.refresh(roomId);
      this._draw();
    });
    AppState.on("homeViewActive", () => this._draw());
    AppState.on("roomListCache", () => {
      // Which rooms are direct messages, and which are muted.
      this._ringer.update(this.rooms.all());
      this._draw();
    });
    AppState.on("loggedIn", (_key, loggedIn) => {
      if (loggedIn) return;
      void this.leave();
      this.rooms.clear();
      this._ringer.clear();
    });
    window.setInterval(() => {
      if (this._active) this._view?.setClock(clock(Date.now() - this._active.joinedAt));
    }, 1000);
  }

  /** The session is up: read the calls, and follow them. */
  async start(): Promise<void> {
    if (isTauri() && !this._listening) {
      this._listening = true;
      const { listen } = await import("@tauri-apps/api/event");
      await listen<string[]>("quark://sync/calls", ({ payload }) => {
        for (const roomId of payload) void this.rooms.refresh(roomId);
      });
      await listen<{ room_id: string; action: "join" | "decline" | "open" }>("quark://calls/notice", ({ payload }) => {
        const { room_id: roomId, action } = payload;
        if (action === "decline") this._ringer.settle(roomId, true);
        else if (action === "join") void this.answer(roomId);
        // It goes on ringing: opening the room is a look at who it is.
        else void selectRoom(roomId);
      });
    }
    await this.rooms.load().catch((e: unknown) => console.error("[calls] could not read the calls:", e));
    // Quark crashed in a call, or was killed: take the entry it left behind out.
    for (const call of this.rooms.busy()) {
      if (call.room_id !== this._active?.roomId && call.members.some((m) => m.own)) {
        void leaveCall(call.room_id).catch(() => undefined);
      }
    }
  }

  run(action: string): void {
    switch (action) {
      case "call-join": return this.join(false);
      case "call-answer": return void this.answer();
      case "call-decline": {
        const [ring] = this._ringer.rings;
        return ring && this._ringer.settle(ring.roomId, true);
      }
      case "call-leave": return void this.leave();
      case "call-mute": return this.mute();
      case "call-camera": return this.camera();
      case "call-share": return this.share();
      case "call-layout": return this.layout();
      case "call-pin": return this.next();
      case "call-popout": {
        const watched = this._watched();
        return watched ? this.popOut(watched) : void (this._active && showToast("Nobody is sharing a camera or screen."));
      }
      case "call-link": return void this.link();
      case "call-new-link": return void this._newLink();
      case "call-test": return void openCallTest().catch((e: unknown) => showError(messageOf(e)));
    }
  }

  /** Join the open room's call. */
  join(muted: boolean): void {
    const roomId = AppState.get("currentRoomId");
    if (roomId) void this._join(roomId, muted);
  }

  /** Go to a room that is ringing, or the first one that is, and join. */
  async answer(roomId = this._ringer.rings[0]?.roomId): Promise<void> {
    if (!roomId) return;
    this._ringer.settle(roomId);
    await selectRoom(roomId);
    await this._join(roomId, false);
  }

  private async _join(roomId: string, muted: boolean): Promise<void> {
    if (this._joining || this._active?.roomId === roomId) return;
    this._joining = true;
    this._ringer.settle(roomId);
    this._draw();
    try {
      const call = await this._callIn(roomId);
      if (call) {
        await this.leave();
        await this._enter(call, muted);
      }
    } catch (e) {
      showError(`Couldn't join the call: ${messageOf(e)}`);
      await this.leave();
    } finally {
      this._joining = false;
      this._draw();
    }
  }

  async leave(): Promise<void> {
    const active = this._active;
    if (!active) return;
    this._active = null;
    window.clearInterval(this._renewTimer);
    window.clearTimeout(this._flagsTimer);
    this._pinned = this._hovered = null;
    this._hidden.clear();
    this._popOuts.closeAll();
    active.media.close();
    this._draw();
    await Promise.all([
      active.session.close(),
      active.entered
        ? leaveCall(active.roomId).catch((e: unknown) => console.warn("[calls] leaving:", messageOf(e)))
        : undefined,
    ]);
  }

  mute(): void {
    const media = this._active?.media;
    if (media) media.muted = !media.muted;
  }

  camera(): void {
    const media = this._active?.media;
    media?.setCamera(!media.camera).catch((e: unknown) => showError(`Couldn't open your camera: ${cameraProblem(e)}.`));
  }

  share(): void {
    const media = this._active?.media;
    media?.setSharing(!media.sharing).catch((e: unknown) => {
      // Closing the desktop's window picker is an answer, not a failure.
      if ((e as Error).name !== "NotAllowedError") showError(`Couldn't share your screen: ${messageOf(e)}`);
    });
  }

  layout(): void {
    if (this._active) this._view?.toggleLayout();
  }

  open(): void {
    if (this._active) void selectRoom(this._active.roomId);
  }

  pin(id: string): void {
    this._pinned = this._pinned === id ? null : id;
    this._draw();
  }

  /** Pin the next video. In the call's room, everyone the same size comes after the last. */
  next(): void {
    const streams = this._streams().filter((s) => !this._away() || !this._popOuts.has(s.id));
    this._pinned = this._away()
      ? (nextStream(streams, this._hovered) ?? nextStream(streams, null))
      : nextStream(streams, this._pinned);
    // Asked for again.
    if (this._pinned) this._hidden.delete(this._pinned);
    this._draw();
  }

  hide(id: string): void {
    this._hidden.add(id);
    this._draw();
  }

  popOut(id: string): void {
    const view = this._popOutViews().get(id);
    if (!view) return;
    try {
      this._popOuts.open(id, view);
    } catch (e) {
      showError(`Couldn't open the video: ${messageOf(e)}`);
    }
  }

  async link(): Promise<void> {
    const roomId = this._active?.roomId ?? AppState.get("currentRoomId");
    const access = this.rooms.get(roomId)?.access;
    if (!access) return void showToast("Calls are off in this room.");
    try {
      await navigator.clipboard.writeText(guestLink(access));
      showSuccess("Guest link copied. Anyone who has it can join this room's call.");
    } catch (e) {
      showError(`Couldn't copy the link: ${messageOf(e)}`);
    }
  }

  private async _newLink(): Promise<void> {
    const roomId = AppState.get("currentRoomId");
    const call = roomId ? await this.rooms.refresh(roomId) : undefined;
    if (!call?.access) return void showToast("Calls are off in this room.");
    if (!call.can_set_up) return showError("Only an admin of this room can do that.");
    if (call.members.length) return showError("Everyone has to leave the call first.");
    const sure = await askConfirm({
      title: "New guest link",
      message: "Guest links that were handed out for this room stop working. People in the room are not affected.",
      confirmLabel: "Make a new link",
    });
    if (!sure) return;
    try {
      await setUpCall(call.room_id);
      showSuccess("The old guest links no longer work.");
    } catch (e) {
      showError(messageOf(e));
    }
  }

  /** The room's call, turning calls on first if that is wanted and allowed. */
  private async _callIn(roomId: string): Promise<RoomCall | null> {
    let call = await this.rooms.refresh(roomId);
    if (!call) throw new Error("this room is gone");
    if (!call.access) {
      if (!call.can_set_up) throw new Error("calls are off in this room, and only an admin can turn them on");
      const sure = await askConfirm({
        title: "Turn on calls",
        message:
          `Everyone in ${this._roomName(roomId)} will be able to join calls here and invite guests with a link. ` +
          "The room's admins and your homeserver can see who is in a call.",
        confirmLabel: "Turn on and join",
      });
      if (!sure) return null;
      await setUpCall(roomId);
      // It is there once the server has sent it back.
      for (let tries = 0; tries < 20 && !call?.access; tries++) {
        await new Promise((resolve) => window.setTimeout(resolve, 500));
        call = await this.rooms.refresh(roomId);
      }
      if (!call?.access) throw new Error("the homeserver hasn't confirmed it yet, try again in a moment");
    }
    if (!call.can_join) throw new Error("an admin has to let members send tel.quark.call.member events here");
    return call;
  }

  private async _enter(call: RoomCall, muted: boolean): Promise<void> {
    const userId = AppState.get("ownUserId") ?? "";
    const known = AppState.get("ownDisplayName") ?? resolveDisplayName(userId);
    const name = memberName({ user_id: userId, display_name: known === userId ? null : known }) || "Quark";
    const settings = await getCallSettings().catch(() => DEFAULT_CALL_SETTINGS);
    // The SDK is most of what calls add to the app, so it loads with the first one.
    const { CallSession } = await import("./session.js");
    const hint = window.setTimeout(
      () => showToast("Waiting for your microphone. If your desktop asks about it or your camera, allow it."),
      DESKTOP_ASKS_MS,
    );
    const media = await LocalMedia.open(settings, name).finally(() => window.clearTimeout(hint));
    media.muted = muted;
    const streamId = randomStreamId();
    const session = new CallSession(call.access!, streamId, media, settings);
    const active: ActiveCall = { roomId: call.room_id, name, streamId, joinedAt: Date.now(), media, session, known: new Map(), entered: false };
    this._active = active;
    media.onChange = () => {
      this._draw();
      session.tellFlags();
      window.clearTimeout(this._flagsTimer);
      this._flagsTimer = window.setTimeout(() => void this._tellRoom(active), FLAGS_DELAY_MS);
    };
    session.onChange = () => this._draw();
    session.onLevels = () => {
      const speaking = new Set(session.peers.filter((p) => p.speaking).map((p) => p.streamId));
      this._view?.setSpeaking((id) => (id === streamId ? session.speaking : speaking.has(id)));
    };
    session.expect(this._others(call.room_id).map((m) => m.stream_id));
    this._draw();
    await session.start(name);
    if (this._active !== active) return;
    active.entered = true;
    await enterCall(active.roomId, this._entry(active));
    void this.rooms.refresh(active.roomId);
    this._renewTimer = window.setInterval(() => void this._tellRoom(active), RENEW_MS);
  }

  private _entry({ streamId, joinedAt, media }: ActiveCall) {
    return { stream_id: streamId, joined_ts: joinedAt, muted: media.muted, camera: !!media.preview };
  }

  private async _tellRoom(active: ActiveCall): Promise<void> {
    if (this._active !== active || !active.entered) return;
    // The next renewal comes before the entry lapses, so a failure can wait for it.
    await enterCall(active.roomId, this._entry(active)).catch((e: unknown) =>
      console.warn("[calls] updating the room:", messageOf(e)),
    );
  }

  private _others(roomId: string): CallMember[] {
    return (this.rooms.get(roomId)?.members ?? []).filter((m) => !m.own);
  }

  private _roomName(roomId: string): string {
    return AppState.get("roomListCache").find((r) => r.room_id === roomId)?.name ?? "this room";
  }

  // ── Watching ──────────────────────────────────────────────────────────────

  private _away(): boolean {
    return AppState.get("currentRoomId") !== this._active?.roomId || AppState.get("homeViewActive");
  }

  /** Everyone else's streams. */
  private _streams(): Watchable[] {
    const active = this._active;
    if (!active) return [];
    const now = performance.now();
    return active.session.peers.map((peer) => {
      const { picture, screen } = peerTile(peer, active.known.get(peer.streamId), now);
      return { id: peer.streamId, picture, screen };
    });
  }

  /** The one that hovers, or that is large in the call, or else the first with a picture. */
  private _watched(): string | null {
    const streams = this._streams();
    return (this._away() ? this._hovered : spotlight(streams, this._pinned)) ?? streams.find((s) => s.picture)?.id ?? null;
  }

  private _popOutViews(): Map<string, PopOutView> {
    const active = this._active;
    const now = performance.now();
    return new Map(
      (active?.session.peers ?? []).map((peer) => {
        const { name, picture } = peerTile(peer, active!.known.get(peer.streamId), now);
        return [peer.streamId, { name, stream: picture ? (peer.video.srcObject as MediaStream | null) : null }];
      }),
    );
  }

  // ── Drawing ───────────────────────────────────────────────────────────────

  private _draw(): void {
    if (!this._components) return;
    this._drawHeader();
    this._drawLine();
    this._drawRows();
    this._drawPanel();
    this._drawRings();
  }

  private _drawRings(): void {
    const leaves = this._active ? this._roomName(this._active.roomId) : null;
    this._cards?.show(
      this._ringer.rings.map(({ roomId, caller, text, anonymous }) => ({
        roomId, text, leaves, ...this._face(anonymous ? undefined : caller, "?"),
      })),
    );
  }

  private _drawHeader(): void {
    const button = this._headerButton!;
    const roomId = AppState.get("currentRoomId");
    const call = this.rooms.get(roomId);
    button.hidden = !call || (!call.access && !call.can_set_up) || this._active?.roomId === roomId;
    if (button.hidden) return;
    const label = this._joining ? "joining…" : call!.members.length ? `join call · ${call!.members.length}` : "call";
    button.disabled = this._joining;
    if (button.textContent !== label) button.replaceChildren(callIcon("call"), label);
    button.title = call!.access ? "Join this room's call (gc)" : "Turn on calls in this room (gc)";
  }

  private _drawLine(): void {
    const roomId = AppState.get("currentRoomId");
    const members = this._joining || this._active?.roomId === roomId ? [] : (this.rooms.get(roomId)?.members ?? []);
    if (!members.length) return this._view!.showLine(null);
    const since = new Date(members[0].joined_ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    this._view!.showLine({
      who: `${listNames(members.map(memberName))} ${members.length > 1 ? "are" : "is"} in a call`,
      since: `since ${since}`,
    });
  }

  private _drawRows(): void {
    this._rows!.show(
      this.rooms.busy().map((call) => ({
        roomId: call.room_id,
        people: call.members.map((m) => ({ ...this._face(m), muted: m.muted })),
      })),
    );
  }

  private _drawPanel(): void {
    const active = this._active;
    if (!active) return this._view!.show(null);
    const { media, session, roomId, streamId } = active;
    for (const m of this._others(roomId)) active.known.set(m.stream_id, m);
    const now = performance.now();
    const tiles: TileData[] = session.peers.map((peer) => {
      const member = active.known.get(peer.streamId);
      const shown = peerTile(peer, member, now);
      const face = this._face(member, peer.label || "?");
      return { id: peer.streamId, video: peer.video, ...face, initial: face.name, ...shown };
    });
    const me = this.rooms.get(roomId)?.members.find((m) => m.own);
    tiles.push({
      id: streamId,
      ...this._face(me, active.name),
      initial: active.name,
      name: "you",
      muted: media.muted,
      picture: !!media.preview,
      screen: media.sharing,
    });
    const streams = this._streams();
    const away = this._away();
    if (!away) this._hidden.clear();
    // One that has a window of its own needn't hover as well.
    const free = streams.filter((s) => !this._popOuts.has(s.id));
    this._hovered = away
      ? hovering(free, { pinned: this._pinned, current: this._hovered, hidden: this._hidden })
      : null;
    this._popOuts.update(this._popOutViews());
    const alone = tiles.length === 1;
    const direct = AppState.get("roomListCache").find((r) => r.room_id === roomId)?.is_direct;
    // Only while it can still be ringing there.
    const calling = direct && Date.now() - active.joinedAt < RING_MS;
    this._view!.show({
      title: this._roomName(roomId),
      tiles,
      state: !active.entered ? "connecting…" : alone ? (calling ? "calling…" : "waiting for others") : `${tiles.length} in the call`,
      muted: media.muted,
      camera: media.camera,
      sharing: media.sharing,
      away,
      spotlight: spotlight(streams, this._pinned),
      pinned: this._pinned,
      hovering: this._hovered,
      more: free.filter((s) => s.picture).length > 1,
    });
    const own = this._view!.own;
    if (own && own.video.srcObject !== media.preview) {
      own.video.muted = true;
      own.video.classList.toggle("call-tile__video--mirror", !media.sharing);
      if (media.preview) void showCapture(own.video, media.preview).catch((e) => console.warn("[calls] preview:", e));
      else own.video.srcObject = null;
    }
  }

  private _face(member: CallMember | undefined, otherwise = ""): { name: string; avatarUrl?: string; color: string } {
    const name = member ? memberName(member) : otherwise;
    return { name, avatarUrl: this._avatar(member?.avatar_url), color: hashColor(name) };
  }

  private readonly _fetching = new Set<string>();

  /** A picture that is already here, or undefined while it is fetched. */
  private _avatar(mxc: string | null | undefined): string | undefined {
    if (!mxc) return undefined;
    const known = _avatarDataUrl.get(mxc);
    if (!known && !this._fetching.has(mxc)) {
      this._fetching.add(mxc);
      downloadMedia(mxc).then(
        ({ mime_type, data_base64 }) => {
          if (!_avatarDataUrl.has(mxc)) _avatarDataUrl.set(mxc, _mediaToBlobUrl(mime_type, data_base64));
          this._draw();
        },
        // The initial stays.
        () => undefined,
      );
    }
    return known;
  }
}
