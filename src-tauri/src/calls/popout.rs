//! A call's video in a window of its own. Fork-only; see "Calls" in PATCHES.md.
//!
//! The video is a stream that lives in the main window's page, and a Tauri window
//! has a page of its own that can't reach it. `window.open()` makes one that can,
//! but only if the webview is given a view to put it in, which wry doesn't do for
//! a window that comes from tauri.conf.json. This does, for a blank page only:
//! that is Quark's own code filling it in (`src/calls/popout.ts`), and nothing
//! shown in a message can open a window with something in it.

use tauri::{Runtime, WebviewWindow};

#[cfg(target_os = "linux")]
pub fn allow_blank_windows<R: Runtime>(window: &WebviewWindow<R>) {
    use gtk::glib::Cast;
    use gtk::prelude::{ContainerExt, GtkWindowExt, WidgetExt};
    use webkit2gtk::{SettingsExt, URIRequestExt, WebView, WebViewExt};

    let result = window.with_webview(|webview| {
        let view = webview.inner();
        if let Some(settings) = WebViewExt::settings(&view) {
            // A key press reaches the code that opens it too late to count as one.
            settings.set_javascript_can_open_windows_automatically(true);
        }
        view.connect_create(|view, action| {
            let uri = action.request().and_then(|request| request.uri()).unwrap_or_default();
            if !is_blank(&uri) {
                return None;
            }
            // In the same web process, with the same settings.
            let popup = WebView::with_related_view(view);
            let window = gtk::Window::new(gtk::WindowType::Toplevel);
            window.set_default_size(640, 360);
            window.set_icon_name(Some("quark"));
            // The point of it: watching while something else is in front.
            window.set_keep_above(true);
            window.add(&popup);
            let shown = window.clone();
            popup.connect_ready_to_show(move |_| shown.show_all());
            let titled = window.clone();
            popup.connect_title_notify(move |popup| {
                titled.set_title(popup.title().as_deref().unwrap_or("Quark"));
            });
            // `window.close()` in the page.
            let closed = window.clone();
            popup.connect_close(move |_| closed.close());
            Some(popup.upcast())
        });
    });
    if let Err(e) = result {
        tracing::error!("calls: videos can't be popped out: {e}");
    }
}

/// WKWebView and WebView2 open windows themselves.
#[cfg(not(target_os = "linux"))]
pub fn allow_blank_windows<R: Runtime>(_window: &WebviewWindow<R>) {}

#[cfg(target_os = "linux")]
fn is_blank(uri: &str) -> bool {
    uri.is_empty() || uri == "about:blank"
}

#[cfg(all(test, target_os = "linux"))]
mod tests {
    use super::is_blank;

    #[test]
    fn only_a_blank_page_gets_a_window() {
        assert!(is_blank("about:blank") && is_blank(""));
        for uri in ["https://example.org", "about:blank#x", "tauri://localhost/", "javascript:0", "data:text/html,x"] {
            assert!(!is_blank(uri), "{uri}");
        }
    }
}
