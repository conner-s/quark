import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { react, Ringer, RING_MS, type RingerDeps, type RingRoom } from "./ringer.js";
import type { CallMember, RoomCall } from "./rooms.js";
import { DEFAULT_CALL_SETTINGS } from "./settings.js";

const ME = "@me:example.org";
const NOW = 1_000_000;
const person = (name: string, joined_ts = NOW - 1_000): CallMember => ({
  user_id: `@${name}:example.org`, device_id: "A", display_name: name, avatar_url: null,
  stream_id: `quark_${name}`, joined_ts, expires_ts: NOW + 300_000, muted: false, camera: false, own: false,
});
const call = (...members: CallMember[]): RoomCall => ({ room_id: "!dm", access: null, members, can_join: true, can_set_up: false });
const DM: RingRoom = { name: "Lin", direct: true, muted: false };
const GROUP: RingRoom = { name: "dev", direct: false, muted: false };
const ON = { enabled: true, show_sender: true, mute_rooms: [] as string[] };

describe("react", () => {
  const input = {
    roomId: "!dm", members: [person("lin")], ownUserId: ME, room: DM, ringFor: "direct" as const, notifications: ON, now: NOW,
  };

  it("rings for direct messages and mentions other rooms", () => {
    expect(react(input)).toBe("ring");
    expect(react({ ...input, room: GROUP })).toBe("mention");
    expect(react({ ...input, room: GROUP, ringFor: "all" })).toBe("ring");
    expect(react({ ...input, ringFor: "none" })).toBe("ignore");
  });

  it("stays silent where the user asked for silence", () => {
    expect(react({ ...input, room: { ...DM, muted: true } })).toBe("ignore");
    expect(react({ ...input, notifications: { ...ON, mute_rooms: ["!dm"] } })).toBe("ignore");
    expect(react({ ...input, notifications: { ...ON, enabled: false } })).toBe("ignore");
  });

  it("doesn't ring for a call you are in on another device", () => {
    expect(react({ ...input, members: [person("lin"), person("me")] })).toBe("ignore");
  });

  it("doesn't ring for a call that has been going on, whoever joined it last", () => {
    expect(react({ ...input, members: [person("lin", NOW - 3_600_000), person("sam")] })).toBe("ignore");
  });

  it("waits until it knows what kind of room it is", () => {
    expect(react({ ...input, room: undefined })).toBe("wait");
  });
});

describe("Ringer", () => {
  let deps: { [K in keyof RingerDeps]: RingerDeps[K] };
  let ringer: Ringer;
  const settle = () => vi.advanceTimersByTimeAsync(0);
  const said = () => vi.mocked(deps.notice).mock.calls.map(([, kind, title]) => [kind, title]);

  beforeEach(() => {
    vi.useFakeTimers({ now: NOW });
    deps = {
      room: vi.fn(() => DM),
      ownUserId: () => ME,
      busy: vi.fn(() => false),
      focused: vi.fn(() => false),
      settings: async () => DEFAULT_CALL_SETTINGS,
      notifications: vi.fn(async () => ({ ...ON, show_body: true, push_enabled: false, push_gateway_override: null })),
      accountMuted: vi.fn(async () => false),
      sound: { start: vi.fn(async () => undefined), stop: vi.fn() },
      toast: vi.fn(),
      notice: vi.fn(async () => undefined),
      closeNotice: vi.fn(async () => undefined),
      onChange: vi.fn(),
    };
    ringer = new Ringer(deps);
  });
  afterEach(() => void vi.useRealTimers());

  it("rings once per call, however often the call changes", async () => {
    ringer.update([call(person("lin"))]);
    ringer.update([call({ ...person("lin"), muted: true })]);
    await settle();
    ringer.update([call(person("lin"), person("sam"))]);
    await settle();
    expect(deps.sound.start).toHaveBeenCalledOnce();
    expect(ringer.rings.map((r) => r.text)).toEqual(["lin is calling you"]);
    expect(said()).toEqual([["ringing", "lin is calling you"]]);
  });

  it("says a direct call was missed when they give up or nobody answers", async () => {
    ringer.update([call(person("lin"))]);
    await settle();
    ringer.update([call()]);
    await settle();
    expect(deps.sound.stop).toHaveBeenCalled();
    expect(said().pop()).toEqual(["missed", "Missed call from lin"]);

    ringer.update([call(person("lin"))]);
    await settle();
    expect(ringer.rings).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(RING_MS);
    expect(ringer.rings).toHaveLength(0);
    expect(said().pop()).toEqual(["missed", "Missed call from lin"]);
  });

  it("stops without a word when you answer on another device", async () => {
    ringer.update([call(person("lin"))]);
    await settle();
    ringer.update([call(person("lin"), person("me"))]);
    await settle();
    expect(ringer.rings).toHaveLength(0);
    expect(deps.closeNotice).toHaveBeenCalled();
    expect(said()).toHaveLength(1);
  });

  it("leaves you alone for a while after not now", async () => {
    ringer.update([call(person("lin"))]);
    await settle();
    ringer.settle("!dm", true);
    ringer.update([call()]);
    ringer.update([call(person("lin"))]);
    await settle();
    expect(deps.sound.start).toHaveBeenCalledOnce();
  });

  it("shows a card but no desktop notification while you look at Quark", async () => {
    vi.mocked(deps.focused).mockReturnValue(true);
    ringer.update([call(person("lin"))]);
    await settle();
    expect(ringer.rings).toHaveLength(1);
    expect(deps.notice).not.toHaveBeenCalled();
  });

  it("rings a single time when you are in a call", async () => {
    vi.mocked(deps.busy).mockReturnValue(true);
    ringer.update([call(person("lin"))]);
    await settle();
    expect(deps.sound.start).toHaveBeenCalledWith(DEFAULT_CALL_SETTINGS.speaker, 0);
  });

  it("names nobody when notifications hide who they are from", async () => {
    vi.mocked(deps.notifications).mockResolvedValue({ ...ON, show_sender: false, show_body: true, push_enabled: false, push_gateway_override: null });
    ringer.update([call(person("lin"))]);
    await settle();
    expect(ringer.rings[0].anonymous).toBe(true);
    const text = ringer.rings[0].text;
    ringer.update([call()]);
    await settle();
    expect(JSON.stringify([said(), text])).not.toMatch(/\blin\b/);
  });

  it("respects the account's mute for every device", async () => {
    vi.mocked(deps.accountMuted).mockResolvedValue(true);
    ringer.update([call(person("lin"))]);
    await settle();
    expect(ringer.rings).toHaveLength(0);
  });

  it("takes the old notification down before the next one goes up", async () => {
    const order: string[] = [];
    vi.mocked(deps.notice).mockImplementation(async (_, kind) => void order.push(kind));
    vi.mocked(deps.closeNotice).mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
      order.push("close");
    });
    ringer.update([call(person("lin"))]);
    await settle();
    ringer.update([call()]);
    await vi.advanceTimersByTimeAsync(100);
    expect(order).toEqual(["ringing", "close", "missed"]);
  });
});
