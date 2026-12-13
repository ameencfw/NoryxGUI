//! Lifecycle of the private OpenCode server process owned by this app.
//!
//! The server is bound to 127.0.0.1 on a free port and protected with a random
//! per-launch password (HTTP Basic auth, user `opencode`). The password only lives
//! in memory and is handed to the webview so it can talk to the server directly.

use crate::detect::{self, hide_window};
use base64::Engine;
use rand::RngCore;
use serde::Serialize;
use std::collections::VecDeque;
use std::path::PathBuf;
use std::process::Stdio;
use std::sync::Arc;
use std::time::Duration;
use tauri::{AppHandle, Emitter};
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::process::{Child, Command};
use tokio::sync::Mutex;

const LOG_LINES: usize = 300;
const STARTUP_TIMEOUT: Duration = Duration::from_secs(45);

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerInfo {
    pub url: String,
    pub username: String,
    pub password: String,
    pub pid: u32,
    pub version: String,
    pub executable: String,
}

#[derive(Default)]
pub struct ServerState {
    child: Mutex<Option<Child>>,
    info: Mutex<Option<ServerInfo>>,
    logs: Arc<std::sync::Mutex<VecDeque<String>>>,
    generation: std::sync::atomic::AtomicU64,
}

fn random_password() -> String {
    let mut bytes = [0u8; 32];
    rand::thread_rng().fill_bytes(&mut bytes);
    base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(bytes)
}

fn free_port() -> Result<u16, String> {
    let listener = std::net::TcpListener::bind("127.0.0.1:0").map_err(|e| e.to_string())?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    Ok(port)
}

/// Masks secrets before a line is stored or shown in the troubleshooting log.
fn redact(line: &str, password: &str) -> String {
    let mut out = crate::guard::redact_secrets(&line.replace(password, "••••••"));
    if let Some(idx) = out.to_lowercase().find("server password") {
        out.truncate(idx + "server password".len());
        out.push_str(" ••••••");
    }
    out
}

impl ServerState {
    fn push_log(&self, line: String) {
        let mut logs = self.logs.lock().unwrap();
        if logs.len() >= LOG_LINES {
            logs.pop_front();
        }
        logs.push_back(line);
    }

    pub fn logs(&self) -> Vec<String> {
        self.logs.lock().unwrap().iter().cloned().collect()
    }

    pub async fn info(&self) -> Option<ServerInfo> {
        let mut child = self.child.lock().await;
        if let Some(c) = child.as_mut() {
            if let Ok(Some(_)) = c.try_wait() {
                *child = None;
                *self.info.lock().await = None;
            }
        }
        self.info.lock().await.clone()
    }

    pub async fn stop(&self) {
        self.generation
            .fetch_add(1, std::sync::atomic::Ordering::SeqCst);
        if let Some(mut child) = self.child.lock().await.take() {
            let _ = child.start_kill();
            let _ = tokio::time::timeout(Duration::from_secs(5), child.wait()).await;
            self.push_log("[noryxgui] server stopped".into());
        }
        *self.info.lock().await = None;
    }

    /// Best-effort synchronous kill used while the app is exiting.
    pub fn kill_blocking(&self) {
        if let Ok(mut guard) = self.child.try_lock() {
            if let Some(child) = guard.as_mut() {
                let _ = child.start_kill();
            }
            *guard = None;
        }
    }

