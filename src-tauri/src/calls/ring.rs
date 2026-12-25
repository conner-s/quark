//! Desktop notifications about calls: someone is calling, or did while you were
//! away. Fork-only; see "Calls" in PATCHES.md. `src/calls/ringer.ts` decides what
//! to say and when; this shows it.
//!
//! Tauri's notifications have no buttons on desktop, and a call wants a "Join"
//! that works while Quark is behind other windows. So on Linux this talks to the
//! notification service itself, through the D-Bus that GTK already brings.

use std::collections::HashMap;
use std::sync::Mutex;

use serde::Serialize;
use tauri::{AppHandle, Manager, Runtime};

/// What was pressed on a notification: a [`NoticeAction`].
#[cfg(target_os = "linux")]
const PRESSED: &str = "quark://calls/notice";

/// The notification that is up for each room.
#[derive(Default)]
pub struct CallNotices(Mutex<HashMap<String, u32>>);

impl CallNotices {
    fn get(&self, room_id: &str) -> Option<u32> {
        self.0.lock().ok()?.get(room_id).copied()
    }

    fn set(&self, room_id: &str, id: u32) {
        if let Ok(mut notices) = self.0.lock() {
            notices.insert(room_id.to_owned(), id);
        }
    }

    fn take(&self, room_id: &str) -> Option<u32> {
        self.0.lock().ok()?.remove(room_id)
    }

    fn room_of(&self, id: u32) -> Option<String> {
        let notices = self.0.lock().ok()?;
        notices.iter().find(|(_, notice)| **notice == id).map(|(room, _)| room.clone())
    }
}

#[derive(Clone, Serialize)]
struct NoticeAction {
    room_id: String,
    /// `join`, `decline` or `open`.
    action: &'static str,
}

/// What a notification offers.
#[derive(Clone, Copy, PartialEq, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum NoticeKind {
    /// Someone is calling: stays up until it is answered or taken away.
    Ringing,
    /// A call that can be joined.
    Started,
    /// A call that is over.
    Missed,
}

pub fn setup<R: Runtime>(app: &AppHandle<R>) {
    app.manage(CallNotices::default());
    #[cfg(target_os = "linux")]
    linux::listen(app);
}

/// Show a notification for a room's call, in place of the one that is up for it.
#[tauri::command(async)]
pub fn show_call_notice(
    app: AppHandle,
    room_id: String,
    kind: NoticeKind,
    title: String,
    body: String,
) -> Result<(), String> {
    #[cfg(target_os = "linux")]
    {
        let notices = app.state::<CallNotices>();
        let id = linux::show(notices.get(&room_id), kind, &title, &body)?;
        notices.set(&room_id, id);
        Ok(())
    }
    #[cfg(not(target_os = "linux"))]
    {
        use tauri_plugin_notification::NotificationExt;
        let _ = (room_id, kind);
        app.notification().builder().title(title).body(body).show().map_err(|e| e.to_string())
    }
}

/// Take a room's notification away.
#[tauri::command(async)]
pub fn close_call_notice(app: AppHandle, room_id: String) {
    let id = app.state::<CallNotices>().take(&room_id);
    #[cfg(target_os = "linux")]
    if let Some(id) = id {
        linux::close(id);
    }
    #[cfg(not(target_os = "linux"))]
    let _ = id;
}

#[cfg(target_os = "linux")]
mod linux {
    use gtk::gio::{self, prelude::*, BusType, Cancellable, DBusCallFlags, DBusConnection, DBusSignalFlags};
    use gtk::glib::{self, Variant, VariantDict, VariantTy};
    use gtk::prelude::GtkWindowExt;
    use tauri::{AppHandle, Emitter, Manager, Runtime};

    use super::{CallNotices, NoticeAction, NoticeKind, PRESSED};

    /// "org.freedesktop.Notifications", the desktop's notification service.
    const SERVICE: &str = "org.freedesktop.Notifications";
    const PATH: &str = "/org/freedesktop/Notifications";
    const TIMEOUT_MS: i32 = 3000;
    /// `NotificationClosed`'s reason for one that was dismissed by the user.
    const DISMISSED: u32 = 2;

    fn call(method: &str, arguments: Variant, reply: &str) -> Result<Variant, String> {
        let bus = gio::bus_get_sync(BusType::Session, Cancellable::NONE).map_err(|e| e.to_string())?;
        bus.call_sync(
            Some(SERVICE),
            PATH,
            SERVICE,
            method,
            Some(&arguments),
            Some(VariantTy::new(reply).map_err(|e| e.to_string())?),
            DBusCallFlags::NONE,
            TIMEOUT_MS,
            Cancellable::NONE,
        )
        .map_err(|e| format!("The desktop's notification service: {e}"))
    }

