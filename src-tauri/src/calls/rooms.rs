//! Calls in rooms: who is in a room's call, joining and leaving. Fork-only; see
//! "Calls" in PATCHES.md.
//!
//! Matrix only carries who is in a call and how to reach it; sound and picture go
//! between the people in it through VDO.Ninja (`src/calls/session.ts`). Two state
//! events, so that anyone in the room sees a call without joining it:
//!
//! - [`CALL_EVENT`], state key `""`: the VDO.Ninja room and its password. An
//!   admin adds it once, which is what turns calls on in a room.
//! - [`MEMBER_EVENT`], one per device in the call. It lapses unless it is renewed,
//!   so a Quark that crashed drops out by itself. Leaving empties it.
//!
//! State events are not encrypted, even in an encrypted room: the homeserver's
//! admin can read the password, and so can everyone in the room.

use std::sync::Mutex;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use matrix_sdk::deserialized_responses::RawAnySyncOrStrippedState;
use matrix_sdk::ruma::events::room::member::MembershipState;
use matrix_sdk::ruma::events::StateEventType;
use matrix_sdk::ruma::serde::Raw;
use matrix_sdk::ruma::{RoomId, UserId};
use matrix_sdk::sync::SyncResponse;
use matrix_sdk::{Client, Room};
use rand::distributions::{Alphanumeric, DistString};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager, Runtime, State};

use crate::matrix::client::MatrixState;

const CALL_EVENT: &str = "tel.quark.call";
const MEMBER_EVENT: &str = "tel.quark.call.member";
/// Tells the frontend which rooms' calls to read again: a list of room IDs.
const CHANGED: &str = "quark://sync/calls";

/// How long an entry lasts without being renewed. The frontend renews it every
/// `RENEW_MS` (src/calls/controller.ts), which leaves time for a slow request.
const EXPIRES: Duration = Duration::from_secs(5 * 60);
/// The longest lifetime to believe from someone else's entry.
const LONGEST_EXPIRES: Duration = Duration::from_secs(60 * 60);
/// How long closing the window waits for the homeserver to hear that we left.
const LEAVE_ON_CLOSE: Duration = Duration::from_secs(2);

/// The room whose call this device is in, for leaving it when Quark closes.
#[derive(Default)]
pub struct ActiveCall(Mutex<Option<String>>);

/// How to reach a room's call on VDO.Ninja.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct CallAccess {
    pub room: String,
    pub password: String,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct CallMember {
    pub user_id: String,
    pub device_id: String,
    pub display_name: Option<String>,
    pub avatar_url: Option<String>,
    /// Their stream in the VDO.Ninja room.
    pub stream_id: String,
    /// By the server's clock, like `expires_ts`.
    pub joined_ts: u64,
    pub expires_ts: u64,
    pub muted: bool,
    pub camera: bool,
    /// Whether this is the device asking.
    pub own: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct RoomCall {
    pub room_id: String,
    /// `None` while calls are off in this room.
    pub access: Option<CallAccess>,
    /// Who is in it, first in first. Expired entries are left out.
    pub members: Vec<CallMember>,
    pub can_join: bool,
    /// Whether this account may turn calls on, or give the call a new address.
    pub can_set_up: bool,
}

/// What this device tells the others about itself.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OwnEntry {
    pub stream_id: String,
    /// By this device's clock.
    pub joined_ts: u64,
    pub muted: bool,
    pub camera: bool,
}

/// A member event as it is stored.
#[derive(Deserialize)]
struct MemberEvent {
    sender: String,
    state_key: String,
    origin_server_ts: u64,
    content: MemberContent,
}

#[derive(Deserialize)]
struct MemberContent {
    stream_id: String,
    /// How long they had been in the call when they sent this, in ms. That and
    /// `expires` count from when the server got the event: people's clocks differ
    /// by more than they would notice.
    #[serde(default)]
    since_join: u64,
    expires: u64,
    #[serde(default)]
    muted: bool,
    #[serde(default)]
    camera: bool,
}

/// VDO.Ninja takes letters, digits and underscores, and these end up in links.
fn is_token(text: &str) -> bool {
    (1..=64).contains(&text.len()) && text.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_')
}

/// A member event's state key. It can't start with the user ID: homeservers only
/// let `@user:server` write keys that start with an `@` when they are exactly
/// that, and one person may be in a call with two devices.
fn state_key(user_id: &str, device_id: &str) -> String {
    format!("_{user_id}_{device_id}")
}

