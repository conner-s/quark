# Carried Patches

Patches maintained on `integration` that are **not** going upstream. Each entry states
*why*, so it can be confidently deleted once the reason expires.

Everything else on `integration` is upstream-bound and lives on its own PR branch — see
[CONTRIBUTING-FORK.md](CONTRIBUTING-FORK.md) for the layout and the sync loop.

Last reconciled against `upstream/main` on **2026-12-08** (`dc818ec`, v0.24.0 — `v0.24.0` tagged upstream).

## Carried

| SHA | Files | What | Why not upstreamable | Added |
| --- | --- | --- | --- | --- |
| `85d2034` | `design/`, `.design-sync/`, `scripts/extract-ds-slice.mjs`, `scripts/validate-ds-bundle.mjs` | Hand-authored design-system bundle consumed by claude.ai/design | Tooling for one contributor's design workflow. No upstream consumer, and it would obligate upstream to keep the slices in sync with `src/style/base.css` on every CSS change. Re-checked 2026-11-23: upstream touched nothing under `design/`, `.design-sync/` or the two scripts in `acc2f41..8b5106e`; #139's theme editor still edits end-user theme TOML, not a design bundle. **The bundle is stale, and more so this sync:** `1623bdd` swapped the `--border-*` glyph tokens for `--frame-line/width/radius` and dropped `--thread-view-width`, #134 removed four `thread-inline__`/`thread-view__` classes the InputBar, RoomListEntry and MessageRow slices still use, and `base.css` changed again by +667/−247 (emoji picker, packs, user colours, space badges). `validate-ds-bundle.mjs` passes because it checks only internal consistency. Re-extract on the next design sync. | 2026-07-31 |
| `da9d39b` | `design/components/Overlays/ContextMenu/`, `design/README.md`, `design/styles.css` | ContextMenu card + slice for the design bundle | Same reason as `85d2034` — it is a component card inside that bundle. Split out of `25b9a15`; the `DESIGN.md` + `src/` half is now `feat/context-menu-registry`. The card predates the registry port and the Undo/Redo rows; its CSS slice should be re-extracted from `base.css` on the next design sync. | 2026-07-31 |
| `83794a8` | `src-tauri/deny.toml` | cargo-deny config: bans the hijacked arrayref/internment/append-only-vec releases and the attacker's typosquats, denies yanked crates, unknown git sources and non-crates.io registries | The `[bans].deny` list is generated from `~/Projects/rust-tooling/denylist.txt`, a machine-local source shared with a pre-commit hook and a Claude Code guard. Nothing upstream runs `cargo deny`. Was committed straight onto `integration` with no PR branch; recorded here 2026-10-02. If upstream ever wants it, the generic half (`yanked`, `unknown-git`, `allow-registry`) stands alone without the local denylist. Re-checked 2026-11-23: upstream's `Cargo.lock` changed only the `quark` version line in `acc2f41..8b5106e`; `cargo-deny 0.19.6 check bans sources` passes; nothing upstream references cargo-deny; `denylist.txt` and `[bans].deny` list the same 9 entries. | 2026-08-31 |
| `fedcfe2` | `nix/package.nix` (one `env.CARGO_PROFILE_RELEASE_LTO` line) | Nix package builds with thin LTO instead of `Cargo.toml`'s fat LTO. Fat LTO spends 333s of a 531s release build linking the binary on one core; thin brings the full build to 177s (measured 2026-10-02, 24 cores). Source branch: `carry/nix-thin-lto`. | Trades binary size for build time, which only makes sense for a flake installed on our own machines. Upstream's flake output is for everyone, and `Cargo.toml` keeps fat LTO for the installers and the Android `.so`. `nix/package.nix` is upstream-owned, so a sync can conflict on the hunk next to `OPENSSL_NO_VENDOR`. Re-checked 2026-11-23: `Cargo.toml` still `lto = true`; upstream's only `package.nix` edit was the `pnpmDeps` hash, so the hunk still follows `OPENSSL_NO_VENDOR`; evaluates to `"thin"`. The wrapped binary was 79 MB on the 2026-11-05 tree; the 55 → 63 MB figures were measured on the 2026-10-02 tree. | 2026-10-02 |
| `1df86cb` | `.claude/skills/fork-sync/` | `fork-sync` skill: previews the sync by replaying `integration` and every branch onto the new upstream in memory, re-tests each row's premise in this file, reports a verdict and recommendation per block, then rebuilds from a scripted rebase todo. Source branch: `carry/fork-sync-skill`. | It automates *this* file's sync loop and reads this file's columns, so it is meaningless upstream for the same reason as the fork docs. Re-checked 2026-11-23: upstream changed nothing under `.claude/` (its skills are still `run-app` and `version-bump`). Because the skill lives only on `integration`, it is invisible to sessions whose checkout is based on `main` — run syncs from a checkout of `integration`. | 2026-10-20 |
| `08d1ac3` | `.claude/skills/upstream-pr/` | `upstream-pr` skill: inventories every `fix/*` and `feat/*` branch riding on `integration` (stacking, stale base, carried leaks, version, push state, existing upstream PRs, this file's row), finds `integration` commits whose branch was deleted and offers to recreate it (`orphans.sh`, `d08b578`), offers the ready ones as a multi-select, then proves each stands alone, bumps it, writes the body and opens one upstream PR per branch. It records each opened PR in this file's *Status* column. Source branch: `carry/upstream-pr-skill`. | Same reason as `fork-sync`: it drives this file's upstream-bound table and the fork's push-then-PR hand-off, which mean nothing upstream. | 2026-12-09 |
| `abcdb1d` | `t3.json` | T3 Code project file: `iconPath` points at `src-tauri/icons/128x128.png`, so the project shows the Quark icon in T3 Code's sidebar. T3 Code's built-in search (`favicon.*`, `public/`, `app/`, `assets/`, `index.html`'s `<link rel="icon">`) reaches none of Quark's icons, which live only under `src-tauri/icons/`. | Configuration for one contributor's editor. Upstream doesn't use T3 Code, and a root `t3.json` would ask it to maintain a file for a tool nobody upstream runs. | 2026-11-25 |
| `e6e52ac` | `src-tauri/src/matrix/packs.rs` (`get_room_packs`), `src-tauri/src/matrix/rooms.rs` (`is_creator`) | The creator of a version 12 room or space can edit its emoji and sticker packs. matrix-sdk 0.9 doesn't know that creators are above the power levels, so a new space's Emoji tab was read-only for whoever made it. `is_creator` came from `src-tauri/src/calls/rooms.rs`, which still uses it. Source branch: `carry/pack-editor-room-v12`. | Upstream already has it: its newer matrix-sdk counts creators in `user_can_send_state` (seen at `8d9fef6`). **Drop the `packs.rs` hunk at the sync that brings that SDK**, and `is_creator` too if calls no longer need it. | 2026-12-25 |
| *(tip of `integration`)* | `PATCHES.md`, `CONTRIBUTING-FORK.md` | This file and the fork workflow guide | They document *our relationship to upstream*, which is meaningless in the upstream repository. Deliberately listed without a SHA: the commit is near the tip of `integration` and its SHA changes on every rebase. | 2026-08-10 |
| *(tip of `integration`)* | `CLAUDE.md` | Fork-layout section, plus fork notes on the branching, versioning and macOS-build instructions | Same reason — it describes the fork's branch topology. **Kept as its own commit** because unlike the two files above, `CLAUDE.md` is upstream-owned and upstream edits it. Isolating it means resolving one small commit rather than untangling it from the fork-only docs. Re-checked 2026-11-23: upstream did not touch `CLAUDE.md` in `acc2f41..8b5106e`. | 2026-08-11 |

## Calls (carried)

Calls in rooms, off unless the build asks for them. Matrix says which room has a call and who
is in it, so everyone in the room sees that without joining; sound and picture go directly
between the people in the call through the VDO.Ninja SDK, and someone without Quark can join
from a browser with a guest link. It started 2026-12-16 as a spike that only proved WebKitGTK can
do this (`spike/webrtc`, folded in 2026-12-20); calls in rooms were added 2026-12-25.

**Why it is not upstreamable:** `DESIGN.md` rules calls out, it needs a WebKitGTK that no binary
cache has, and it pulls in a third-party SDK. It is cut from `integration`, not `upstream/main`,
and carried like the rest of this list.

Off by default: the Nix package builds it only with `withWebRTC = true` (cargo feature
`webrtc-spike`; `QUARK_WEBRTC_SPIKE=1` for the frontend build). No other build has any of its
code, keys or commands.

**In the room's state.** Two events, not encrypted even in an encrypted room: the homeserver's
admin and everyone in the room can read them.

| Event | State key | Content |
| --- | --- | --- |
| `tel.quark.call` | `""` | `room` and `password` on VDO.Ninja. Its presence means calls are on. Turning them on also lets everyone send the event below, so it needs an admin, once per room. `:call-new-link` writes a new one, which ends old guest links. |
| `tel.quark.call.member` | `_@user:server_DEVICE` | `stream_id`, `muted`, `camera`, and in ms counted from when the server got it, `since_join` (back) and `expires` (forward), so that nobody's clock matters. Emptied on leaving, and when Quark's window closes. Lasts 5 minutes and is renewed every 3, so a Quark that crashed drops out by itself, or when it next starts. The key starts with `_` because homeservers reject `@user:server` followed by anything. |

**On screen.** `gc` or `:call` joins (and offers to turn calls on), `gm` `gv` `gs` mute, camera and
screen, `gl` puts the call above or beside the chat, `gq` or `:hangup` leaves, `:call-link` copies
the guest link. A stream nobody in the room claims is labelled a guest; that name proves nothing.
From the "Quark call interface" design. Not built yet: push to talk, volume per person,
anything on phones, macOS or Windows (untested there).

**Watching.** `gp` pins a video (large in the call), and a shared screen goes large by itself. While
another room is open, a video hovers over Quark if anyone but you has one: the pinned one, else a
screen. It is the call panel itself, shrunk to one tile, because taking a playing video out of the
page pauses it. `go` opens a video in a window of its own that stays on top: `window.open()` with a
blank page, which `popout.rs` gives a view in the same web process, so it can show the same stream.
No other page gets a window.

**Ringing.** Joining an empty call calls the room; no event says so separately. It rings for 30
seconds in direct messages (Settings → Calls can make that every room, or nothing), and other rooms
get one quiet notice. `ga` joins, `gn` is "not now", which also keeps that room quiet for two
minutes. While Quark isn't focused there is a desktop notification with the same two buttons.
Muted rooms, notifications being off, and being in that call on another device all mean silence.

| Files | What |
| --- | --- |
| `src-tauri/src/calls.rs`, `src-tauri/src/calls/{rooms,ring,popout}.rs` (new) | `calls.toml`; WebKitGTK's `enable-media-stream` and `enable-webrtc`; microphone, camera and screen access; VDO.Ninja's two hosts added to `connect-src` before Tauri starts; the test window. `rooms.rs` reads and writes the two events above. `ring.rs` puts up the desktop notifications, over GTK's D-Bus because Tauri's have no buttons on desktop. |
| `src/calls/` (new) | `controller.ts` (joining, leaving, what to draw), `rooms.ts` (who is in which call), `session.ts` (the SDK), `media.ts` (what you send), `view.ts` + `calls.css` and `panel.ts` + `panel.css` (how it looks), `feature.ts` + `float.ts` + `popout.ts` (which video is large or hovers, and the two ways to watch it elsewhere), `room_list.ts` (people under a room's row, put back by a `MutationObserver` so that `RoomList` needs no hook), `ringer.ts` (what rings and when), `ring_view.ts` (the card), `sounds.ts`, `actions.ts` + `run.ts` (keys and commands), `webkitgtk.ts` (workarounds), `mock.ts` (browser dev mode), Settings → Calls (`tab.ts`, `settings_tab.*`, `settings.ts`, `devices.ts`). |
| `src/spike/` (new) | The test call, a debugging aid: a call with a browser on vdo.ninja in a window of its own, without Matrix, with four checks and a log to copy. It tells a fault in sound and picture from one in the room. Opened with `:call-test` or from Settings → Calls. |
| `nix/package.nix` | `withWebRTC`, `librice ? null`, `libnice` and `pipewire` arguments; a `webkitgtk` binding (`-DENABLE_WEB_RTC=ON`, plus `openssl` and `librice`) that replaces `webkitgtk_4_1` in `buildInputs`; the feature in `buildFeatures`; `passthru.webkitgtk`; a trailing `lib.optionalAttrs withWebRTC` block that adds PipeWire's and libnice's GStreamer plugins to the wrapper (`webrtcbin` won't start without libnice's), and `rtpmanager`: gst-plugins-good's jitter buffer built on its own with `nix/gst-rtpmanager-arrival-time.patch` (new). **Also the `pnpmDeps` hash**, which moves with the lockfile for every build. |
| `flake.nix` | `packages.quark-webrtc` and `packages.quark-webrtc-dev`, offered only when nixpkgs has `librice` (the flake's own lock does not). |
| `nix/webrtc-dev.nix`, `src-tauri/src/disk_assets.rs` (new) | The fast test build, see below. `disk_assets.rs` is behind `webrtc-spike` and hooks into `.build()` in `lib.rs`: with `QUARK_DIST_DIR` set, the frontend is read from that directory instead of from the binary. |
| `package.json`, `pnpm-lock.yaml` | `@vdoninja/sdk` 1.6.2, pinned. Loaded when the first call starts. |
| `src-tauri/Cargo.toml`, `src-tauri/src/lib.rs`, `src-tauri/src/matrix/room_list_watch.rs`, `vite.config.ts` | Small hooks: the `webrtc-spike` feature; `mod calls`, ten commands, `calls::setup` before `devtools::apply`, and `calls::allow_connections` around the context; one line that hands each sync to `calls::rooms::on_sync`; when `QUARK_WEBRTC_SPIKE` is set at build time, the test page as a second Vite input and `import.meta.env.QUARK_CALLS`. |
| `src/main.ts`, `src/app/registry.ts`, `src/app/keyboard.ts`, `src/app/actions/commands.ts`, `src/ui/settings/registry.ts`, `src/ui/icons.ts` | Small hooks: `mountCalls`; the call actions in `ACTIONS`; `runCallAction` in the two dispatchers; the Calls tab; `strokeIcon` exported. |

Every file but the new paths is upstream-owned, so a sync can conflict on any of the
hooks. The `pnpmDeps` hash will conflict whenever upstream or `feat/code-highlighting`
changes dependencies: regenerate it (`lib.fakeHash`, then `nix build .#quark.pnpmDeps`).

What was found in WebKitGTK 2.54.3, tested 2026-12-24 against Firefox on vdo.ninja, with
virtual PipeWire microphones, speakers and a camera. (WebKit's mock capture devices hide some of
these.) Each has a workaround in `src/calls/` unless it says otherwise:

- **It ignores the codec in the answer.** It commits to one when it writes the offer, H.264
  first, and sends that even if the answer refuses it: the other side gets packets it can't use
  and shows nothing. The page offers only VP8. `setCodecPreferences()` numbers payload types from
  96 every time, so video has to be added before audio or the two collide.
- **A retransmission (RTX) stream stops all incoming sound.** It gets a player branch of its own
  that never prerolls, so the receiving pipeline never starts. The page removes RTX from offers it
  receives.
- Choosing a speaker is off by default (features `ExposeSpeakers`,
  `ExposeSpeakersWithoutMicrophone`, and `SpeakerSelectionRequiresUserGesture` turned off).
  `setSinkId()` does nothing on an element that is playing, and `setSinkId("")` crashes the web
  process, so a change of speaker needs a new element.
- The default bundle policy, "balanced", connects only the first track. The page forces
  `max-bundle`.
- ICE over TCP connects but receives nothing, so calls failed at random (12 of 32). The page
  withholds TCP candidates.
- `webrtcbin` needs libnice's GStreamer plugin, or every `createOffer()` fails. Fixed in
  `nix/package.nix`.
- Any TURN server can crash the web process: `webkitGstWebRTCIceStreamGatherCandidates` passes
  librice more TURN sockets than TURN configs. The page uses none. **No workaround**: a real fix is
  a WebKit patch.
- It can't look up the `.local` names browsers hide their address behind, unless the machine
  resolves mDNS. Calls then depend on the other side reaching this one first, or on its TURN.
- A preview of your own camera can stay blank if it is attached just as a camera that was off
  starts. `showCapture()` attaches it again. (Every cold start before, none of 5 after.)
- **Every network hiccup adds to the delay for good.** WebKit pushes received packets into
  `webrtcbin` without a timestamp (`webkitGstWebRTCIceTransportHandleIncomingData`), so the
  jitter buffer can move its timeline back for a late packet but never forward again. Found
  2026-12-25 from a 1-1.5 s delay in a real call. After network pauses of 0.3, 0.6 and 1.2 s,
  sound and picture from the browser arrived 1.6 s and 1.3 s late and stayed there; with the
  patched `rtpmanager` they are back at 0.37 s and 0.1 s within a few seconds. The proper fix is
  in WebKit: `do-timestamp` on the `ice-src` appsrc in `GStreamerIceTransport.cpp`. Drop the
  patch once WebKit has it. Not fixed: if the whole web process freezes for a second, the sound it
  sends stays about 0.4 s later.
- `MediaRecorder` records nothing. Device ids differ per profile, so devices are also matched by
  name. Only echo cancellation is offered; there is no noise suppression or automatic gain.
- No RTP bandwidth estimation without `gst-plugins-rs`, which is not in the wrapper.

- **A video added to a running call** would get the same payload number as the sound, so a call
  always sends one: a still with your initial while the camera is off (`Still` in `media.ts`).
- Listing devices makes the desktop portal ask about the camera, once, and waits for the answer.
  Joining does it only to find a chosen microphone, and says what it is waiting for.

Not a WebKitGTK bug, though this file used to say so: the camera didn't come back after a screen
share because the SDK's `replaceTrack()` stops the track it replaces. The page gives it clones.

Build and run, with a nixpkgs that has `librice` (nixos-26.11 or newer):

```bash
nix build .#quark-webrtc --override-input nixpkgs nixpkgs   # rebuilds WebKitGTK (big-parallel)
./result/bin/quark                                          # quit any running Quark first
QUARK_CALL_TEST=1 ./result/bin/quark                        # with the test call open from the start
```

### Fast test builds

To try a change, use `quark-webrtc-dev` instead (added 2026-12-25):

```bash
nix run .#quark-webrtc-dev --override-input nixpkgs nixpkgs
```

`quark-webrtc` compiles all 581 crates with thin LTO on every change, even a CSS one. This build is
split into layers (`nix/webrtc-dev.nix`) and rebuilds only the one that changed. It has no LTO, and
Quark's own crate is unoptimised; its dependencies are optimised as usual. Measured on Fabricator:

| Changed | `quark-webrtc` | `quark-webrtc-dev` |
| --- | --- | --- |
| `src-tauri/` | 4m14s | 33s |
| `src/` | same | 10s |
| the wrapper, in `nix/` | same | 2s |
| `Cargo.toml`, `Cargo.lock` or nixpkgs | same | about 2m45s, once |

Judge speed and CPU use on `quark-webrtc`, not on this. If `Compiling` lists more than `quark` after a
change in `src-tauri/`, the two Rust layers have drifted apart (flags, features or environment).

To drop it: delete `src-tauri/src/calls.rs`, `src-tauri/src/calls/`, `src/calls/`, `src/spike/`, `src-tauri/src/disk_assets.rs`,
`nix/webrtc-dev.nix` and `nix/gst-rtpmanager-arrival-time.patch`, revert the hooks,
`pnpm remove @vdoninja/sdk`, and put the `pnpmDeps` hash back.

## Retired carried patches

| Was | What | Why it is gone |
| --- | --- | --- |
| `a601bb4` | Version `0.18.0` across all six version-carrying files | **Dropped 2026-08-20.** Upstream reached `0.18.0` itself, so the bump was a no-op. This was the patch that conflicted on every single sync; retiring it removes that friction entirely. Do **not** re-add a fork version bump — take upstream's number until upstream's line and ours actually diverge. |

## Upstream work riding on `integration`

Not carried patches — these are on `integration` only so local builds have them before
they land in `upstream/main`. Each has its own branch and should be dropped from
`integration` once merged upstream.

| Block | Branch | Boundary SHA | Rebase onto `dc818ec` | Status |
| --- | --- | --- | --- | --- |
| mold linker in the devShell | `feat/nix-mold-linker` | `f3e32e2` | clean | PR [#175](https://github.com/MCPlummet/quark/pull/175) opened 2026-12-09, with no bump: nothing the app ships changes, as with upstream's own #165. Re-checked 2026-11-23: upstream touched none of `flake.nix`, `flake.lock`, `.cargo/`, `.github/`; root `.cargo/config.toml` still carries only the swift-rs `[env]` entry. On upstream + branch the devShell exports `-C link-arg=-fuse-ld=mold` (mold 2.40.4); both the x86_64-linux and aarch64-darwin devShells evaluate. Re-checked 2026-12-08: upstream still touched none of `flake.nix`, `flake.lock`, `.cargo/`. |
| pnpm settings → `pnpm-workspace.yaml` | `fix/pnpm-minimum-release-age` | `20c68ff` | clean (`package.nix` shared: upstream's #164 `pnpm_10_latest` sits beside the fileset lines) | PR [#173](https://github.com/MCPlummet/quark/pull/173) opened 2026-12-09, with no bump: nothing the app ships changes, as with upstream's own #165. The old premise — that `pnpm@10.32.1` ignores `pnpm.onlyBuiltDependencies` in `package.json` — was wrong (corrected 2026-10-20): the value is `minimumReleaseAge` (7 days) plus readiness for the pnpm that drops the field. Re-checked 2026-11-23: upstream's new dependency `fflate` 0.8.3 (#146) was published 2026-05-16, and `smol-toml` moved to `dependencies`; both pass the gate. The replayed `package.json` keeps both and drops `pnpm.onlyBuiltDependencies`. `pnpm install --frozen-lockfile` passes on 10.32.1 on upstream + branch. `pnpmDeps` matches upstream's hash (`/aoG4…`) with the yaml in the fileset under 10.32.1 and 10.34.5 (`--rebuild`). The patch's "REQUIRED here" comment on the `pnpmDeps` fileset overstated it — the yaml is load-bearing for the main `src` fileset (where `onlyBuiltDependencies` now lives), not for the fetcher. Reworded 2026-12-09 in a second commit (`e112a8a` on the branch). **Out of order:** on `integration` that commit is `d7996cc`, above the carried patches, until the next sync moves it down. Re-checked 2026-12-08: `pnpm-lock.yaml` and `package.json` unchanged upstream; #164 changed which pnpm builds `pnpmDeps`, not its fileset. |
| Converged context menus, ported onto the action registry (5 commits) | `feat/context-menu-registry` | `3e55303` | clean (`DESIGN.md` shared, different sections) | PR [#177](https://github.com/MCPlummet/quark/pull/177) opened 2026-12-09; bump `68a904b` (v0.25.0) is on the branch only. **Replaces `feat/context-menu`**, which upstream's registry rewrite (`f848c9b`) made unrebaseable. The port keeps the old shell (`ContextMenu.ts`, CSS) nearly verbatim and moves the content into `registry.ts`: a `compose` surface, `MENU_SECTIONS`, and `whenUnavailable` / `chip` / `hint` on `MenuSpec`. Accelerators parse hints with the keymap's own chord helpers. Paste is built on upstream's attachment tray (`Input.pasteFromClipboard` over `_handlePaste`/`attachFiles`); the third commit starts the Paste row's clipboard reads inside the click (the same WebKit gesture fault as the AbortError row); the fourth gives `save-image-photos`/`save-image-file` their own `save` section; the fifth passes `selectionWithin(row)` from `ThreadView` so thread-panel menus get the selection rows. **Rework 2026-11-23:** upstream #158 (#117) owns compose undo/redo (`ComposeHistory`, actions `compose-undo`/`compose-redo`, per-room history via `switchContext`), so the branch's own undo stack (`pushUndoSnapshot`, `_undoStack`, `resetUndoHistory`, its duplicate `compose-undo` entry) is gone. The compose menu's Undo and Redo rows now sit on upstream's actions (group 5, no hint — the live keymap supplies it; `Input.canRedo()` and a `ComposeHistory.canRedo` getter added). "Discard draft" while editing a message is labelled "Cancel edit" and calls upstream's `cancelEdit()`, which restores the draft the edit set aside; otherwise it discards and one Undo brings the text back. DESIGN.md's Compose undo paragraph now names the desktop menu rows. Re-checked 2026-11-23: upstream has no compose menu, `MENU_SECTIONS`, section/chip rows; every helper and CSS token the branch uses still exists; `openQuickReactPicker` was renamed `openReactionPicker` (#145, `f6f4e0d`). Earlier resolutions still hold: `showMessageMenu(eventId, x, y, surfaceOnly)` from `ca29492` gains the branch's `selection` argument, copy-as-quote, search-web/copy-selection and the `message · <sender>` title; `findLoadedEvent` replaces the branch's buffer lookup; #142's `create` surface sits beside `compose`. `tsc` + 2141 tests pass on `8b5106e` + branch. **Known gap:** with attachments staged during an edit, Esc's first press clears the tray but the Cancel edit row does not. No version bump yet (minor: `0.25.0`). The old branch is pinned by `archive/feat-context-menu-pre-registry`. |
| GPU rendering on Linux (2 commits) | `fix/linux-gpu-rendering` | `b5a30a8` | clean (`lib.rs` shared: upstream only adds `mod ios_keychain`) | PR [#169](https://github.com/MCPlummet/quark/pull/169) opened 2026-12-09; bump `f8aa0ae` (v0.24.1) is on the branch only. Upstream set `WEBKIT_DISABLE_DMABUF_RENDERER=1` and `GDK_BACKEND=x11` unconditionally, so on AMD/Intel WebKit loaded no GL driver and rasterised every frame in software on the web process's main thread: ~17% idle CPU on the UI main thread and 7–22% on the web process, jittery scrolling, keystrokes queueing. Now explicit env values win, and DMA-BUF is only disabled when a DRM device is bound to NVIDIA (the check `nix/package.nix` already did). Measured 2026-10-13 on an RX 9070-class card: both main threads ~1–2% idle, inline video plays. X11 stays the default for now: tao 0.35 gave the window a GTK `HeaderBar` on Wayland, but upstream's Tauri 2.12 brings tao 0.37, which only installs a titlebar when `decorations` is false (ours is true). Read from source, not tested: before the PR, run `GDK_BACKEND=wayland` on KDE, and if Breeze decorations appear, drop the X11 default on this branch or in a follow-up. Re-checked 2026-11-23: upstream still sets both unconditionally (`lib.rs:53`, `main.rs:7`); its `lib.rs` changes in `acc2f41..8b5106e` are new command registrations and the user-colour cache only. No version bump yet (patch). Re-checked 2026-12-08 on `dc818ec`: still unconditional, `lib.rs:55` (`WEBKIT_DISABLE_DMABUF_RENDERER`) and `main.rs:7` (`GDK_BACKEND`). |
| AbortError toast on video scrub | `fix/media-abort-toast` | `77b19d8` | clean (`main.ts` shared: #163 moved the GIF pause code into `gif_pause.ts`, context only) | PR [#170](https://github.com/MCPlummet/quark/pull/170) opened 2026-12-09; bump `83205f2` (v0.24.1) is on the branch only. Scrubbing, or rapid play/pause in WebKit's native `<video>` controls, rejects an interrupted `play()` with `AbortError` that no app code can catch, so the global handler toasted "Unhandled error: AbortError". The handler now ignores `AbortError` by name — the controls run in their own script world, so `instanceof DOMException` fails. Re-checked 2026-11-23: upstream's `main.ts` changes add space-badge and user-colour wiring only; the `unhandledrejection` handler is untouched and upstream `src/` has no `AbortError` handling. Android's WebView plays inline `<video>` through the loopback server (#133) — untested for the same leak. No version bump yet (patch). Re-checked 2026-12-08: `git grep AbortError upstream/main -- src` finds nothing; the handler is unchanged upstream. |
| Fenced code blocks: compose, sanitize, highlight, `[colors.syntax]` (6 commits) | `feat/code-highlighting` | `9802214` | clean (`nix/package.nix`, `DESIGN.md` shared; upstream's #164 says the `pnpmDeps` hash reproduces under both pnpm builds) | PR [#176](https://github.com/MCPlummet/quark/pull/176) opened 2026-12-09; bump `3586da1` (v0.25.0) is on the branch only. Re-checked 2026-11-23: upstream has no `hljs`, `highlight.js`, `colors.syntax`, `--syntax-` or `language-` anywhere; `renderMessageText` is still at `src/ui/message_body.ts:86`. Theming goes through #139's `themeToCssVars` and `THEME_SCHEMA` (`share.ts`) as before. Resolutions this sync: #12 (`70e576a`, `d067378`) scoped custom emoji per room, so `prepareOutgoingBody(raw, roomId)` maps prose through `replaceUnicodeEmojiShortcodes(p, roomId)`, and the tests use `seedShortcode` / `_shortcodeToMxcEverywhere` (upstream removed `_shortcodeToMxc`); our stashed emoji `<img>` takes upstream `7d6942b`'s `height="32"`; `applyTheme` strips absent syntax props before dispatching upstream's `quark:theme-applied`, so listeners see the final state. #146's theme import keeps `[colors.syntax]` (Rust `save_custom_theme` only checks for a TOML table; `import.ts` goes through `completeTheme`). **Share links (decided 2026-11-23):** #146's frozen v1 dictionary is Phosphor *without* a syntax table, so every builtin's link now measures 447–535 characters (226–288 without syntax; Phosphor itself 274). The length test's bound is raised to 600 with the reason in a comment, the pinned `NORD_V1` test compares against Nord with its syntax table removed, and DESIGN.md and `share.ts` give the measured numbers. No v2 dictionary — that would need upstream's agreement (byte `0x02` is reserved for it). `src/theme/share_dictionary.ts`'s header comment ("~1,470 characters to ~250") is now stale but left alone, as that file is marked frozen. `pnpmDeps` = `sha256-YgaQP+OY189pERY0OGMfJIPj//+p42DMdye8LRXTCEU=` (upstream's lock — `fflate`, `smol-toml` — plus highlight.js; verified by `nix build .#quark.pnpmDeps`). `tsc` + 2308 tests pass on `8b5106e` + branch. `docs/demo` and `docs/theme` were rebuilt 2026-12-09 in a final `chore(site)` commit (`783d75c` on the branch, built with `package.json` at 0.25.0). **Out of order:** on `integration` that commit is `87fb627`, above the carried patches, until the next sync moves it down. No version bump yet (minor: `0.25.0`). |
| Old and plain-text fenced messages drawn as code blocks (1 commit, 5 review fixes) | `feat/plain-body-code-blocks` | `8d5744d` | clean onto the rebased `feat/code-highlighting` | Draft PR [#181](https://github.com/MCPlummet/quark/pull/181) opened 2026-12-09, carrying #176's commits; no bump or site rebuild of its own until #176 merges and it is rebased onto `main`. Rebased onto the parent's new tip for the PR, so the branch commit is now `f635784`. Stacked on `feat/code-highlighting`, so it opens with or after that PR. Its one-render-path refactor landed upstream as `renderMessageText` (`1623bdd`); `renderPlainBody` and `repairTextFences` hang off it, and a fenced emoji-only message draws as code, not at emoji size. `tsc` + 2356 tests pass on `8b5106e` + both branches; `RUSTFLAGS=-Dwarnings cargo test` passes (701). No version bump yet (minor). **Review fixes 2026-12-15:** upstream's review found a quadratic fence regex (a 32K-backtick message took ~0.7 s per render) and that the repair never compared the code. The branch is rebased onto `4d11812` with five fixes, bump v0.26.0 and a `docs/demo` rebuild (tip `1d10920`); the fixes ride here as `c142001`..`8d5468d`, above the original block and below the carried patches. |
| Reaction hover card: who reacted (1 commit) | `feat/reaction-tooltip` | `3fbde36` | clean (`DESIGN.md` shared). If a `Timeline.ts` import conflict with `feat/code-highlighting` recurs, resolve as `paintUserColor`, `{ isMobile }` from `mobile.js`, `withoutCode` — an older rerere record brings back the unused `viewportPan`; don't take it | PR [#178](https://github.com/MCPlummet/quark/pull/178) opened 2026-12-09; bump `758b844` (v0.25.0) is on the branch only. Hovering a reaction chip, in the timeline or the thread panel, lists who reacted in the card the read receipts use. The backend always sent `senders`; every IPC-to-chip mapping goes through `_toReactionChips`. The receipt card moved out of `Timeline` into `src/ui/UserListCard.ts`, one instance per surface, because `ThreadView` is mounted beside the timeline's list rather than in it. The card caps at 15 rows ("and N more") — for receipts too. Re-checked 2026-11-23: upstream still names no reactors anywhere (only the chip's aria-label count, `Reactions.ts:38`); #154 colours only message groups and thread rows, not receipts or this card — colouring the card with `paintUserColor` is an optional follow-up. `tsc` + 2080 tests pass on `8b5106e` + branch. No version bump yet (minor: `0.25.0`). |
| Room-list tabs: All Rooms, custom tabs, shortcut tabs, room tags (11 commits) | `feat/room-list-tabs` | `ec51857` | clean (`DESIGN.md`, `commands.rs`, `lib.rs` shared). **Integration-only line:** the tab menu passes `` { title: `tab · ${view.label}` } ``; upstream's `ContextMenu.show` takes no title, so the PR branch has none | PR [#179](https://github.com/MCPlummet/quark/pull/179) opened 2026-12-09; bump `140882c` (v0.25.0) is on the branch only. The space strip's Home / DMs / Group Rooms entries become *tabs* drawn from `tel.quark.room_views` global account data, plus a built-in All Rooms (every joined room; on desktop Home opens the DM canvas, so the full list was otherwise only on screen at startup) and the user's own. Each tab filters (DMs, all / unspaced / chosen-space rooms, tags, unread only, hide muted), groups (kind, space, tag) and sorts (recent, unread, name, by hand). Built-ins are editable, hideable and resettable, not deletable; Home can be a list instead of the canvas. Hand-sorted tabs reuse #142's drag / `J`·`K` reorder through a section `orderKey` separate from `spaceId`, so a drag in a tab grouped by space never writes the space's `m.space.child` order. Room tags (`m.tag`): Favourite/Unfavourite menu rows, `:tag`/`:untag`, a Tags field in Room settings; `set_room_tag`, `RoomInfo.tags`, and `m.tag` / `tel.quark.room_views` now signal a room-list refresh. Replaces `pseudo_spaces.ts` with `room_views.ts` + `view_store.ts`. Checked 2026-11-23: no upstream PR, branch or issue covers tabs, tags or strip reordering. Dragging works in every tab: the first move in a tab sorted any other way makes it hand-sorted, seeded from the order shown (the first build only let hand-sorted tabs drag, which read as "drag is broken"). A right-click or long press on the strip's empty space opens a `strip` menu (New tab, Edit tabs, New space) instead of the webview's Back / Forward / Reload. The room list header names the tab (or space) instead of "Rooms", and for a tab shows its sort as a button opening every sort and grouping plus Edit tab (`:sort`, `:group`; a new `room-list-header` chrome surface in the parity maps). **Fixed after first use:** custom tabs vanished on restart (a restored session loads the room list before `setupKeyboard`, and the view store was wired only in `bindRoomViews`), and a tab change made then wrote the built-ins over the account's tabs. The store now defaults to the real IPC, the first change of a session waits for one `fetch_room_views` read from the homeserver (refused with an error if it fails), and an empty store never undoes a set already seen; `view_store.startup.test.ts` pins the restart order (red on the old store). **Shortcut tabs (added 2026-11-26, `af18ffb`):** a custom tab can open one room or DM instead of listing (`RoomView.roomId`, stored as `room_id` + `avatar`); selecting it opens the room, and the strip draws the room avatar or the DM partner's profile picture (looked up with `get_room_members`, once per room avatar). Made from the editor's new *opens* row, the room menu's **Add as tab**, or `:pintab [room-id]`. Frontend only. Onto `integration` one conflict, the same `keyboard.ts` room-menu `{ title }` line as above (keep both). The mock dev mode binds before its first load, which is why the Playwright checks missed it. `tsc` + 2155 tests pass on `78a3658` + branch (2528 on `integration`); `RUSTFLAGS=-Dwarnings cargo test` passes (691). Drag (All Rooms, DMs, a space) and the strip menu checked with Playwright's WebKit against the mock dev server; **not yet tried in the Tauri app with a real account.** No version bump yet (minor: `0.25.0`). |
| Opt-in Web Inspector behind a setting (1 commit) | `feat/debug-options` | `34f0b3b` | clean (`Cargo.*`, `commands.rs`, `lib.rs`, `nix/package.nix`, `DESIGN.md` shared; `lib.rs` context only) | PR [#180](https://github.com/MCPlummet/quark/pull/180) opened 2026-12-09; bump `b8adcd4` (v0.25.0) is on the branch only. Release builds had no inspector. The crate gains an off-by-default `devtools` feature (enables Tauri's; installers still don't ship it) and `nix/package.nix` a `withDevtools ? false` argument; nixos-config's Nastrum uses `.override { withDevtools = true; }`. In a Linux feature build `[debug] devtools` (default off) toggles WebKitGTK's `enable-developer-extras` at startup and on save (`src-tauri/src/devtools.rs`, new `webkit2gtk = "2.0"` Linux dep, already in the lock via wry); Settings → General → Debug has the checkbox, or says the build always/never has it; `:inspect` / `:devtools` opens it or says why not; `:set devtools`. `tsc` + 2074 tests pass on `8b5106e` + branch; `RUSTFLAGS=-Dwarnings cargo test` passes (690), and `cargo check --release` passes with and without `--features devtools`. **Not yet run as a release feature build** (the Linux toggle path is compile-checked only). No version bump yet (minor). |
| Unread room rows stop pulsing (1 commit) | `fix/unread-pulse-idle` | `8b9570e` | clean | PR [#172](https://github.com/MCPlummet/quark/pull/172) opened 2026-12-09; bump `7cc7d60` (v0.24.1) is on the branch only. `.room-list__item--unread` ran `unread-pulse 2s … infinite`, so while any room was unread the window drew a frame every refresh for as long as it stayed unread. It is the same idle-frames bug upstream fixed for the typing dots in #141 (`73eeee2`). Measured 2026-11-25 on Nastrum (RX 9070, window on a 2560×2880 60 Hz monitor) with Deadlock running: Quark's UI main thread at 25–37% of a core and ~20% of the GPU's gfx engine time, against a lifetime average near 1%. The pulse now runs 3 times and holds; a list re-render (new activity) starts it again. `room_list_unread_pulse.test.ts` pins a finite iteration count (red on the old rule). `tsc` + 2072 tests pass on `8b5106e` + branch, 2510 on `integration`. **Not yet measured in a rebuilt app.** `video-load-sweep` (loading video placeholders) and `banner-flicker` (login screen) still loop forever, but only while those are on screen. No version bump yet (patch). |
| Paste of copied files refused under Xwayland (1 commit, 2 review fixes) | `fix/paste-owner-check-xwayland` | `1ce18f3` | clean (`commands.rs`, `DESIGN.md` shared) | PR [#171](https://github.com/MCPlummet/quark/pull/171) opened 2026-12-09; bump `d8214ea` (v0.24.1) is on the branch only. `read_clipboard_files` refused the read whenever GDK said Quark owned `CLIPBOARD`. Quark's GDK runs on X11 by default, so that answer is about the X selection, but the list is read over Wayland data-control. KWin takes X `CLIPBOARD` back from an X11 client only when an X11 window gains focus. So a copy another app made while Quark kept focus left Quark the stale X owner, and the paste was refused silently. The ownership check now guards only the X11 read (GDK-Wayland has no X windows, so it reports false there). The Wayland read relies on the WebKit `custom-pasteboard-data` refusal alone. Found 2026-11-27 on Nastrum: a KDE Connect photo share (`text/uri-list` only) would not paste, and the journal logged "Quark owns the clipboard" 5 s after the share landed. Reproduced without Quark: `xclip` owns X `CLIPBOARD`, a background `wl-copy` replaces the Wayland selection, and `XGetSelectionOwner` still names xclip. Checked against the live clipboard with a throwaway test: with ownership reported, the Wayland read returns the PNG, and with `WAYLAND_DISPLAY` unset the X11 read still refuses. GDK's display type names were confirmed as `GdkX11Display`/`GdkWaylandDisplay`. `cargo test` 688 pass under `-Dwarnings` on `8b5106e` + branch. **Not yet tried in a rebuilt app.** No version bump yet (patch). **Review fixes 2026-12-15:** the fix did nothing in a default launch, because `main.rs` blanked `WAYLAND_DISPLAY` and the Wayland read could never connect. Confirmed on Nastrum: the default launch pasted `file://` text, and with the variable left alone Ctrl+V and menu Paste both attach the image. The blanking is gone, and the ownership check passes `QuarkOwns` and refuses both reads on GDK's Wayland backend. Branch rebased onto `4d11812` (tip `cb657ab`) without a bump: `bump.sh patch` refuses while v0.25.1 is untagged. The fixes ride here as `ab9dbd6`, `985f7eb`. |
| Build on nixpkgs 26.11: system SQLCipher, devShell (2 commits) | `fix/sqlcipher-nixpkgs-2611` | `982a2a9` | clean. Moved below the carried patches on 2026-12-08; in `nix/package.nix` it now sits above the carried LTO line | PR [#174](https://github.com/MCPlummet/quark/pull/174) opened 2026-12-09, with no bump: nothing the app ships changes, as with upstream's own #165. nixpkgs 26.11's cargo setup hook exports `LIBSQLITE3_SYS_USE_PKG_CONFIG=1`, so libsqlite3-sys links `-lsqlcipher` instead of building `bundled-sqlcipher`, and the package had no sqlcipher: `ld: cannot find -lsqlcipher`. The package now links nixpkgs' `sqlcipher` and sets the variable itself, so the flake's own lock (4.14.0) links the same way as 26.11 (4.20.0). nixpkgs' sqlcipher lacks the bundled build's `SQLITE_DEFAULT_FOREIGN_KEYS=1`, and matrix-sdk-sqlite 0.9 enables foreign keys only on the connection that runs its v3 event-cache migration, so the `linked_chunks` → `events`/`gaps` `ON DELETE CASCADE` relies on the default: the package builds sqlcipher with it (`overrideAttrs`). Stock 26.11 sqlcipher reports `PRAGMA foreign_keys` 0, the override 1. Second commit: the devShell failed to evaluate on 26.11 (`nodePackages` removed); it takes `pnpm_10_latest or pnpm_10` and `libxcb`. The devShell still builds the bundled SQLCipher (no cargo setup hook there). Verified 2026-12-03: `nix build` on the flake lock and with `--override-input nixpkgs` `ddb397f` (nixos-26.11); `.quark-wrapped` NEEDs `libsqlcipher.so` first and binds `sqlite3_open_v2` to it (`LD_DEBUG=bindings`); an index DB written by bundled SQLCipher 4.5.7 opens under 4.20.0 with the raw-key path `search_index.rs` uses, and 4.5.7 reopens it after 4.20.0 writes; `cargo test` 706 pass under `-Dwarnings` linked to the 26.11 sqlcipher; `pnpm test` 2528 pass. Checked 2026-12-09: matrix-sdk-sqlite 0.20 runs `PRAGMA foreign_keys = ON` on every connection it hands out (event cache and media stores), while the pinned 0.9 does so only in the v3 migration, so the override stays until upstream upgrades matrix-sdk. Re-verified the same day: `nix build` passes on the flake lock and on nixos-26.11 `4d32be5`, and both binaries NEED `libsqlcipher.so`. No version bump yet (patch). Re-checked 2026-12-08: the devShell comment's "as nix/package.nix does" still holds — upstream #164 made the package take `pnpm_10_latest ? pnpm_10`. |
| Open / copy a right-clicked link, and choose the browser (2 commits, 4 review fixes) | `feat/link-context-menu` | `84374bc` | clean onto `feat/context-menu-registry`. Onto `integration` the second commit conflicts with `feat/debug-options` in `app_config.rs`, `app_config.ts`, `set_options.ts`, `general.ts` and `general.test.ts`: keep both (`LinksConfig` beside `DebugConfig`, `links` before `user_colors`, `debug` after; the `browser` set case above `devtools`; both imports; the Debug and Link describe blocks one after the other) | Draft PR [#182](https://github.com/MCPlummet/quark/pull/182) opened 2026-12-09, carrying #177's commits; no bump of its own until #177 merges and it is rebased onto `main`. Rebased onto the parent's new tip for the PR, so the branch commits are now `c610ae0` and `918c192`. **Stacked on `feat/context-menu-registry`** — it needs `MENU_SECTIONS` and the selection-aware `showMessageMenu` — so it opens with or after that PR. Right-clicking a link in a timeline or thread message puts a `link` section first in the message menu: Open link (↗) and Copy link; `Timeline`/`ThreadView` pass `externalLinkAt(e.target)` to the menu. New `[links] browser` (empty = system default): a command run without a shell, the URL appended or replacing `%u`, for http(s) only (`mailto:`/`magnet:` still go to the OS); a browser that fails to start falls back to the default; mobile ignores it. Settings → General → Link lists the system default, what `list_browsers` finds (`src-tauri/src/browsers.rs`: known binaries on `PATH` on Linux/BSD, `/Applications` apps via `open -a` on macOS, known install paths on Windows) and a custom command; `:set browser=…`. `applySetOptions` now copies `links`, or an unrelated `set` would have wiped it. `tsc` + 2570 tests pass on `integration`; `RUSTFLAGS=-Dwarnings cargo test` passes (717). **The macOS and Windows detection paths are compile-unchecked here, and nothing is tried in the Tauri app yet.** No version bump yet (minor). **Review fixes 2026-12-15:** the webview can no longer set the command (`set_link_browser` takes only found browsers; `set browser=` is read by the backend at startup; Settings lost its command field), programs start through `child_env`, and the menu callback takes one `MessageMenuRequest`. Branch rebased onto `4d11812`, bump v0.26.0 (tip `2222c9a`). The fixes ride here as `fb23362`..`931eb4e`. They need upstream's `215602e` (`desktop_open`), picked as `c93e747`, which drops out at the next sync. With #171 they conflict in `main.rs`: keep `set_for_quark("GDK_BACKEND", …)` and drop the `WAYLAND_DISPLAY` line. |
| Open a custom emoji reaction in the image viewer (1 commit) | `feat/reaction-open-viewer` | `cf1c520` | Cut from `upstream/main` at `528a394`, newer than this file's `dc818ec` base, so the rebase onto `dc818ec` is untested. Onto `integration` it conflicts with `feat/link-context-menu` in `Timeline.ts`, `ThreadView.ts`, `keyboard.ts`, `registry.ts`, `registry.test.ts` and `DESIGN.md`: both pass the pointer target to the message menu as a fifth positional argument and both claim menu group 0. Resolved (rerere has it) as `(eventId, x, y, selection, link, reactionKey)`, with the reaction section at group `-1` and link at `0`; a right-click is never on both. The PR branch keeps the reaction at group `0` | Not yet PR'd, no bump yet (feature ⇒ minor). Right-clicking a custom emoji reaction chip leads the message menu with a `reaction` section holding Open viewer, which opens the emoji's original image in the lightbox. Whichever of this and #182's link menu merges second upstream should replace the positional arguments with one menu-target object **2026-12-15:** #182 now passes a `MessageMenuRequest` with the click's `target`. On `integration` this block reads `reactionKeyAt(target)` in `keyboard.ts` (resolved in `09e023e`); the branch still has the positional argument, so switch it once #182 merges. |
| Custom emoji reaction chips load their own images (1 commit) | `fix/live-reaction-custom-emoji` | `471d4f7` | Cut from `upstream/main` at `4d11812`, newer than this file's `dc818ec` base. Onto `integration` it conflicts with `feat/reaction-open-viewer` in `Reactions.ts` (keep both `chip.dataset.reactionKey` and `const custom`) and `Reactions.test.ts` (keep both imports); rerere has both. The integration pick also switches that branch's `reaction_viewer.ts` from the removed `_resolveReactionImage` to `emojiImages.cached` | Not yet PR'd, no bump yet (fix ⇒ patch). A custom emoji reaction arriving over sync while its room was open drew its `mxc://` URL as text: only the room-load paths downloaded reaction images. Chips now build their image through `src/ui/emoji_images.ts`, which loads it itself. Branch tip `f9c5ab3` lacks the `reaction_viewer.ts` change, so whichever of this and `feat/reaction-open-viewer` merges upstream second must take it |
| Stickers send their image's info, and your own draws at full size (1 commit) | `fix/sticker-info` | `fff262b` | Cut from `upstream/main` at `8d9fef6`, newer than this file's `dc818ec` base. Onto `integration` it conflicts in `context.ts`: keep `integration`'s comment on `_downloadMessageImages` and add `loadMessageMedia` above it; upstream's `_refreshReactionChips` and `_downloadReactionEmoji` (#197) stay out, since `fix/live-reaction-custom-emoji` removes them. rerere has it. **Picked on top, above the carried patches** (2026-12-25), so as not to rewrite a pushed `integration`; move it down at the next sync | Not yet PR'd, no bump yet (fix ⇒ patch). `m.sticker` events went out with an empty `info` though the pack stores it, and the sender's own row kept the picker's 96px still thumbnail because its sync echo is suppressed. Images now download once per mxc through `loadMessageMedia`, so the same sticker twice no longer revokes the first one's blob URL. `tsc` + 2657 tests and 786 Rust tests pass on `8d9fef6` + branch; 2682 and 734 (`-Dwarnings`) on `integration`. **Not yet tried in a rebuilt app.** |

`integration` is ordered deliberately: `upstream/main` → our upstream-bound commits (in
exactly the form each PR branch carries) → carried patches. That ordering is what makes
the post-merge cleanup a single command — see
[CONTRIBUTING-FORK.md](CONTRIBUTING-FORK.md#when-upstream-merges-one-of-our-branches).
Fold new work in with `git cherry-pick -x` *below* the carried patches; merging a fork PR
into `integration` puts it above them (as `96fe289` and `9a38f4d` did) and leaves the next
sync to flatten it.

### Landed upstream

| Block | Landed as | Notes |
| --- | --- | --- |
| Upstream's own `fix/0.17.2` (4 commits) | [MCPlummet/quark#44](https://github.com/MCPlummet/quark/pull/44), squashed to `82f26eb` | Dropped from `integration` 2026-08-20. |
| `feat/nix-darwin` | [#69](https://github.com/MCPlummet/quark/pull/69), merge commit `666aebd` | Dropped 2026-10-02. Review chasers followed in `8ee0e1e`. |
| `fix/compiler-warnings` | [#71](https://github.com/MCPlummet/quark/pull/71), merge commit `4569950` | Dropped 2026-10-02. Upstream then made new rustc warnings a hard CI failure (`7cbded1`). |
| `feat/convert-dm` | [#70](https://github.com/MCPlummet/quark/pull/70), merge commit `06ec69f` | Dropped 2026-10-02. |
| `fix/paste-clipboard-image` | [#119](https://github.com/MCPlummet/quark/pull/119), merge commit `331adcb` | Dropped 2026-10-13 — the rebase skipped it as already applied (the merged `c6525c8` differs only by the cherry-pick trailer). Upstream bumped to `0.20.1` separately in #120. The branch can be deleted. |
| `fix/read-receipt-placement` | [#135](https://github.com/MCPlummet/quark/pull/135), as `0621bd3` (merge `74382ed`) | Dropped 2026-11-05. Upstream took the commit patch-for-patch (`git cherry`) and built its one-pass receipt reconciliation (`7b56ce5`, "supersedes #72") on top. Local branch deleted 2026-11-23 (it was never on `origin`). |

### Superseded upstream

| Was | What | Why it is gone |
| --- | --- | --- |
| `21cae57` | Align `@tauri-apps` npm packages with the tauri 2.11 crate | **Dropped 2026-08-20.** Upstream reached the same place independently. |
| `59b759d` (`fix/pnpm-deps-hash`) | Refresh the stale `pnpmDeps.hash` | **Dropped 2026-10-02.** Upstream regenerated it to the identical value, `sha256-8MOec…`, in [#85](https://github.com/MCPlummet/quark/pull/85) (`91a58e2`), and added a CI gate (`87a4a9b`, `5987ebc`) that fails on a stale hash and prints the right one. The branch can be deleted. |
| `tenor.rs` hunk of `fix/compiler-warnings` | Dead-code allows in `tenor.rs` | **Dropped 2026-08-31.** Upstream removed Tenor ([#61](https://github.com/MCPlummet/quark/pull/61)). |
| `renderMessageBody` half of `feat/plain-body-code-blocks` | One render path for every message surface | **Dropped 2026-11-05.** Upstream landed the same refactor as `renderMessageText` (`1623bdd`); the branch now hangs its fence handling off that. |
| Optimistic-thread-reply hunk of `feat/code-highlighting` | Give the pending thread reply its formatted body | **Dropped 2026-11-05.** Upstream `7170d4e` sends it; the branch keeps only fetching that reply's custom emoji. |
| Compose undo stack in `feat/context-menu-registry` | The branch's own `Input` undo (`pushUndoSnapshot`, `_undoStack`, `resetUndoHistory`, a `compose-undo` registry entry) behind the compose menu's Undo row | **Dropped 2026-11-23.** Upstream #158 shipped full compose undo/redo (`ComposeHistory`, `3eca43d` … `59afefd`); the menu's Undo and Redo rows now call upstream's actions. |
| `0be8038` (`fix/nix-pnpm-10-latest`) | Build with `pnpm_10_latest` when nixpkgs provides it, falling back to `pnpm_10` | **Dropped 2026-12-08.** Upstream fixed the same thing in [#164](https://github.com/MCPlummet/quark/pull/164) (`a16e3a6`, `a747103`): `pnpm_10_latest ? pnpm_10` as a defaulted argument, used for `pnpmDeps` and `nativeBuildInputs`. Ours did the same through a `pnpm_10_latest ? null` argument and a local `pnpm` binding, which nothing else on `integration` used; no residual. |

## Review notes before opening PRs

- **What the pnpm patch actually fixes** (corrected 2026-10-20): lead the PR with
  `minimumReleaseAge`. The earlier claim that `pnpm@10.32.1` ignores
  `pnpm.onlyBuiltDependencies` in `package.json` was wrong — it still reads it; only newer
  pnpm drops the field. Moving the allowlist is preparation for that upgrade, not a fix.
- **`pnpmDeps.hash` is not load-bearing for the pnpm settings.** Measured 2026-08-31,
  2026-10-02, 2026-11-05 and 2026-11-23: the fetched store path is the same with or without
  `pnpm-workspace.yaml` in the fileset. The comment the patch adds to `nix/package.nix`
  overstated this; reworded 2026-12-09 (`e112a8a`).
- **`feat/code-highlighting` carries a `pnpmDeps` hash for upstream's lockfile plus
  highlight.js.** If upstream changes dependencies before it lands, the hash goes stale
  again: set `lib.fakeHash` and read the `got:` line from `nix build .#quark.pnpmDeps`, or
  let upstream's CI gate print it.
- **The code-block PRs ship committed site builds.** `docs/demo` and `docs/theme` are
  checked-in Vite output, so the live theme editor shows no code blocks until a
  `chore(site)` rebuild lands with them.
- **The code-block PR lengthens share links.** Upstream's frozen v1 dictionary has no
  syntax table, so builtin links roughly double (see the row above). Say so in the PR and
  offer a v2 dictionary as the maintainer's call.
- **Version targets.** Upstream is at `0.24.0`, so the feature branches' planned bump is
  `0.25.0` (minor) and the fixes' is `0.24.1` (patch) — re-check against upstream's number
  when each PR is opened.
- **Upstream's `mkAndroidShell` exports `PKG_CONFIG_PATH` / `LD_LIBRARY_PATH`
  unconditionally**, while `devShells.default` gates its whole hook on Linux. On darwin
  `buildInputs` is empty, so the Android shell exports a leading-empty search path. This
  was a review note on `feat/nix-darwin`; it shipped as-is in #69. Harmless; an upstream
  issue at most.
- **The 2026-08-20 rebuild silently gutted the pnpm patch** (restored 2026-08-31) — the
  reason [CONTRIBUTING-FORK.md](CONTRIBUTING-FORK.md#check-that-the-rebuild-kept-the-content)
  asks for a `--stat` check after every rebuild.

## Provenance

Every commit on `integration` carries a `(cherry picked from commit …)` trailer pointing
back at its original SHA, except `83794a8` (cargo-deny), which was committed directly. The
pre-migration history is pinned by the `backup/pre-migration-main` tag on `origin`. The
state of `integration` before each rebuild is pinned by a `sync/<date>` tag:
`backup/pre-rebuild-integration` and `sync/2026-08-20`, then `sync/2026-08-31`, then
`sync/2026-10-02` (the last state that still carries the pre-registry context-menu block and the four
branches upstream has since merged or superseded), then `sync/2026-10-13` (the last state on
`32ddc36`, still carrying `fix/paste-clipboard-image`), then `sync/2026-10-20` (the last state
on `9d1b457`, before the context-menu save-section rework and the pnpm rationale rewrite), then
`sync/2026-11-05` (the last state on `dd221a6`: still carrying `fix/read-receipt-placement`,
with the code-block branches as fork-PR merges above the carried patches), then
`sync/2026-11-23` (the last state on `acc2f41`: the context-menu branch with its own compose
undo stack, before upstream's #158), then `sync/2026-12-08` (the last state on `8b5106e`: still
carrying `fix/nix-pnpm-10-latest`, with `fix/sqlcipher-nixpkgs-2611` above the carried patches).

## History rewrites

`integration` is rebuilt, not merged — its SHAs change on every sync. Two consequences:

- **Never `git pull` `integration`.** A pull rebases your local copy *onto* the remote and
  will happily reapply commits the rewrite already folded in — that is how the duplicated
  `fix(pnpm)` commit on `d4920bb` was created (2026-08-20). Use
  `git fetch origin && git reset --hard origin/integration` when you want the remote's
  version, and `git push --force-with-lease` when you want yours.
- Anyone tracking `integration` must reset rather than merge after a rebuild.
