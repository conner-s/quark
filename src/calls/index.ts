// Calls, for the rest of the app: `mountCalls` from main.ts, and `calls` for the
// actions (run.ts). Only builds with calls load this.

import "./panel.css";
import "./calls.css";
import type { AppComponents } from "../ui/App.js";
import { AppState } from "../app/state.js";
import { Calls } from "./controller.js";
import { installWebRtcWorkarounds } from "./webkitgtk.js";

export const calls = new Calls();

export function mountCalls(components: AppComponents): void {
  installWebRtcWorkarounds();
  calls.mount(components);
  // This loads by itself, so the session may be up already.
  if (AppState.get("loggedIn")) void calls.start();
  AppState.on("loggedIn", (_key, loggedIn) => {
    if (loggedIn) void calls.start();
  });
}