/// The person and device an event puts in the call, or `None` if it takes one
/// out, has expired at `now`, or was written by someone other than it names.
fn read_member(event: &Value, now: u64) -> Option<CallMember> {
    let event: MemberEvent = serde_json::from_value(event.clone()).ok()?;
    let device_id = event.state_key.strip_prefix(&state_key(&event.sender, ""))?;
    let content = event.content;
    let lifetime = content.expires.min(LONGEST_EXPIRES.as_millis() as u64);
    let expires_ts = event.origin_server_ts.saturating_add(lifetime);
    (expires_ts > now && is_token(&content.stream_id)).then(|| CallMember {
        device_id: device_id.to_owned(),
        user_id: event.sender,
        display_name: None,
        avatar_url: None,
        stream_id: content.stream_id,
        joined_ts: event.origin_server_ts.saturating_sub(content.since_join),
        expires_ts,
        muted: content.muted,
        camera: content.camera,
        own: false,
    })
}

fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64)
}

fn json_of(raw: RawAnySyncOrStrippedState) -> Option<Value> {
    match raw {
        RawAnySyncOrStrippedState::Sync(raw) => raw.deserialize_as().ok(),
        RawAnySyncOrStrippedState::Stripped(raw) => raw.deserialize_as().ok(),
    }
}

async fn read_access(room: &Room) -> Option<CallAccess> {
    let raw = room.get_state_event(StateEventType::from(CALL_EVENT), "").await.ok()??;
    let access: CallAccess = serde_json::from_value(json_of(raw)?.get("content")?.clone()).ok()?;
    (is_token(&access.room) && is_token(&access.password)).then_some(access)
}

async fn read_members(room: &Room) -> Vec<CallMember> {
    let events = room.get_state_events(StateEventType::from(MEMBER_EVENT)).await.unwrap_or_default();
    let now = now_ms();
    let own_key = own_state_key(&room.client()).ok();
    let mut members = Vec::new();
    for event in events.into_iter().filter_map(json_of) {
        let Some(mut member) = read_member(&event, now) else { continue };
        member.own = own_key == Some(state_key(&member.user_id, &member.device_id));
        let Ok(user_id) = UserId::parse(&member.user_id) else { continue };
        // Members are loaded lazily, so someone may be in the call and not be known yet.
        if let Ok(Some(profile)) = room.get_member_no_sync(&user_id).await {
            // Someone who left the room can no longer take their entry out of it.
            if *profile.membership() != MembershipState::Join {
                continue;
            }
            member.display_name = profile.display_name().map(str::to_owned);
            member.avatar_url = profile.avatar_url().map(ToString::to_string);
        }
        members.push(member);
    }
    members.sort_by(|a, b| (a.joined_ts, &a.stream_id).cmp(&(b.joined_ts, &b.stream_id)));
    members
}

/// Whether `user_id` made this room and so may do anything in it. From room
/// version 12 on, the creators are above all power levels and not listed there,
/// which matrix-sdk 0.9 doesn't know.
async fn is_creator(room: &Room, user_id: &UserId) -> bool {
    let raw = room.get_state_event(StateEventType::RoomCreate, "").await.ok().flatten();
    let Some(event) = raw.and_then(json_of) else { return false };
    let version = event["content"]["room_version"].as_str().unwrap_or("1");
    // Versions with a name instead of a number are experiments.
    if version.parse::<u32>().map_or(true, |version| version < 12) {
        return false;
    }
    let more = event["content"]["additional_creators"].as_array();
    event["sender"] == user_id.as_str() || more.is_some_and(|ids| ids.iter().any(|id| id == user_id.as_str()))
}

async fn read_call(room: &Room) -> RoomCall {
    let access = read_access(room).await;
    let client = room.client();
    let (me, creator) = match client.user_id() {
        Some(id) => (room.get_member_no_sync(id).await.ok().flatten(), is_creator(room, id).await),
        None => (None, false),
    };
    let may_send = |kind: StateEventType| creator || me.as_ref().is_some_and(|m| m.can_send_state(kind));
    let can_join = may_send(MEMBER_EVENT.into());
    RoomCall {
        room_id: room.room_id().to_string(),
        members: if access.is_some() { read_members(room).await } else { Vec::new() },
        access,
        can_join,
        can_set_up: may_send(CALL_EVENT.into()) && may_send(StateEventType::RoomPowerLevels),
    }
}

