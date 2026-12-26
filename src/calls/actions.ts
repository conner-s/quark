// What calls add to the action registry (src/app/registry.ts), in builds that
// have them. Data only: `run.ts` carries the actions out.

import type { ActionEntry } from "../app/registry.js";

/** The bar, the header button and the guest link are only drawn on desktop. */
const NO_TOUCH = "Calls work only in the Linux desktop build so far (PATCHES.md).";

export const CALL_ACTIONS: readonly ActionEntry[] = [
  {
    id: "call-join",
    description: "Join this room's call, or turn calls on",
    requires: ["room", "desktop"],
    command: { name: "call" },
    bindings: [{ sequence: "gc", context: "global" }],
    chrome: ["room-header"],
    parityExempt: NO_TOUCH,
  },
  {
    id: "call-answer",
    description: "Join the call that is ringing",
    requires: ["session", "desktop"],
    bindings: [{ sequence: "ga", context: "global" }],
    parityExempt: NO_TOUCH,
  },
  {
    id: "call-decline",
    description: "Stop the ringing without joining",
    requires: ["session", "desktop"],
    bindings: [{ sequence: "gn", context: "global" }],
    parityExempt: NO_TOUCH,
  },
  {
    id: "call-leave",
    description: "Leave the call",
    requires: ["session", "desktop"],
    command: { name: "hangup" },
    bindings: [{ sequence: "gq", context: "global" }],
    parityExempt: NO_TOUCH,
  },
  {
    id: "call-mute",
    description: "Call: mute or unmute your microphone",
    requires: ["session", "desktop"],
    bindings: [{ sequence: "gm", context: "global" }],
    parityExempt: NO_TOUCH,
  },
  {
    id: "call-camera",
    description: "Call: turn your camera on or off",
    requires: ["session", "desktop"],
    bindings: [{ sequence: "gv", context: "global" }],
    parityExempt: NO_TOUCH,
  },
  {
    id: "call-share",
    description: "Call: share your screen, or stop",
    requires: ["session", "desktop"],
    bindings: [{ sequence: "gs", context: "global" }],
    parityExempt: NO_TOUCH,
  },
  {
    id: "call-layout",
    description: "Call: above the chat or beside it",
    requires: ["session", "desktop"],
    bindings: [{ sequence: "gl", context: "global" }],
    parityExempt: NO_TOUCH,
  },
  {
    id: "call-pin",
    description: "Call: pin the next video, so that it is the one shown large and hovering",
    requires: ["session", "desktop"],
    bindings: [{ sequence: "gp", context: "global" }],
    parityExempt: NO_TOUCH,
  },
  {
    id: "call-popout",
    description: "Call: open the video in a window that stays on top",
    requires: ["session", "desktop"],
    bindings: [{ sequence: "go", context: "global" }],
    parityExempt: NO_TOUCH,
  },
  {
    id: "call-link",
    description: "Copy a link that lets anyone join this room's call from a browser",
    requires: ["room", "desktop"],
    command: { name: "call-link" },
    parityExempt: NO_TOUCH,
  },
  {
    id: "call-new-link",
    description: "Make this room's old guest links stop working",
    requires: ["room", "desktop"],
    command: { name: "call-new-link" },
    parityExempt: NO_TOUCH,
  },
  {
    id: "call-test",
    description: "Test calls against a browser, without a room",
    requires: ["desktop"],
    command: { name: "call-test" },
    chrome: ["settings"],
    parityExempt: NO_TOUCH,
  },
];
