// Telling you that someone started a call: which calls ring, for how long, and
// what stops them. Works from who is in each room's call, so it needs no event of
// its own; anyone who joins an empty call is calling the room.

import type { NotificationConfig } from "../ipc/notifications.js";
import { memberName, type CallMember, type RoomCall } from "./rooms.js";
import type { CallSettings, RingFor } from "./settings.js";

/** How long it rings. */
export const RING_MS = 30_000;
/**
 * How old a call may be and still ring: it was started while this was catching
 * up after sleep, or just before Quark opened. By the server's clock against
 * this one's, so with some room for the two to differ.
 */
const FRESH_MS = 45_000;
/** After "not now", how long the same room may not ring again. */
const DECLINED_MS = 2 * 60_000;

export interface RingRoom {
  name: string;
  direct: boolean;
  muted: boolean;
}

export type Reaction =
  | "ring"
  /** Say it once, without a sound. */
  | "mention"
  | "ignore"
  /** The room isn't known yet: ask again when it is. */
  | "wait";

/** What to do about a call that others are in. */
export function react(input: {
  roomId: string;
  members: CallMember[];
  ownUserId: string | null;
  room: RingRoom | undefined;
  ringFor: RingFor;
  notifications: Pick<NotificationConfig, "enabled" | "mute_rooms">;
  now: number;
}): Reaction {
  const { roomId, members, ownUserId, room, ringFor, notifications, now } = input;
  // In it already, here or on another device.
  if (!members.length || members.some((m) => m.user_id === ownUserId)) return "ignore";
  if (now - Math.min(...members.map((m) => m.joined_ts)) > FRESH_MS) return "ignore";
  if (!notifications.enabled || ringFor === "none") return "ignore";
  if (!room) return "wait";
  if (room.muted || notifications.mute_rooms.includes(roomId)) return "ignore";
  return ringFor === "all" || room.direct ? "ring" : "mention";
}

/** One call that is ringing, for the card on screen. */
export interface Ring {
  roomId: string;
  caller: CallMember;
  text: string;
  /** Notifications are set to hide who they are from. */
  anonymous: boolean;
}

export interface RingerDeps {
  room(roomId: string): RingRoom | undefined;
  ownUserId(): string | null;
  /** Whether you are in a call, so that ringing doesn't drown it. */
  busy(): boolean;
  /** Whether you are looking at Quark. */
  focused(): boolean;
  settings(): Promise<CallSettings>;
  notifications(): Promise<NotificationConfig>;
  /** Whether the account has all notifications turned off, on every device. */
  accountMuted(): Promise<boolean>;
  sound: { start(speaker: CallSettings["speaker"], seconds: number): Promise<void>; stop(): void };
  /** Say something in Quark's own window. */
  toast(text: string): void;
  notice(roomId: string, kind: "ringing" | "started" | "missed", title: string, body: string): Promise<void>;
  closeNotice(roomId: string): Promise<void>;
  /** `rings` changed. */
  onChange(): void;
}

export class Ringer {
  private readonly _rings = new Map<string, Ring & { timer: number; direct: boolean }>();
  /** Rooms whose present call has been dealt with, until everyone has left it. */
  private readonly _settled = new Set<string>();
  private readonly _quietUntil = new Map<string, number>();

  constructor(private readonly _deps: RingerDeps) {}

  get rings(): Ring[] {
    return [...this._rings.values()];
  }

  /** The calls there are now, of every room. */
  update(calls: RoomCall[]): void {
    const own = this._deps.ownUserId();
    const busy = new Map(calls.filter((c) => c.members.length).map((c) => [c.room_id, c.members]));
    for (const roomId of this._settled) if (!busy.has(roomId)) this._settled.delete(roomId);
    for (const [roomId, ring] of this._rings) {
      const members = busy.get(roomId);
      if (!members) this._missed(ring);
      // Answered on another device.
      else if (members.some((m) => m.user_id === own)) this.settle(roomId);
    }
    for (const [roomId, members] of busy) {
      if (!this._settled.has(roomId)) void this._consider(roomId, members);
    }
  }

  /** This room's call needs no more attention: you joined it, or said no. */
  settle(roomId: string, declined = false): void {
    this._settled.add(roomId);
    if (declined) this._quietUntil.set(roomId, Date.now() + DECLINED_MS);
    this._end(roomId);
  }

  /** Logged out. */
  clear(): void {
    for (const roomId of [...this._rings.keys()]) this._end(roomId);
    this._settled.clear();
  }

  private async _consider(roomId: string, members: CallMember[]): Promise<void> {
    // Settled at once, so that a change while this looks things up isn't a second call.
    this._settled.add(roomId);
    const deps = this._deps;
    const [settings, notifications, silenced] = await Promise.all([
      deps.settings(),
      deps.notifications(),
      deps.accountMuted().catch(() => false),
    ]);
    const room = deps.room(roomId);
    const now = Date.now();
    const reaction = react({
      roomId, members, ownUserId: deps.ownUserId(), room, ringFor: settings.ring_for, notifications, now,
    });
    if (reaction === "wait") return void this._settled.delete(roomId);
    // They may have left again in the meantime.
    if (reaction === "ignore" || silenced || !this._settled.has(roomId) || this._rings.has(roomId) || !room) return;
    if (now < (this._quietUntil.get(roomId) ?? 0)) return;

    const anonymous = !notifications.show_sender;
    const who = anonymous ? "Someone" : memberName(members[0]);
    const where = anonymous ? "a room" : room.name;
    if (reaction === "mention") {
      if (deps.focused()) deps.toast(`${who} started a call in ${where}`);
      else this._notice(roomId, "started", `${who} started a call`, `in ${where}`);
      return;
    }
    const text = room.direct ? `${who} is calling you` : `${who} started a call in ${where}`;
    const timer = window.setTimeout(() => {
      const ring = this._rings.get(roomId);
      if (ring) this._missed(ring);
    }, RING_MS);
    this._rings.set(roomId, { roomId, caller: members[0], text, timer, direct: room.direct, anonymous });
    deps.onChange();
    deps.sound
      .start(settings.speaker, deps.busy() ? 0 : RING_MS / 1000)
      .catch((e: unknown) => console.warn("[calls] could not ring:", e));
    if (!deps.focused()) this._notice(roomId, "ringing", text, anonymous || room.direct ? "" : where);
  }

  /** It stopped by itself: nobody answered, or they gave up. */
  private _missed(ring: Ring & { direct: boolean }): void {
    this._end(ring.roomId);
    // In other rooms the call was for whoever had time.
    if (!ring.direct) return;
    const text = ring.anonymous ? "Missed call" : `Missed call from ${memberName(ring.caller)}`;
    if (this._deps.focused()) this._deps.toast(text);
    else this._notice(ring.roomId, "missed", text, "");
  }

  /** Notifications go up and come down in the order they were asked to. */
  private _notices: Promise<void> = Promise.resolve();

  private _queue(change: () => Promise<void>): void {
    this._notices = this._notices.then(change).catch((e: unknown) => console.warn("[calls] notification:", e));
  }

  private _notice(...notice: Parameters<RingerDeps["notice"]>): void {
    this._queue(() => this._deps.notice(...notice));
  }

  private _end(roomId: string): void {
    this._queue(() => this._deps.closeNotice(roomId));
    const ring = this._rings.get(roomId);
    if (!ring) return;
    window.clearTimeout(ring.timer);
    this._rings.delete(roomId);
    if (!this._rings.size) this._deps.sound.stop();
    this._deps.onChange();
  }
}