fn get_client(state: &MatrixState) -> Result<Client, String> {
    let guard = state.0.lock().map_err(|_| "State lock poisoned")?;
    guard.clone().ok_or_else(|| "Not logged in".to_owned())
}

fn room(client: &Client, room_id: &str) -> Result<Room, String> {
    let id = RoomId::parse(room_id).map_err(|e| format!("Invalid room ID: {e}"))?;
    client.get_room(&id).ok_or_else(|| format!("Room {room_id} not found"))
}

fn own_state_key(client: &Client) -> Result<String, String> {
    match (client.user_id(), client.device_id()) {
        (Some(user), Some(device)) => Ok(state_key(user.as_str(), device.as_str())),
        _ => Err("Not logged in".into()),
    }
}

/// Turn calls on in a room, or, where they are on, give the call a new address
/// so that guest links handed out before stop working.
async fn set_up(client: &Client, room_id: &str) -> Result<(), String> {
    let room = room(client, room_id)?;
    // First, so that a room never offers a call its members can't join.
    let mut levels = crate::matrix::rooms::get_power_levels(client, room_id).await?;
    let needed = levels.events.get(MEMBER_EVENT).copied().unwrap_or(levels.state_default);
    if needed > levels.users_default {
        levels.events.insert(MEMBER_EVENT.into(), levels.users_default);
        crate::matrix::rooms::set_power_levels(client, room_id, levels).await?;
    }
    let random = |length| Alphanumeric.sample_string(&mut rand::thread_rng(), length);
    let access = json!({ "room": format!("quark_{}", random(16)), "password": random(20) });
    room.send_state_event_raw(CALL_EVENT, "", access)
        .await
        .map_err(|e| format!("Couldn't turn calls on: {e}"))?;
    Ok(())
}

async fn write_entry(client: &Client, room_id: &str, content: Value) -> Result<(), String> {
    room(client, room_id)?
        .send_state_event_raw(MEMBER_EVENT, &own_state_key(client)?, content)
        .await
        .map_err(|e| format!("Couldn't update the call: {e}"))?;
    Ok(())
}

fn entry_content(entry: &OwnEntry) -> Value {
    json!({
        "stream_id": entry.stream_id,
        "since_join": now_ms().saturating_sub(entry.joined_ts),
        "expires": EXPIRES.as_millis() as u64,
        "muted": entry.muted,
        "camera": entry.camera,
    })
}

/// Which rooms' calls a sync response changes.
fn changed_rooms(response: &SyncResponse) -> Vec<String> {
    fn is_call<T>(raw: &Raw<T>) -> bool {
        let kind = raw.get_field::<String>("type").ok().flatten();
        matches!(kind.as_deref(), Some(CALL_EVENT | MEMBER_EVENT))
    }
    let joined = response.rooms.join.iter().filter(|(_, update)| {
        update.state.iter().any(is_call) || update.timeline.events.iter().any(|e| is_call(e.raw()))
    });
    joined.map(|(id, _)| id).chain(response.rooms.leave.keys()).map(ToString::to_string).collect()
}

/// Tell the frontend about calls that changed. Called for every sync response,
/// once the store has it.
pub fn on_sync(app: &AppHandle, response: &SyncResponse) {
    let rooms = changed_rooms(response);
    if !rooms.is_empty() {
        if let Err(e) = app.emit(CHANGED, rooms) {
            tracing::error!("calls: could not report a change: {e}");
        }
    }
}

/// Leave the call before the window closes. The entry would lapse by itself, but
/// until then everyone would see someone in the call who is gone.
pub fn leave_on_close<R: Runtime>(app: &AppHandle<R>) {
    app.manage(ActiveCall::default());
    let Some(window) = app.get_webview_window("main") else { return };
    let app = app.clone();
    window.clone().on_window_event(move |event| {
        let tauri::WindowEvent::CloseRequested { api, .. } = event else { return };
        let active = app.state::<ActiveCall>().0.lock().ok().and_then(|mut room| room.take());
        let Some(room_id) = active else { return };
        let Ok(client) = get_client(&app.state::<MatrixState>()) else { return };
        api.prevent_close();
        // What people see closing is the window, not the request.
        let _ = window.hide();
        let window = window.clone();
        tauri::async_runtime::spawn(async move {
            let left = write_entry(&client, &room_id, json!({}));
            if tokio::time::timeout(LEAVE_ON_CLOSE, left).await.is_err() {
                tracing::warn!("calls: closing without having left the call");
            }
            let _ = window.destroy();
        });
    });
}

