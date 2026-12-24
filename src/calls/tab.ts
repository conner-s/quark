// Settings → Calls. The registry lists it only in a build with calls (see
// vite.config.ts); its contents load on first open, so other builds carry neither.

import type { SettingsTab } from "../ui/settings/types.js";

export const callsTab: SettingsTab = {
  id: "calls",
  label: "Calls",
  async build(ctx) {
    const { buildCallSettings } = await import("./settings_tab.js");
    await buildCallSettings(ctx);
  },
};
