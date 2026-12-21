//! WebRTC spike: a test page in its own window. Fork-only and throwaway; see
//! "WebRTC spike" in PATCHES.md.
//!
//! This is step 1 of calls: prove that Quark's webview can send and receive
//! audio and video on Linux. There are no Matrix events and no call UI. The
//! page (`src/spike/webrtc.html`) talks to a browser on vdo.ninja through the
//! VDO.Ninja SDK.
//!
//! The whole module sits behind the `webrtc-spike` cargo feature, and a feature
//! build still does nothing new until it is started with `QUARK_WEBRTC_SPIKE`
//! set. Then it opens the test page in a second window and gives that window,
//! and no other, what the page needs:
//!
//! - WebKitGTK's `enable-media-stream` and `enable-webrtc` settings. wry sets
//!   neither. `RTCPeerConnection` also needs a WebKitGTK built with
//!   `ENABLE_WEB_RTC`, which nixpkgs' is not (Nix: `withWebRTC = true`).
//! - Camera, microphone and screen-capture permission without a prompt.
//! - `connect-src` for VDO.Ninja's signalling and TURN-list hosts, added to the
//!   CSP header of that window's responses. The CSP in tauri.conf.json is
//!   compiled in and can't vary by feature; the response hook can.

use tauri::http::HeaderValue;
use tauri::webview::{PermissionKind, PermissionResponse};
use tauri::{AppHandle, Manager, Runtime, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

const WINDOW_LABEL: &str = "webrtc-spike";
/// Where Vite puts the page: the same path it has in the source tree.
const PAGE: &str = "src/spike/webrtc.html";
/// Set to open the test window at startup. The frontend build reads the same
/// variable to bundle the page (vite.config.ts).
const OPEN_ENV: &str = "QUARK_WEBRTC_SPIKE";
/// What the VDO.Ninja SDK connects to: its signalling server, and the list of
/// TURN servers it fetches before the first peer connection. Blocked, that
/// fetch falls back to a list compiled into the SDK.
const CONNECT_SRC: &[&str] = &["wss://wss.vdo.ninja", "https://turnservers.vdo.ninja"];

/// Open the test window if this run asked for it. Call from `.setup()`.
pub fn setup<R: Runtime>(app: &AppHandle<R>) {
    if std::env::var_os(OPEN_ENV).is_none() {
        return;
    }
    // A request for an asset that isn't there is answered with index.html, so a
    // build without the page would open a second copy of the app.
    if !tauri::is_dev() && !page_is_bundled(app) {
        tracing::error!(
            "{OPEN_ENV} is set, but this build has no {PAGE}: build the frontend with {OPEN_ENV}=1"
        );
        return;
    }
    let data_dir = match app.path().app_cache_dir() {
        Ok(dir) => dir.join(WINDOW_LABEL),
        Err(e) => {
            tracing::error!("webrtc spike: no cache directory for the test window: {e}");
            return;
        }
    };
    let window = WebviewWindowBuilder::new(app, WINDOW_LABEL, WebviewUrl::App(PAGE.into()))
        .title("Quark WebRTC spike")
        // Not only for a separate profile. On Linux, windows that share a data
        // directory share one `tauri://` handler, the first window's, and the
        // response hook below would never run.
        .data_directory(data_dir)
        .inner_size(1100.0, 800.0)
        .on_permission_request(|_, kind| allow_capture(kind))
        .on_web_resource_request(|_, response| {
            if let Some(csp) = response.headers_mut().get_mut("Content-Security-Policy") {
                let widened = csp.to_str().ok().and_then(widen_connect_src);
                match widened.map(|w| HeaderValue::from_str(&w)) {
                    Some(Ok(value)) => *csp = value,
                    _ => tracing::warn!("webrtc spike: the CSP has no connect-src to widen"),
                }
            }
        })
        .build();
    match window {
        // The page has not loaded yet: `build` only queues the navigation, and
        // this runs before the event loop gets to it.
        Ok(window) => enable_webrtc(&window),
        Err(e) => tracing::error!("webrtc spike: could not open the test window: {e}"),
    }
}

fn page_is_bundled<R: Runtime>(app: &AppHandle<R>) -> bool {
    let key = format!("/{PAGE}");
    app.asset_resolver().iter().any(|(path, _)| path == key)
}

/// Turn on `getUserMedia` and `RTCPeerConnection` for one window. A page keeps
/// the settings it loaded with, so this has to run before the page loads.
#[cfg(target_os = "linux")]
pub fn enable_webrtc<R: Runtime>(window: &WebviewWindow<R>) {
    let result = window.with_webview(|webview| {
        use webkit2gtk::{SettingsExt, WebViewExt};
        if let Some(settings) = webview.inner().settings() {
            settings.set_enable_media_stream(true);
            settings.set_enable_webrtc(true);
        }
    });
    if let Err(e) = result {
        tracing::error!("webrtc spike: could not change the webview's settings: {e}");
    }
}

/// WKWebView and WebView2 have WebRTC on already.
#[cfg(not(target_os = "linux"))]
pub fn enable_webrtc<R: Runtime>(_window: &WebviewWindow<R>) {}

/// Grant capture and leave every other request to the webview's default.
///
/// wry 0.57 reports a WebKitGTK request for neither audio nor video as
/// `DisplayCapture`. Its exact check sits behind a `v2_42` feature that wry
/// doesn't declare, so it is never compiled in.
fn allow_capture(kind: PermissionKind) -> PermissionResponse {
    match kind {
        PermissionKind::Microphone | PermissionKind::Camera | PermissionKind::DisplayCapture => {
            PermissionResponse::Allow
        }
        _ => PermissionResponse::Default,
    }
}

/// `csp` with [`CONNECT_SRC`] added to its `connect-src`, or `None` if it has
/// no such directive.
fn widen_connect_src(csp: &str) -> Option<String> {
    let mut found = false;
    let directives: Vec<String> = csp
        .split(';')
        .map(str::trim)
        .filter(|directive| !directive.is_empty())
        .map(|directive| {
            if directive.split_whitespace().next() == Some("connect-src") {
                found = true;
                format!("{directive} {}", CONNECT_SRC.join(" "))
            } else {
                directive.to_owned()
            }
        })
        .collect();
    found.then(|| directives.join("; "))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn widens_only_connect_src() {
        let csp = "default-src 'self'; connect-src 'self' ipc: http://ipc.localhost; font-src 'self'";
        assert_eq!(
            widen_connect_src(csp).unwrap(),
            "default-src 'self'; connect-src 'self' ipc: http://ipc.localhost wss://wss.vdo.ninja \
             https://turnservers.vdo.ninja; font-src 'self'"
        );
    }

    #[test]
    fn a_csp_without_connect_src_is_left_alone() {
        assert_eq!(widen_connect_src("default-src 'self'; img-src 'self'"), None);
    }

    #[test]
    fn the_shipped_csp_has_a_connect_src() {
        // The response hook can only widen a directive that is there.
        let conf: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let csp = conf["app"]["security"]["csp"].as_str().unwrap();
        assert!(widen_connect_src(csp).is_some());
    }

    #[test]
    fn grants_capture_and_nothing_else() {
        assert_eq!(allow_capture(PermissionKind::Camera), PermissionResponse::Allow);
        assert_eq!(allow_capture(PermissionKind::Microphone), PermissionResponse::Allow);
        assert_eq!(allow_capture(PermissionKind::DisplayCapture), PermissionResponse::Allow);
        assert_eq!(allow_capture(PermissionKind::Geolocation), PermissionResponse::Default);
    }
}