/// Every room that has calls on.
#[tauri::command]
pub async fn get_calls(state: State<'_, MatrixState>) -> Result<Vec<RoomCall>, String> {
    let client = get_client(&state)?;
    let mut calls = Vec::new();
    for room in client.joined_rooms() {
        if read_access(&room).await.is_some() {
            calls.push(read_call(&room).await);
        }
    }
    Ok(calls)
}

#[tauri::command]
pub async fn get_room_call(state: State<'_, MatrixState>, room_id: String) -> Result<RoomCall, String> {
    let client = get_client(&state)?;
    Ok(read_call(&room(&client, &room_id)?).await)
}

#[tauri::command]
pub async fn set_up_call(state: State<'_, MatrixState>, room_id: String) -> Result<(), String> {
    set_up(&get_client(&state)?, &room_id).await
}

/// Say that this device is in the call. Also renews that, and updates the flags.
#[tauri::command]
pub async fn enter_call(
    state: State<'_, MatrixState>,
    active: State<'_, ActiveCall>,
    room_id: String,
    entry: OwnEntry,
) -> Result<(), String> {
    let client = get_client(&state)?;
    // Before the request: closing the window halfway through still has to leave.
    if let Ok(mut active) = active.0.lock() {
        *active = Some(room_id.clone());
    }
    write_entry(&client, &room_id, entry_content(&entry)).await
}

