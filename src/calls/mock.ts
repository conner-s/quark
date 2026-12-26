// Calls in browser dev mode (`QUARK_WEBRTC_SPIKE=1 pnpm dev`, then /?debug),
// where there is no backend: two rooms have a call, one of them with people in it.

import type { CallMember, OwnEntry, RoomCall } from "./rooms.js";

const HOUR = 60 * 60_000;

function member(name: string, minutesAgo: number, flags: Partial<CallMember> = {}): CallMember {
  return {
    user_id: `@${name}:matrix.org`,
    device_id: "MOCK",
    display_name: name[0].toUpperCase() + name.slice(1),
    avatar_url: null,
    stream_id: `quark_mock_${name}`,
    joined_ts: Date.now() - minutesAgo * 60_000,
    expires_ts: Date.now() + HOUR,
    muted: false,
    camera: false,
    own: false,
    ...flags,
  };
}

const calls = new Map<string, RoomCall>();
const call = (roomId: string): RoomCall =>
  calls.get(roomId) ?? { room_id: roomId, access: null, members: [], can_join: false, can_set_up: true };
const access = () => ({ room: `quark_mock_${Math.random().toString(36).slice(2)}`, password: "mock" });

calls.set("!dev:matrix.org", {
  ...call("!dev:matrix.org"),
  access: access(),
  can_join: true,
  members: [member("alice", 12), member("bob", 9, { muted: true })],
});
// Alice calls as soon as you open the app.
calls.set("!dm-alice:matrix.org", {
  ...call("!dm-alice:matrix.org"),
  access: access(),
  can_join: true,
  members: [member("alice", 0)],
});
calls.set("!dm-bob:matrix.org", { ...call("!dm-bob:matrix.org"), access: access(), can_join: true });

export function mockCallInvoke(command: string, args: Record<string, unknown>): unknown {
  const roomId = args.roomId as string;
  const others = call(roomId).members.filter((m) => !m.own);
  switch (command) {
    case "get_calls":
      return [...calls.values()].filter((c) => c.access);
    case "get_room_call":
      return call(roomId);
    case "set_up_call":
      calls.set(roomId, { ...call(roomId), access: access(), can_join: true });
      return null;
    case "enter_call":
      calls.set(roomId, {
        ...call(roomId),
        members: [...others, member("me", 0, { own: true, ...(args.entry as OwnEntry) })],
      });
      return null;
    case "leave_call":
      calls.set(roomId, { ...call(roomId), members: others });
      return null;
    case "open_call_test":
      window.open("/src/spike/webrtc.html");
      return null;
    case "show_call_notice":
    case "close_call_notice":
      return null;
  }
  throw new Error(`no mock for ${command}`);
}
