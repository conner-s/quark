// Which rooms have a call, and who is in it. Read from the backend
// (src-tauri/src/calls/rooms.rs), which keeps them in room state.

import { invoke as invokeBackend } from "../ipc/invoke.js";
import { isTauri } from "../ipc/mock.js";

/** How to reach a room's call on VDO.Ninja. */
export interface CallAccess {
  room: string;
  password: string;
}

export interface CallMember {
  user_id: string;
  device_id: string;
  display_name: string | null;
  avatar_url: string | null;
  stream_id: string;
  joined_ts: number;
  expires_ts: number;
  muted: boolean;
  camera: boolean;
  /** Whether this is the device asking. */
  own: boolean;
}

export interface RoomCall {
  room_id: string;
  /** Null while calls are off in this room. */
  access: CallAccess | null;
  members: CallMember[];
  can_join: boolean;
  /** Whether you may turn calls on, or give the call a new address. */
  can_set_up: boolean;
}

/** What this device tells the room about itself. */
export interface OwnEntry {
  stream_id: string;
  joined_ts: number;
  muted: boolean;
  camera: boolean;
}

async function invoke<T>(command: string, args: Record<string, unknown> = {}): Promise<T> {
  if (isTauri()) return invokeBackend<T>(command, args);
  return (await import("./mock.js")).mockCallInvoke(command, args) as T;
}

export const setUpCall = (roomId: string) => invoke<void>("set_up_call", { roomId });
export const enterCall = (roomId: string, entry: OwnEntry) => invoke<void>("enter_call", { roomId, entry });
export const leaveCall = (roomId: string) => invoke<void>("leave_call", { roomId });

/** Put a desktop notification up for a room's call, in place of the one it has. */
export const showCallNotice = (roomId: string, kind: "ringing" | "started" | "missed", title: string, body: string) =>
  invoke<void>("show_call_notice", { roomId, kind, title, body });
export const closeCallNotice = (roomId: string) => invoke<void>("close_call_notice", { roomId });

/** Open the test call's window: a call with a browser on vdo.ninja, without a room. */
export const openCallTest = () => invoke<void>("open_call_test");

/** What a member is called: their name in the room, or the first part of their ID. */
export function memberName(member: Pick<CallMember, "user_id" | "display_name">): string {
  return member.display_name || member.user_id.replace(/^@([^:]+):.*$/, "$1");
}

/** A link that opens the call in a browser: it asks for a name, then for a camera and microphone. */
export function guestLink({ room, password }: CallAccess): string {
  return `https://vdo.ninja/?${new URLSearchParams({ room, password })}&label&webcam`;
}

/** The calls of every room, kept current. */
export class CallRooms {
  private readonly _calls = new Map<string, RoomCall>();
  private readonly _listeners = new Set<() => void>();
  private _expiry: number | undefined;

  onChange(listener: () => void): void {
    this._listeners.add(listener);
  }

  get(roomId: string | null): RoomCall | undefined {
    return roomId === null ? undefined : this._calls.get(roomId);
  }

  all(): RoomCall[] {
    return [...this._calls.values()];
  }

  /** Rooms with someone in their call. */
  busy(): RoomCall[] {
    return [...this._calls.values()].filter((call) => call.members.length > 0);
  }

  /** Read every room that has calls on. */
  async load(): Promise<void> {
    for (const call of await invoke<RoomCall[]>("get_calls")) this._calls.set(call.room_id, call);
    this._changed();
  }

  /** Read one room again, whether or not it has calls on. */
  async refresh(roomId: string): Promise<RoomCall | undefined> {
    try {
      this._calls.set(roomId, await invoke<RoomCall>("get_room_call", { roomId }));
    } catch {
      // A room that was left.
      this._calls.delete(roomId);
    }
    this._changed();
    return this._calls.get(roomId);
  }

  clear(): void {
    this._calls.clear();
    this._changed();
  }

  private _changed(): void {
    window.clearTimeout(this._expiry);
    const now = Date.now();
    let next = Infinity;
    for (const [id, call] of this._calls) {
      const members = call.members.filter((m) => m.expires_ts > now);
      if (members.length < call.members.length) this._calls.set(id, { ...call, members });
      for (const m of members) next = Math.min(next, m.expires_ts);
    }
    // Nothing arrives when someone's entry runs out.
    if (next < Infinity) this._expiry = window.setTimeout(() => this._changed(), next - now + 100);
    for (const listener of this._listeners) listener();
  }
}