#[tauri::command]
pub async fn leave_call(
    state: State<'_, MatrixState>,
    active: State<'_, ActiveCall>,
    room_id: String,
) -> Result<(), String> {
    let client = get_client(&state)?;
    if let Ok(mut active) = active.0.lock() {
        if active.as_deref() == Some(&room_id) {
            *active = None;
        }
    }
    write_entry(&client, &room_id, json!({})).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::matrix::test_support::{joined_rooms, own_join, state_event, TestHomeserver, ME};
    use wiremock::matchers::{method, path_regex};
    use wiremock::{Mock, ResponseTemplate};

    const ADA: &str = "@ada:example.org";

    fn entry(sender: &str, key: &str, sent: u64, content: Value) -> Value {
        json!({
            "type": MEMBER_EVENT, "state_key": key, "sender": sender,
            "event_id": format!("$entry-{}", key.replace(['@', ':'], "-")), "origin_server_ts": sent, "content": content,
        })
    }

    fn in_call(stream_id: &str) -> Value {
        json!({ "stream_id": stream_id, "since_join": 9_000, "expires": 300_000 })
    }

    fn levels(own: i64) -> Value {
        state_event("m.room.power_levels", "", ME, json!({ "users": { ME: own } }))
    }

    #[test]
    fn an_entry_lasts_from_when_the_server_got_it() {
        let event = entry(ADA, "_@ada:example.org_PHONE_1", 1_000, in_call("quark_a"));
        let member = read_member(&event, 300_999).unwrap();
        assert_eq!((member.user_id.as_str(), member.device_id.as_str()), (ADA, "PHONE_1"));
        assert_eq!(member.expires_ts, 301_000);
        // Longer ago than the server has been counting.
        assert_eq!(member.joined_ts, 0);
        assert_eq!(read_member(&event, 301_000), None);
    }

    #[test]
    fn nobody_can_put_someone_else_in_a_call() {
        let event = entry("@eve:example.org", "_@ada:example.org_PHONE", 1_000, in_call("quark_a"));
        assert_eq!(read_member(&event, 2_000), None);
    }

    #[test]
    fn an_entry_cannot_ask_to_stay_for_ever() {
        let content = json!({ "stream_id": "quark_a", "expires": u64::MAX });
        let event = entry(ADA, "_@ada:example.org_PHONE", 1_000, content);
        assert_eq!(read_member(&event, 2_000).unwrap().expires_ts, 3_601_000);
    }

    #[test]
    fn a_stream_that_would_change_a_link_is_ignored() {
        let event = entry(ADA, "_@ada:example.org_PHONE", 1_000, in_call("a&director"));
        assert_eq!(read_member(&event, 2_000), None);
    }

    #[tokio::test]
    async fn reads_a_rooms_call() {
        let id = "!call-read:example.org";
        let hs = TestHomeserver::new().await;
        let now = now_ms();
        let left = state_event("m.room.member", "@gone:example.org", "@gone:example.org", json!({ "membership": "leave" }));
        hs.sync(joined_rooms(&[(
            id,
            vec![
                own_join(),
                left,
                levels(100),
                state_event(CALL_EVENT, "", ME, json!({ "room": "quark_x", "password": "pw" })),
                entry(ADA, "_@ada:example.org_A", now, json!({ "stream_id": "a", "expires": 300_000, "muted": true })),
                entry(ME, "_@me:example.org_QUARKTEST", now, in_call("me")),
                entry(ADA, "_@ada:example.org_OLD", now - 400_000, in_call("old")),
                entry(ADA, "_@ada:example.org_LEFT", now, json!({})),
                entry("@gone:example.org", "_@gone:example.org_B", now, in_call("gone")),
            ],
        )]))
        .await;
        let call = read_call(&room(&hs.client, id).unwrap()).await;
        assert_eq!(call.access.unwrap().room, "quark_x");
        assert!(call.can_join && call.can_set_up);
        let members: Vec<_> = call.members.iter().map(|m| (m.stream_id.as_str(), m.own, m.muted)).collect();
        assert_eq!(members, [("me", true, false), ("a", false, true)]);
    }

    #[tokio::test]
    async fn turning_calls_on_lets_everyone_join() {
        let id = "!call-setup:example.org";
        let hs = TestHomeserver::new().await;
        Mock::given(method("PUT"))
            .and(path_regex("/state/"))
            .respond_with(ResponseTemplate::new(200).set_body_json(json!({ "event_id": "$sent" })))
            .mount(&hs.server)
            .await;
        hs.sync(joined_rooms(&[(id, vec![own_join(), levels(100)])])).await;
        set_up(&hs.client, id).await.unwrap();

        let sent: Vec<(String, Value)> = hs
            .server
            .received_requests()
            .await
            .unwrap()
            .iter()
            .filter(|r| r.url.path().contains("/state/"))
            .map(|r| (r.url.path().to_owned(), r.body_json().unwrap()))
            .collect();
        assert!(sent[0].0.contains("m.room.power_levels"));
        assert_eq!(sent[0].1["events"][MEMBER_EVENT], 0);
        assert_eq!(sent[0].1["users"][ME], 100);
        assert!(sent[1].0.contains(CALL_EVENT));
        assert!(is_token(sent[1].1["room"].as_str().unwrap()));
        assert!(is_token(sent[1].1["password"].as_str().unwrap()));
    }

    #[tokio::test]
    async fn a_plain_member_cannot_turn_calls_on() {
        let id = "!call-member:example.org";
        let hs = TestHomeserver::new().await;
        hs.sync(joined_rooms(&[(id, vec![own_join(), levels(0)])])).await;
        let call = read_call(&room(&hs.client, id).unwrap()).await;
        assert!(call.access.is_none() && !call.can_join && !call.can_set_up);
    }

    #[tokio::test]
    async fn the_creator_of_a_version_12_room_can_turn_calls_on() {
        let hs = TestHomeserver::new().await;
        let create = |creator: &str, version: &str| {
            state_event("m.room.create", "", creator, json!({ "room_version": version }))
        };
        let nobody_listed = || state_event("m.room.power_levels", "", ADA, json!({ "users": {} }));
        let rooms = [
            ("!call-v12-mine:example.org", create(ME, "12"), true),
            ("!call-v12-theirs:example.org", create(ADA, "12"), false),
            ("!call-v11-mine:example.org", create(ME, "11"), false),
        ];
        let state: Vec<_> =
            rooms.iter().map(|(id, create, _)| (*id, vec![create.clone(), own_join(), nobody_listed()])).collect();
        hs.sync(joined_rooms(&state)).await;
        for (id, _, allowed) in rooms {
            assert_eq!(read_call(&room(&hs.client, id).unwrap()).await.can_set_up, allowed, "{id}");
        }
    }

    #[tokio::test]
    async fn a_sync_names_only_the_rooms_whose_call_changed() {
        let hs = TestHomeserver::new().await;
        let response = hs
            .sync(joined_rooms(&[
                ("!call-busy:example.org", vec![own_join(), entry(ADA, "_@ada:example.org_A", 1, json!({}))]),
                ("!call-quiet:example.org", vec![own_join()]),
            ]))
            .await;
        assert_eq!(changed_rooms(&response), ["!call-busy:example.org"]);
    }
}
