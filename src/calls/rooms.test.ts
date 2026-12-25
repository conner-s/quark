import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mockCallInvoke = vi.hoisted(() => vi.fn());
vi.mock("./mock.js", () => ({ mockCallInvoke }));

import { CallRooms, guestLink, memberName, type CallMember, type RoomCall } from "./rooms.js";

const member = (name: string, expires_ts: number): CallMember => ({
  user_id: `@${name}:example.org`, device_id: "A", display_name: null, avatar_url: null,
  stream_id: `quark_${name}`, joined_ts: 0, expires_ts, muted: false, camera: false, own: false,
});
const call = (room_id: string, members: CallMember[]): RoomCall => ({
  room_id, members, access: { room: "quark_r", password: "pw" }, can_join: true, can_set_up: false,
});

beforeEach(() => void vi.useFakeTimers({ now: 1_000 }));
afterEach(() => void vi.useRealTimers());

describe("CallRooms", () => {
  it("drops someone whose entry runs out, though nothing arrives to say so", async () => {
    mockCallInvoke.mockReturnValue([call("!a", [member("ada", 6_000), member("lin", 60_000)])]);
    const rooms = new CallRooms();
    const changed = vi.fn();
    await rooms.load();
    rooms.onChange(changed);
    expect(rooms.busy()[0].members).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(5_200);
    expect(rooms.busy()[0].members.map((m) => m.stream_id)).toEqual(["quark_lin"]);
    expect(changed).toHaveBeenCalledOnce();
  });

  it("forgets a room that can't be read any more", async () => {
    mockCallInvoke.mockReturnValue([call("!a", [member("ada", 60_000)])]);
    const rooms = new CallRooms();
    await rooms.load();
    mockCallInvoke.mockImplementation(() => { throw new Error("not found"); });
    expect(await rooms.refresh("!a")).toBeUndefined();
    expect(rooms.busy()).toEqual([]);
  });
});

it("makes a link that asks a guest for a name and a camera", () => {
  const link = new URL(guestLink({ room: "quark_r", password: "p&w" }));
  expect(link.host).toBe("vdo.ninja");
  expect(Object.fromEntries(link.searchParams)).toEqual({ room: "quark_r", password: "p&w", label: "", webcam: "" });
});

it("falls back to the first part of someone's ID", () => {
  expect(memberName(member("ada", 0))).toBe("ada");
});
