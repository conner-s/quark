import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { withoutRtx, showCapture } from "./webkitgtk.js";

// Cut down from an offer by Firefox on vdo.ninja.
const OFFER = [
  "v=0",
  "a=group:BUNDLE 0 1",
  "m=video 9 UDP/TLS/RTP/SAVPF 120 124 121 125",
  "a=rtpmap:120 VP8/90000",
  "a=rtcp-fb:120 nack",
  "a=rtpmap:124 rtx/90000",
  "a=fmtp:124 apt=120",
  "a=rtpmap:121 VP9/90000",
  "a=rtpmap:125 rtx/90000",
  "a=fmtp:125 apt=121",
  "a=ssrc-group:FID 111 222",
  "a=ssrc:111 cname:x",
  "a=ssrc:222 cname:x",
  "m=audio 9 UDP/TLS/RTP/SAVPF 109 101",
  "a=rtpmap:109 opus/48000/2",
  "a=ssrc:333 cname:x",
  "",
].join("\r\n");

describe("withoutRtx", () => {
  it("removes the retransmission payloads and stream, and nothing else", () => {
    expect(withoutRtx(OFFER).split("\r\n")).toEqual([
      "v=0",
      "a=group:BUNDLE 0 1",
      "m=video 9 UDP/TLS/RTP/SAVPF 120 121",
      "a=rtpmap:120 VP8/90000",
      "a=rtcp-fb:120 nack",
      "a=rtpmap:121 VP9/90000",
      "a=ssrc:111 cname:x",
      "m=audio 9 UDP/TLS/RTP/SAVPF 109 101",
      "a=rtpmap:109 opus/48000/2",
      "a=ssrc:333 cname:x",
      "",
    ]);
  });
  it("leaves an offer without them alone", () => {
    const plain = withoutRtx(OFFER);
    expect(withoutRtx(plain)).toBe(plain);
  });
});

describe("showCapture", () => {
  function video(readyState: number) {
    const element = { srcObject: null as unknown, readyState, play: vi.fn(async () => {}) };
    return element as unknown as HTMLVideoElement & { play: ReturnType<typeof vi.fn> };
  }
  const stream = {} as MediaStream;
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("attaches the stream again while no picture comes, but not for ever", () => {
    const blank = video(0);
    void showCapture(blank, stream);
    vi.advanceTimersByTime(60_000);
    expect(blank.play).toHaveBeenCalledTimes(5);
    expect(blank.srcObject).toBe(stream);
  });

  it("leaves a working preview alone, and one that has moved on", () => {
    const working = video(4);
    void showCapture(working, stream);
    const stopped = video(0);
    void showCapture(stopped, stream);
    stopped.srcObject = null;
    vi.advanceTimersByTime(60_000);
    expect(working.play).toHaveBeenCalledOnce();
    expect(stopped.play).toHaveBeenCalledOnce();
    expect(stopped.srcObject).toBeNull();
  });
});
