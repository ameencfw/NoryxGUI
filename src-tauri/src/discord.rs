//! Discord Rich Presence over Discord's local IPC pipe.
//!
//! All IPC happens on one background thread fed by a channel, so a slow or missing
//! Discord client never blocks the app. When Discord isn't running, the latest
//! presence is kept and a reconnect is tried at most every 30 seconds; nothing runs
//! while the feature is turned off.

use discord_rich_presence::activity::{Activity, ActivityType, Assets, Button, Timestamps};
use discord_rich_presence::{DiscordIpc, DiscordIpcClient};
use serde::{Deserialize, Serialize};
use std::sync::mpsc::{channel, RecvTimeoutError, Sender};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};

const RETRY: Duration = Duration::from_secs(30);

#[derive(Debug, Clone, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Presence {
    pub client_id: String,
    pub name: Option<String>,
    pub details: Option<String>,
    pub state: Option<String>,
    /// Unix time in milliseconds.
    pub start: Option<i64>,
    pub large_image: Option<String>,
    pub large_text: Option<String>,
    #[serde(default)]
    pub buttons: Vec<PresenceButton>,
}

#[derive(Debug, Clone, Deserialize, PartialEq)]
pub struct PresenceButton {
    pub label: String,
    pub url: String,
}

#[derive(Debug, Clone, Copy, Serialize, PartialEq)]
#[serde(rename_all = "kebab-case")]
pub enum Status {
    Off,
    Connecting,
    Connected,
    Unavailable,
}

enum Msg {
    Set(Box<Presence>),
    Clear,
}

#[derive(Default)]
pub struct DiscordState {
    tx: Mutex<Option<Sender<Msg>>>,
}

/// Discord wants 2..=128 characters for text fields.
fn fit(text: &str, max: usize) -> Option<String> {
    let t = text.trim();
    if t.is_empty() {
        return None;
    }
    let mut out: String = t.chars().take(max).collect();
    if t.chars().count() > max {
        out.pop();
        out.push('…');
    }
    if out.chars().count() < 2 {
        out.push(' ');
        out.push('\u{200b}');
    }
    Some(out)
}

fn apply(client: &mut DiscordIpcClient, p: &Presence) -> Result<(), String> {
    let details = p.details.as_deref().and_then(|s| fit(s, 128));
    let state = p.state.as_deref().and_then(|s| fit(s, 128));
    let large_text = p.large_text.as_deref().and_then(|s| fit(s, 128));
    let buttons: Vec<(String, String)> = p
        .buttons
        .iter()
        .filter(|b| b.url.starts_with("https://"))
        .take(2)
        .filter_map(|b| fit(&b.label, 32).map(|l| (l, b.url.clone())))
        .collect();

    let mut activity = Activity::new().activity_type(ActivityType::Playing);
    if let Some(name) = p.name.as_deref() {
        activity = activity.name(name);
    }
    if let Some(d) = details.as_deref() {
        activity = activity.details(d);
    }
    if let Some(s) = state.as_deref() {
        activity = activity.state(s);
    }
    if let Some(start) = p.start {
        activity = activity.timestamps(Timestamps::new().start(start));
    }
    if let Some(img) = p.large_image.as_deref() {
        let mut assets = Assets::new().large_image(img);
        if let Some(t) = large_text.as_deref() {
            assets = assets.large_text(t);
        }
        activity = activity.assets(assets);
    }
    if !buttons.is_empty() {
        activity = activity.buttons(
            buttons
                .iter()
                .map(|(l, u)| Button::new(l.as_str(), u.as_str()))
                .collect(),
        );
    }
    client.set_activity(activity).map_err(|e| e.to_string())
}

