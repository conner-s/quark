// Workarounds that calls need in WebKitGTK 2.54.3's WebRTC. All of them follow
// the standard, so they are harmless in an engine that doesn't need them.
// PATCHES.md ("WebRTC spike") has how each was found.

/**
 * `sdp` without retransmission (RTX) streams. WebKitGTK builds a player branch
 * for the RTX stream as well, and that branch never gets a picture, so the whole
 * receiving pipeline waits for it: sound never starts, and video may stop at its
 * first frame. Senders retransmit on the main stream instead.
 */
export function withoutRtx(sdp: string): string {
  const [session, ...media] = sdp.split(/^(?=m=)/m);
  return session + media.map(stripRtx).join("");
}

function stripRtx(section: string): string {
  const payloads = new Set([...section.matchAll(/^a=rtpmap:(\d+) rtx\//gim)].map((m) => m[1]));
  const ssrcs = new Set([...section.matchAll(/^a=ssrc-group:FID \d+ (\d+)/gm)].map((m) => m[1]));
  return section
    .split("\r\n")
    .filter((line) => {
      if (line.startsWith("a=ssrc-group:FID")) return false;
      const [, attribute, id] = /^a=(rtpmap|fmtp|rtcp-fb|ssrc):(\d+)/.exec(line) ?? [];
      return !(attribute === "ssrc" ? ssrcs : payloads).has(id);
    })
    .map((line) =>
      line.startsWith("m=")
        ? line
            .split(" ")
            .filter((field, i) => i < 3 || !payloads.has(field))
            .join(" ")
        : line,
    )
    .join("\r\n");
}

/** Replace `RTCPeerConnection` with one that has the workarounds. */
export function installWebRtcWorkarounds(): void {
  if (typeof RTCPeerConnection !== "function") return;
  window.RTCPeerConnection = class extends RTCPeerConnection {
    constructor(configuration?: RTCConfiguration) {
      // webrtcbin doesn't implement "balanced", WebRTC's default, and falls back
      // to one transport per track. A browser puts them all on one, so only the
      // first track would connect.
      super({ ...configuration, bundlePolicy: "max-bundle" });
      // It offers TCP candidates but receives nothing on them: ICE connects, DTLS
      // never does, and whether TCP or UDP wins is a race. Only hand out the UDP
      // ones. This listener is the first, so it runs before the app's.
      this.addEventListener("icecandidate", (e) => {
        if (/ tcp /i.test(e.candidate?.candidate ?? "")) e.stopImmediatePropagation();
      });
    }

    // It commits to a codec when it writes the offer, H.264 first, and sends that
    // even if the answer refuses it. So offer only VP8, which every browser has to
    // support. `setCodecPreferences` numbers payload types from 96 each time and a
    // later track continues from there, so video has to be added before audio, or
    // both get 96 and neither arrives.
    override addTrack(track: MediaStreamTrack, ...streams: MediaStream[]): RTCRtpSender {
      const added = this.getSenders().find((s) => s.track === track);
      if (added) return added;
      if (track.kind === "audio") {
        for (const video of streams.flatMap((s) => s.getVideoTracks())) this.addTrack(video, ...streams);
      }
      const sender = super.addTrack(track, ...streams);
      if (track.kind === "video") {
        const vp8 = RTCRtpSender.getCapabilities("video")?.codecs.filter((c) => c.mimeType === "video/VP8");
        const transceiver = this.getTransceivers().find((t) => t.sender === sender);
        if (vp8?.length) transceiver?.setCodecPreferences(vp8);
      }
      return sender;
    }

    override setRemoteDescription(description: RTCSessionDescriptionInit): Promise<void> {
      const { type, sdp } = description;
      return super.setRemoteDescription(type === "offer" && sdp ? { type, sdp: withoutRtx(sdp) } : description);
    }
  };
}

/**
 * Show a camera or screen you opened yourself. If `video` gets the stream just as
 * a camera that was off starts, WebKitGTK sometimes misses the first picture and
 * then never shows any, so attach the stream again when none comes. Not for the
 * other side's stream: that one may take its time.
 */
export function showCapture(video: HTMLVideoElement, stream: MediaStream, tries = 5): Promise<void> {
  video.srcObject = stream;
  if (tries > 1) {
    window.setTimeout(() => {
      if (video.srcObject !== stream || video.readyState >= HTMLMediaElement.HAVE_METADATA) return;
      video.srcObject = null;
      void showCapture(video, stream, tries - 1);
    }, 1000);
  }
  // Attaching again, or something else, interrupts this one: not a failure.
  return video.play().catch((e: unknown) => {
    if ((e as Error).name !== "AbortError") throw e;
  });
}
