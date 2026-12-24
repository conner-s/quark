//! WebRTC spike: call devices, and a test page in its own window. Fork-only; see
//! "WebRTC spike" in PATCHES.md.
//!
//! This is step 1 of calls: prove that Quark's webview can send and receive
//! audio and video on Linux. There are no Matrix events and no call UI. The
//! page (`src/spike/webrtc.html`) talks to a browser on vdo.ninja through the
//! VDO.Ninja SDK.
//!
//! The whole module sits behind the `webrtc-spike` cargo feature. Such a build
//! has Settings → Calls, where the microphone, speaker and camera are chosen and
//! tried out; [`CallSettings`] keeps the choice. So its main window may open the
//! microphone and camera, which it does only when a test there is started.
//!
//! Started with `QUARK_WEBRTC_SPIKE` set, it also opens the test page in a second
//! window and gives that window what the page needs:
//!
//! - WebKitGTK's `enable-media-stream` and `enable-webrtc` settings. wry sets
//!   neither. `RTCPeerConnection` also needs a WebKitGTK built with
//!   `ENABLE_WEB_RTC`, which nixpkgs' is not (Nix: `withWebRTC = true`).
//! - Camera, microphone and screen-capture permission without a prompt.
//! - `connect-src` for VDO.Ninja's signalling and TURN-list hosts, added to the
//!   CSP header of that window's responses. The CSP in tauri.conf.json is
//!   compiled in and can't vary by feature; the response hook can.

use std::path::Path;

use serde::{Deserialize, Serialize};
use tauri::http::HeaderValue;
use tauri::webview::{PermissionKind, PermissionResponse};
use tauri::{AppHandle, Manager, Runtime, State, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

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

/// Get the main window ready for Settings → Calls, and open the test window if
/// this run asked for it. Call from `.setup()`.
pub fn setup<R: Runtime>(app: &AppHandle<R>) {
    if let Some(main) = app.get_webview_window("main") {
        enable_webrtc(&main);
        allow_microphone_and_camera(&main);
    }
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
            features::enable_speaker_selection(&settings);
        }
    });
    if let Err(e) = result {
        tracing::error!("webrtc spike: could not change the webview's settings: {e}");
    }
}

/// WKWebView and WebView2 have WebRTC on already.
#[cfg(not(target_os = "linux"))]
pub fn enable_webrtc<R: Runtime>(_window: &WebviewWindow<R>) {}

/// Let the main window open the microphone and camera without a prompt. It comes
/// from tauri.conf.json, which has no permission handler to set, and wry connects
/// none of its own then, so this is the only one. Screen capture and everything
/// else still get WebKit's default, which is to refuse.
#[cfg(target_os = "linux")]
fn allow_microphone_and_camera<R: Runtime>(window: &WebviewWindow<R>) {
    let result = window.with_webview(|webview| {
        use webkit2gtk::glib::Cast;
        use webkit2gtk::{
            PermissionRequestExt, UserMediaPermissionRequest, UserMediaPermissionRequestExt,
            WebViewExt,
        };
        webview.inner().connect_permission_request(|_, request| {
            let Some(media) = request.downcast_ref::<UserMediaPermissionRequest>() else {
                return false;
            };
            let capture = media.is_for_audio_device() || media.is_for_video_device();
            if capture {
                request.allow();
            }
            capture
        });
    });
    if let Err(e) = result {
        tracing::error!("calls: could not allow the microphone and camera: {e}");
    }
}

/// WKWebView and WebView2 ask the user themselves.
#[cfg(not(target_os = "linux"))]
fn allow_microphone_and_camera<R: Runtime>(_window: &WebviewWindow<R>) {}

/// WebKit's experimental features, through the C API: webkit2gtk-rs stops at
/// WebKitGTK 2.40 and this one came in 2.42. The WebKitGTK a call build needs is
/// newer than both.
#[cfg(target_os = "linux")]
mod features {
    use std::ffi::{c_char, c_int, c_void, CStr};

    use webkit2gtk::glib::translate::ToGlibPtr;
    use webkit2gtk::{ffi::WebKitSettings, Settings};

    extern "C" {
        fn webkit_settings_get_all_features() -> *mut c_void;
        fn webkit_feature_list_get_length(list: *mut c_void) -> usize;
        fn webkit_feature_list_get(list: *mut c_void, index: usize) -> *mut c_void;
        fn webkit_feature_list_unref(list: *mut c_void);
        fn webkit_feature_get_identifier(feature: *mut c_void) -> *const c_char;
        fn webkit_settings_set_feature_enabled(
            settings: *mut WebKitSettings,
            feature: *mut c_void,
            enabled: c_int,
        );
    }

