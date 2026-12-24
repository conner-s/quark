import { defineConfig } from "vite";
import { resolve } from "path";

const host = process.env.TAURI_DEV_HOST;

export default defineConfig(async () => ({
  resolve: {
    alias: {
      "@": resolve(__dirname, "src"),
    },
  },
  // Workers build as ES modules: the default, iife, can't code-split, and the
  // highlighting worker (src/ui/code_highlight.worker.ts) loads the
  // highlight.js core and each grammar as chunks of their own.
  worker: {
    format: "es",
  },
  // Fork spike (PATCHES.md): when asked, offer Settings → Calls and bundle the
  // WebRTC test page. The dev server serves the page either way, at
  // /src/spike/webrtc.html.
  define: { "import.meta.env.QUARK_CALLS": JSON.stringify(!!process.env.QUARK_WEBRTC_SPIKE) },
  build: process.env.QUARK_WEBRTC_SPIKE
    ? {
        rollupOptions: {
          input: [resolve(__dirname, "index.html"), resolve(__dirname, "src/spike/webrtc.html")],
        },
      }
    : undefined,
  clearScreen: false,
  server: {
    port: 1450,
    strictPort: false,
    host: host || false,
    hmr: host
      ? {
          protocol: "ws",
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      ignored: ["**/src-tauri/**"],
      followSymlinks: false,
    },
  },
}));
