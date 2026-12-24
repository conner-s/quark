import { describe, it, expect } from "vitest";
import { withoutRtx } from "./webkitgtk.js";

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