    /// The arguments of `Notify`.
    pub(super) fn notify_arguments(replaces: u32, kind: NoticeKind, title: &str, body: &str) -> Variant {
        // Pairs of a key and what the button says. "default" is a click on the
        // notification itself.
        let mut actions = vec!["default", "Open"];
        if kind != NoticeKind::Missed {
            actions.extend(["join", "Join"]);
        }
        if kind == NoticeKind::Ringing {
            actions.extend(["decline", "Not now"]);
        }
        let ringing = kind == NoticeKind::Ringing;
        let hints = VariantDict::new(None);
        hints.insert("desktop-entry", "Quark");
        hints.insert("category", if ringing { "call.incoming" } else { "call" });
        // Critical ones stay up, also over a full-screen window.
        hints.insert("urgency", if ringing { 2u8 } else { 1u8 });
        // Quark rings itself, on the speaker chosen for calls.
        hints.insert("suppress-sound", ringing);
        let timeout = if ringing { 0i32 } else { -1i32 };
        // The body is markup, and people choose their own names.
        let body = glib::markup_escape_text(body);
        Variant::tuple_from_iter([
            "Quark".to_variant(),
            replaces.to_variant(),
            "quark".to_variant(),
            title.to_variant(),
            body.as_str().to_variant(),
            actions.to_variant(),
            hints.end(),
            timeout.to_variant(),
        ])
    }

    pub fn show(replaces: Option<u32>, kind: NoticeKind, title: &str, body: &str) -> Result<u32, String> {
        let arguments = notify_arguments(replaces.unwrap_or(0), kind, title, body);
        let reply = call("Notify", arguments, "(u)")?;
        reply.child_value(0).get::<u32>().ok_or_else(|| "No notification ID".to_owned())
    }

    pub fn close(id: u32) {
        // It may be gone already, which some services call an error.
        let _ = call("CloseNotification", (id,).to_variant(), "()");
    }

    /// Follow what happens to our notifications. Call from the main thread: that
    /// is where the signals then arrive.
    pub fn listen<R: Runtime>(app: &AppHandle<R>) {
        let bus: DBusConnection = match gio::bus_get_sync(BusType::Session, Cancellable::NONE) {
            Ok(bus) => bus,
            Err(e) => return tracing::warn!("calls: no session bus, so no notifications about calls: {e}"),
        };
        let app = app.clone();
        // The subscription lives as long as the connection, which is the app's.
        bus.signal_subscribe(
            Some(SERVICE),
            Some(SERVICE),
            None,
            Some(PATH),
            None,
            DBusSignalFlags::NONE,
            move |_, _, _, _, signal, arguments| on_signal(&app, signal, arguments),
        );
        std::mem::forget(bus);
    }

    fn on_signal<R: Runtime>(app: &AppHandle<R>, signal: &str, arguments: &Variant) {
        let notices = app.state::<CallNotices>();
        let Some(id) = arguments.try_child_value(0).and_then(|id| id.get::<u32>()) else { return };
        // Everyone's notifications come past here.
        let Some(room_id) = notices.room_of(id) else { return };
        let detail = arguments.try_child_value(1);
        let action = match signal {
            // Comes just before the action, and lets the window take the focus.
            "ActivationToken" => {
                let window = app.get_webview_window("main").and_then(|w| w.gtk_window().ok());
                if let (Some(window), Some(token)) = (window, detail.and_then(|t| t.get::<String>())) {
                    window.set_startup_id(&token);
                }
                return;
            }
            "ActionInvoked" => match detail.and_then(|key| key.get::<String>()).as_deref() {
                Some("join") => "join",
                Some("decline") => "decline",
                _ => "open",
            },
            "NotificationClosed" => {
                notices.take(&room_id);
                if detail.and_then(|reason| reason.get::<u32>()) != Some(DISMISSED) {
                    return;
                }
                "decline"
            }
            _ => return,
        };
        // Some services close it after an action and some don't.
        if notices.take(&room_id).is_some() {
            std::thread::spawn(move || close(id));
        }
        if action != "decline" {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.show();
                let _ = window.set_focus();
            }
        }
        if let Err(e) = app.emit(PRESSED, NoticeAction { room_id, action }) {
            tracing::error!("calls: could not pass on a notification's button: {e}");
        }
    }
}

#[cfg(all(test, target_os = "linux"))]
mod tests {
    use super::*;
    use gtk::glib::VariantDict;

    #[test]
    fn a_ringing_call_can_be_answered_and_stays_up() {
        let arguments = linux::notify_arguments(7, NoticeKind::Ringing, "Lin & co", "<b>hi</b>");
        assert_eq!(arguments.type_().as_str(), "(susssasa{sv}i)");
        assert_eq!(arguments.child_value(1).get::<u32>(), Some(7));
        assert_eq!(arguments.child_value(3).get::<String>().unwrap(), "Lin & co");
        assert_eq!(arguments.child_value(4).get::<String>().unwrap(), "&lt;b&gt;hi&lt;/b&gt;");
        let actions = arguments.child_value(5).get::<Vec<String>>().unwrap();
        assert_eq!(actions, ["default", "Open", "join", "Join", "decline", "Not now"]);
        let hints = VariantDict::new(Some(&arguments.child_value(6)));
        assert_eq!(hints.lookup::<u8>("urgency").unwrap(), Some(2));
        assert_eq!(arguments.child_value(7).get::<i32>(), Some(0));
    }

    #[test]
    fn a_missed_call_cannot_be_joined() {
        let arguments = linux::notify_arguments(0, NoticeKind::Missed, "", "");
        assert_eq!(arguments.child_value(5).get::<Vec<String>>().unwrap(), ["default", "Open"]);
    }

    #[test]
    fn only_a_rooms_own_notification_is_its() {
        let notices = CallNotices::default();
        notices.set("!a", 3);
        assert_eq!(notices.room_of(3).as_deref(), Some("!a"));
        assert_eq!(notices.room_of(4), None);
        assert_eq!(notices.take("!a"), Some(3));
        assert_eq!(notices.get("!a"), None);
    }
}