fn worker(app: AppHandle, rx: std::sync::mpsc::Receiver<Msg>) {
    let mut client: Option<(String, DiscordIpcClient)> = None;
    let mut pending: Option<Presence> = None;
    let mut last_try: Option<Instant> = None;
    let mut status = Status::Off;
    let set_status = |s: Status, current: &mut Status| {
        if *current != s {
            *current = s;
            let _ = app.emit("discord-status", s);
        }
    };

    loop {
        // Wait for the next message; while a presence is waiting for Discord, wake up to retry.
        let msg = if pending.is_some() && client.is_none() {
            match rx.recv_timeout(RETRY) {
                Ok(m) => Some(m),
                Err(RecvTimeoutError::Timeout) => None,
                Err(RecvTimeoutError::Disconnected) => break,
            }
        } else {
            match rx.recv() {
                Ok(m) => Some(m),
                Err(_) => break,
            }
        };

        match msg {
            Some(Msg::Clear) => {
                pending = None;
                if let Some((_, mut c)) = client.take() {
                    let _ = c.clear_activity();
                    let _ = c.close();
                }
                set_status(Status::Off, &mut status);
                continue;
            }
            Some(Msg::Set(p)) => {
                // A different application id needs a fresh connection.
                if client.as_ref().is_some_and(|(id, _)| *id != p.client_id) {
                    if let Some((_, mut c)) = client.take() {
                        let _ = c.close();
                    }
                }
                pending = Some(*p);
                last_try = None;
            }
            None => {}
        }

        let Some(presence) = pending.clone() else {
            continue;
        };

        if client.is_none() {
            if last_try.is_some_and(|t| t.elapsed() < RETRY) {
                continue;
            }
            last_try = Some(Instant::now());
            set_status(Status::Connecting, &mut status);
            let mut c = DiscordIpcClient::new(&presence.client_id);
            if c.connect().is_ok() {
                client = Some((presence.client_id.clone(), c));
            } else {
                set_status(Status::Unavailable, &mut status);
                continue;
            }
        }

        if let Some((_, c)) = client.as_mut() {
            if apply(c, &presence).is_ok() {
                set_status(Status::Connected, &mut status);
            } else {
                // Discord was closed: drop the connection and retry later.
                let _ = c.close();
                client = None;
                last_try = Some(Instant::now());
                set_status(Status::Unavailable, &mut status);
            }
        }
    }

    if let Some((_, mut c)) = client.take() {
        let _ = c.clear_activity();
        let _ = c.close();
    }
}

impl DiscordState {
    fn sender(&self, app: &AppHandle) -> Sender<Msg> {
        let mut guard = self.tx.lock().unwrap();
        if let Some(tx) = guard.as_ref() {
            return tx.clone();
        }
        let (tx, rx) = channel();
        let handle = app.clone();
        std::thread::Builder::new()
            .name("discord-rpc".into())
            .spawn(move || worker(handle, rx))
            .expect("failed to start Discord thread");
        *guard = Some(tx.clone());
        tx
    }

    pub fn set(&self, app: &AppHandle, presence: Presence) -> Result<(), String> {
        if presence.client_id.trim().is_empty()
            || !presence.client_id.chars().all(|c| c.is_ascii_digit())
        {
            return Err("Discord application id is not set".into());
        }
        self.sender(app)
            .send(Msg::Set(Box::new(presence)))
            .map_err(|e| e.to_string())
    }

    pub fn clear(&self) {
        if let Some(tx) = self.tx.lock().unwrap().as_ref() {
            let _ = tx.send(Msg::Clear);
        }
    }

    /// Stops the worker thread, clearing the presence first.
    pub fn shutdown(&self) {
        if let Ok(mut guard) = self.tx.try_lock() {
            if let Some(tx) = guard.take() {
                let _ = tx.send(Msg::Clear);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fits_discord_limits() {
        assert_eq!(fit("", 128), None);
        assert_eq!(fit("   ", 128), None);
        assert_eq!(fit("a", 128).unwrap().chars().count(), 3);
        let long = "x".repeat(200);
        let out = fit(&long, 128).unwrap();
        assert_eq!(out.chars().count(), 128);
        assert!(out.ends_with('…'));
        assert_eq!(fit("Coding", 128).as_deref(), Some("Coding"));
    }
}