    /// List speakers and allow `setSinkId()`, which WebKitGTK has but leaves off.
    /// A call starts playing when the other side's sound arrives, not in a click,
    /// so the rule that choosing a speaker needs one is turned off with it.
    const FEATURES: &[(&str, bool)] = &[
        ("ExposeSpeakers", true),
        ("ExposeSpeakersWithoutMicrophone", true),
        ("SpeakerSelectionRequiresUserGesture", false),
    ];

    pub fn enable_speaker_selection(settings: &Settings) {
        // SAFETY: the list is ours until the unref. The features and identifiers it
        // hands out belong to it and aren't used after that.
        unsafe {
            let list = webkit_settings_get_all_features();
            for index in 0..webkit_feature_list_get_length(list) {
                let feature = webkit_feature_list_get(list, index);
                let id = CStr::from_ptr(webkit_feature_get_identifier(feature)).to_string_lossy();
                if let Some((_, enabled)) = FEATURES.iter().find(|(name, _)| *name == id) {
                    webkit_settings_set_feature_enabled(
                        settings.to_glib_none().0,
                        feature,
                        (*enabled).into(),
                    );
                }
            }
            webkit_feature_list_unref(list);
        }
    }
}

const SETTINGS_FILENAME: &str = "calls.toml";

/// A chosen device: the webview's id for it and its name. Both empty is the
/// system default. See `DeviceChoice` in src/calls/settings.ts.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct DeviceChoice {
    pub id: String,
    pub label: String,
}

/// Settings → Calls, kept in `calls.toml` in the config directory. Separate from
/// config.toml so that builds without calls never see it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct CallSettings {
    pub echo_cancellation: bool,
    pub noise_suppression: bool,
    pub auto_gain: bool,
    pub microphone: DeviceChoice,
    pub speaker: DeviceChoice,
    pub camera: DeviceChoice,
}

impl Default for CallSettings {
    fn default() -> Self {
        Self {
            echo_cancellation: true,
            noise_suppression: true,
            auto_gain: true,
            microphone: DeviceChoice::default(),
            speaker: DeviceChoice::default(),
            camera: DeviceChoice::default(),
        }
    }
}

fn load_settings(config_dir: &Path) -> Result<CallSettings, String> {
    match std::fs::read_to_string(config_dir.join(SETTINGS_FILENAME)) {
        Ok(text) => toml::from_str(&text).map_err(|e| format!("{SETTINGS_FILENAME}: {e}")),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(CallSettings::default()),
        Err(e) => Err(format!("{SETTINGS_FILENAME}: {e}")),
    }
}

fn save_settings(config_dir: &Path, settings: &CallSettings) -> Result<(), String> {
    let text = toml::to_string_pretty(settings).map_err(|e| e.to_string())?;
    std::fs::create_dir_all(config_dir)
        .and_then(|()| std::fs::write(config_dir.join(SETTINGS_FILENAME), text))
        .map_err(|e| format!("{SETTINGS_FILENAME}: {e}"))
}

#[tauri::command]
pub fn get_call_settings(paths: State<'_, crate::Paths>) -> Result<CallSettings, String> {
    load_settings(&paths.config_dir)
}

#[tauri::command]
pub fn set_call_settings(
    paths: State<'_, crate::Paths>,
    settings: CallSettings,
) -> Result<(), String> {
    save_settings(&paths.config_dir, &settings)
}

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
    fn settings_survive_a_round_trip_and_default_without_a_file() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(load_settings(dir.path()).unwrap(), CallSettings::default());
        let settings = CallSettings {
            echo_cancellation: false,
            speaker: DeviceChoice { id: "1A2B".into(), label: "Headset \"Pro\"".into() },
            ..CallSettings::default()
        };
        save_settings(dir.path(), &settings).unwrap();
        assert_eq!(load_settings(dir.path()).unwrap(), settings);
    }

    #[test]
    fn a_partial_file_keeps_the_other_defaults() {
        let settings: CallSettings = toml::from_str("[microphone]\nlabel = \"Yeti\"").unwrap();
        assert_eq!(settings.microphone.label, "Yeti");
        assert!(settings.echo_cancellation);
    }

    #[test]
    fn grants_capture_and_nothing_else() {
        assert_eq!(allow_capture(PermissionKind::Camera), PermissionResponse::Allow);
        assert_eq!(allow_capture(PermissionKind::Microphone), PermissionResponse::Allow);
        assert_eq!(allow_capture(PermissionKind::DisplayCapture), PermissionResponse::Allow);
        assert_eq!(allow_capture(PermissionKind::Geolocation), PermissionResponse::Default);
    }
}