    pub async fn start(
        self: &Arc<Self>,
        app: AppHandle,
        executable: String,
        working_dir: Option<String>,
        ask_edits: bool,
    ) -> Result<ServerInfo, String> {
        self.stop().await;

        let exe = PathBuf::from(&executable);
        let version = detect::probe(&exe).await?;
        if !detect::is_supported(&version) {
            return Err(format!(
                "OpenCode {version} is not supported. Version {}.{}.{} or newer is required.",
                detect::MIN_SUPPORTED.0,
                detect::MIN_SUPPORTED.1,
                detect::MIN_SUPPORTED.2
            ));
        }

        let port = free_port()?;
        let password = random_password();
        let mut cmd = Command::new(&exe);
        cmd.args([
            "serve",
            "--hostname",
            "127.0.0.1",
            "--port",
            &port.to_string(),
        ])
        .env("OPENCODE_SERVER_PASSWORD", &password)
        .envs(ask_edits_config(ask_edits))
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
        if let Some(dir) = working_dir.filter(|d| std::path::Path::new(d).is_dir()) {
            cmd.current_dir(dir);
        }
        hide_window(&mut cmd);

        self.push_log(format!(
            "[noryxgui] starting {} serve on 127.0.0.1:{port}",
            exe.display()
        ));
        let mut child = cmd
            .spawn()
            .map_err(|e| format!("Could not start OpenCode: {e}"))?;
        let pid = child.id().unwrap_or(0);
        let stdout = child.stdout.take();
        let stderr = child.stderr.take();
        let gen = self.generation.load(std::sync::atomic::Ordering::SeqCst);

        let (ready_tx, mut ready_rx) = tokio::sync::mpsc::channel::<String>(1);
        for (stream, is_stdout) in [
            (
                stdout.map(|s| Box::new(s) as Box<dyn tokio::io::AsyncRead + Send + Unpin>),
                true,
            ),
            (
                stderr.map(|s| Box::new(s) as Box<dyn tokio::io::AsyncRead + Send + Unpin>),
                false,
            ),
        ] {
            let Some(stream) = stream else { continue };
            let state = Arc::clone(self);
            let tx = ready_tx.clone();
            let pw = password.clone();
            let app = app.clone();
            tauri::async_runtime::spawn(async move {
                let mut lines = BufReader::new(stream).lines();
                while let Ok(Some(line)) = lines.next_line().await {
                    if is_stdout {
                        if let Some(url) = line.strip_prefix("server listening on ") {
                            let _ = tx.try_send(url.trim().to_string());
                        }
                    }
                    state.push_log(redact(&line, &pw));
                }
                if is_stdout {
                    state.on_stdout_closed(&app, gen).await;
                }
            });
        }
        drop(ready_tx);

        *self.child.lock().await = Some(child);

        let url = match tokio::time::timeout(STARTUP_TIMEOUT, ready_rx.recv()).await {
            Ok(Some(url)) => url,
            Ok(None) => {
                let code = self.wait_exit_code().await;
                self.stop().await;
                return Err(format!(
                    "OpenCode exited during startup{}. See the server log for details.",
                    code.map(|c| format!(" (code {c})")).unwrap_or_default()
                ));
            }
            Err(_) => {
                self.stop().await;
                return Err("OpenCode did not start within 45 seconds.".into());
            }
        };

        let info = ServerInfo {
            url,
            username: "opencode".into(),
            password,
            pid,
            version,
            executable,
        };
        *self.info.lock().await = Some(info.clone());
        Ok(info)
    }

    async fn wait_exit_code(&self) -> Option<i32> {
        let mut guard = self.child.lock().await;
        let child = guard.as_mut()?;
        tokio::time::timeout(Duration::from_secs(2), child.wait())
            .await
            .ok()?
            .ok()?
            .code()
    }

    /// Called when the server's stdout closes, which happens when the process ends.
    /// Emits `server-exited` unless we stopped (or replaced) the server ourselves.
    /// No event is sent while the server is still starting; `start` reports that failure.
    async fn on_stdout_closed(&self, app: &AppHandle, gen: u64) {
        if self.generation.load(std::sync::atomic::Ordering::SeqCst) != gen {
            return;
        }
        let mut guard = self.child.lock().await;
        let Some(child) = guard.as_mut() else { return };
        let status = tokio::time::timeout(Duration::from_secs(3), child.wait()).await;
        if self.generation.load(std::sync::atomic::Ordering::SeqCst) != gen {
            return;
        }
        let code = status.ok().and_then(|s| s.ok()).and_then(|s| s.code());
        self.push_log(format!("[noryxgui] server exited (code {code:?})"));
        drop(guard);
        let was_running = self.info.lock().await.take().is_some();
        if was_running {
            *self.child.lock().await = None;
            let _ = app.emit("server-exited", code);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn redacts_password() {
        assert_eq!(redact("pw=abc123 here", "abc123"), "pw=•••••• here");
        assert_eq!(
            redact("server password XYZ", "nope"),
            "server password ••••••"
        );
    }

    #[test]
    fn password_is_long_and_random() {
        let a = random_password();
        let b = random_password();
        assert!(a.len() >= 40);
        assert_ne!(a, b);
    }
}

/// Environment for OpenCode when edits need approval: a permission rule that asks before
/// every file edit, added to OPENCODE_CONFIG_CONTENT (kept if the user already set one).
fn ask_edits_config(ask: bool) -> Vec<(String, String)> {
    if !ask {
        return vec![];
    }
    let rule = serde_json::json!({ "action": "edit", "resource": "*", "effect": "ask" });
    let mut config = std::env::var("OPENCODE_CONFIG_CONTENT")
        .ok()
        .and_then(|s| serde_json::from_str::<serde_json::Value>(&s).ok())
        .filter(|v| v.is_object())
        .unwrap_or_else(|| serde_json::json!({}));
    let list = config
        .as_object_mut()
        .map(|o| o.entry("permissions").or_insert_with(|| serde_json::json!([])));
    match list {
        Some(serde_json::Value::Array(rules)) => rules.push(rule),
        // A permissions value that isn't a list: leave the user's config alone.
        _ => return vec![],
    }
    vec![("OPENCODE_CONFIG_CONTENT".into(), config.to_string())]
}

#[cfg(test)]
mod ask_edits_tests {
    use super::ask_edits_config;

    #[test]
    fn adds_an_ask_rule_for_edits() {
        assert!(ask_edits_config(false).is_empty());
        let env = ask_edits_config(true);
        assert_eq!(env[0].0, "OPENCODE_CONFIG_CONTENT");
        let v: serde_json::Value = serde_json::from_str(&env[0].1).unwrap();
        assert_eq!(v["permissions"][0]["action"], "edit");
        assert_eq!(v["permissions"][0]["effect"], "ask");
    }
}
