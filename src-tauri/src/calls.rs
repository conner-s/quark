//! Calls: Settings → Calls, calls in rooms ([`rooms`]), and a test page in its own
//! window. Fork-only; see "Calls" in PATCHES.md.
//!
//! The whole module sits behind the `webrtc-spike` cargo feature. It gives the
//! main window what a call needs:
//!
//! - WebKitGTK's `enable-media-stream` and `enable-webrtc` settings. wry sets
//!   neither. `RTCPeerConnection` also needs a WebKitGTK built with
//!   `ENABLE_WEB_RTC`, which nixpkgs' is not (Nix: `withWebRTC = true`).
//! - The microphone, camera and screen without a prompt from the webview. Quark
//!   opens them only when asked to; the desktop asks about the screen itself.
//! - `connect-src` for VDO.Ninja's hosts in the CSP ([`allow_connections`]).
//!
//! `:call-test` opens the test call (`src/spike/webrtc.html`) in a window of its
//! own: a call with a browser on vdo.ninja, without Matrix. It tells a fault in
//! sound and picture from one in the room. `QUARK_CALL_TEST` opens it at startup,
//! for when the main window is what doesn't work.

use std::path::Path;

use serde::{Deserialize, Serialize};
use tauri::webview::{PermissionKind, PermissionResponse};
use tauri::utils::config::Csp;
use tauri::{
    AppHandle, Context, Manager, Runtime, State, WebviewUrl, WebviewWindow, WebviewWindowBuilder,
};

mod popout;
pub mod ring;
pub mod rooms;

const WINDOW_LABEL: &str = "webrtc-spike";
/// Where Vite puts the page: the same path it has in the source tree.
const PAGE: &str = "src/spike/webrtc.html";
/// Set to open the test window at startup.
const OPEN_ENV: &str = "QUARK_CALL_TEST";
/// What the VDO.Ninja SDK connects to: its signalling server, and the list of
/// TURN servers it fetches before the first peer connection. Blocked, that
/// fetch falls back to a list compiled into the SDK.
const CONNECT_SRC: &[&str] = &["wss://wss.vdo.ninja", "https://turnservers.vdo.ninja"];

/// Let the frontend reach VDO.Ninja. The CSP is in tauri.conf.json, which can't
/// vary by feature, so it is widened here, before Tauri has started.
pub fn allow_connections<R: Runtime>(mut context: Context<R>) -> Context<R> {
    let csp = &mut context.config_mut().app.security.csp;
    match csp.as_ref().and_then(|csp| widen_connect_src(&csp.to_string())) {
        Some(widened) => *csp = Some(Csp::Policy(widened)),
        None => tracing::error!("calls: the CSP has no connect-src to widen"),
    }
    context
}

/// Get the main window ready for calls, and open the test call if this run
/// asked for it. Call from `.setup()`.
pub fn setup<R: Runtime>(app: &AppHandle<R>) {
    if let Some(main) = app.get_webview_window("main") {
        enable_webrtc(&main);
        allow_capture_in(&main);
        popout::allow_blank_windows(&main);
    }
    rooms::leave_on_close(app);
    ring::setup(app);
    close_test_with_main(app);
    if std::env::var_os(OPEN_ENV).is_some() {
        if let Err(e) = open_test_window(app) {
            tracing::error!("calls: {e}");
        }
    }
}

/// Open the test call, or bring it to the front.
#[tauri::command]
pub async fn open_call_test(app: AppHandle) -> Result<(), String> {
    let (done, opened) = tokio::sync::oneshot::channel();
    let handle = app.clone();
    // In one go on the main thread, so that the page can't start loading between
    // the window opening and its settings changing.
    app.run_on_main_thread(move || {
        let _ = done.send(open_test_window(&handle));
    })
    .map_err(|e| e.to_string())?;
    opened.await.map_err(|e| e.to_string())?
}

/// Call from the main thread.
fn open_test_window<R: Runtime>(app: &AppHandle<R>) -> Result<(), String> {
    if let Some(window) = app.get_webview_window(WINDOW_LABEL) {
        let _ = window.unminimize();
        return window.set_focus().map_err(|e| e.to_string());
    }
    // A request for an asset that isn't there is answered with index.html, so a
    // build without the page would open a second copy of the app.
    if !tauri::is_dev() && !page_is_bundled(app) {
        return Err("This build of Quark has no test call.".into());
    }
    let window = WebviewWindowBuilder::new(app, WINDOW_LABEL, WebviewUrl::App(PAGE.into()))
        .title("Quark test call")
        .inner_size(1100.0, 800.0)
        .on_permission_request(|_, kind| allow_capture(kind))
        .build()
        .map_err(|e| format!("Couldn't open the test call: {e}"))?;
    // The page has not loaded yet: `build` only queues the navigation, and this
    // runs before the event loop gets to it.
    enable_webrtc(&window);
    Ok(())
}

/// Quark runs until its last window closes, and the test call alone shouldn't
/// keep it going.
fn close_test_with_main<R: Runtime>(app: &AppHandle<R>) {
    let Some(main) = app.get_webview_window("main") else { return };
    let app = app.clone();
    main.on_window_event(move |event| {
        if let tauri::WindowEvent::Destroyed = event {
            if let Some(test) = app.get_webview_window(WINDOW_LABEL) {
                let _ = test.destroy();
            }
        }
    });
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
        tracing::error!("calls: could not change the webview's settings: {e}");
    }
}

/// WKWebView and WebView2 have WebRTC on already.
#[cfg(not(target_os = "linux"))]
pub fn enable_webrtc<R: Runtime>(_window: &WebviewWindow<R>) {}

/// Let the main window open the microphone, camera and screen without a prompt. It
/// comes from tauri.conf.json, which has no permission handler to set, and wry
/// connects none of its own then, so this is the only one. Everything else still
/// gets WebKit's default, which is to refuse.
#[cfg(target_os = "linux")]
fn allow_capture_in<R: Runtime>(window: &WebviewWindow<R>) {
    let result = window.with_webview(|webview| {
        use webkit2gtk::glib::ObjectExt;
        use webkit2gtk::{PermissionRequestExt, UserMediaPermissionRequest, WebViewExt};
        webview.inner().connect_permission_request(|_, request| {
            let capture = request.is::<UserMediaPermissionRequest>();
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
fn allow_capture_in<R: Runtime>(_window: &WebviewWindow<R>) {}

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

/// Which rooms ring when a call starts in them.
#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum RingFor {
    /// Direct messages ring; other rooms get one quiet notice.
    #[default]
    Direct,
    All,
    None,
}

/// Settings → Calls, kept in `calls.toml` in the config directory. Separate from
/// config.toml so that builds without calls never see it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct CallSettings {
    pub echo_cancellation: bool,
    pub noise_suppression: bool,
    pub auto_gain: bool,
    pub ring_for: RingFor,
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
            ring_for: RingFor::default(),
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
        // Only a directive that is there can be widened.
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
            ring_for: RingFor::All,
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
        assert_eq!(settings.ring_for, RingFor::Direct);
    }

    #[test]
    fn grants_capture_and_nothing_else() {
        assert_eq!(allow_capture(PermissionKind::Camera), PermissionResponse::Allow);
        assert_eq!(allow_capture(PermissionKind::Microphone), PermissionResponse::Allow);
        assert_eq!(allow_capture(PermissionKind::DisplayCapture), PermissionResponse::Allow);
        assert_eq!(allow_capture(PermissionKind::Geolocation), PermissionResponse::Default);
    }
}
