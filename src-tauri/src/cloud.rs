//! NoryxGUI account: Discord sign-in through the website, and calls to its account API
//! (cloud backup and opt-in usage stats). The sign-in token stays on this side: it is kept
//! in `account.json` next to the settings (never in settings.json, so it isn't exported)
//! and the web page only ever gets the answers.
//!
//! Sign-in: a one-shot listener on 127.0.0.1 (random port) and a random `state` go to the
//! website, which sends the browser to Discord. Discord sends it back to the website, which
//! redirects to the listener with a one-time code. The code (with the same state) is swapped
//! for the token over HTTPS, so the token never appears in a browser address.

use base64::Engine;
use rand::RngCore;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::path::PathBuf;
use std::time::Duration;
use tauri::{AppHandle, Manager};
use tauri_plugin_opener::OpenerExt;
use tokio::io::{AsyncReadExt, AsyncWriteExt};

// The site's own host. amtixdev.xyz redirects here, and a redirect to another host drops the
// Authorization header (on purpose, in reqwest), which would sign the user out at once.
const API: &str = "https://www.amtixdev.xyz/api/noryx";
/// How long the browser sign-in may take.
const LOGIN_WAIT: Duration = Duration::from_secs(300);

fn api_base() -> String {
    // Lets a development build talk to a local `vercel dev` server.
    #[cfg(debug_assertions)]
    if let Ok(v) = std::env::var("NORYX_API") {
        if v.starts_with("http://127.0.0.1:") || v.starts_with("http://localhost:") {
            return v.trim_end_matches('/').to_string();
        }
    }
    API.to_string()
}

/// The account API's address (shared with the Google Drive backups).
pub fn api_url() -> String {
    api_base()
}

fn client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .user_agent(concat!("NoryxGUI/", env!("CARGO_PKG_VERSION")))
        .timeout(Duration::from_secs(60))
        // Never follow redirects: the token must only go to the exact API address.
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|e| e.to_string())
}

fn account_file(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.join("account.json"))
}

#[derive(Serialize, Deserialize, Default)]
struct Stored {
    token: String,
}

fn load_token(app: &AppHandle) -> Option<String> {
    let text = std::fs::read_to_string(account_file(app).ok()?).ok()?;
    let s: Stored = serde_json::from_str(&text).ok()?;
    (!s.token.is_empty()).then_some(s.token)
}

fn save_token(app: &AppHandle, token: &str) -> Result<(), String> {
    let text = serde_json::to_string(&Stored { token: token.to_string() }).map_err(|e| e.to_string())?;
    std::fs::write(account_file(app)?, text).map_err(|e| e.to_string())
}

fn forget_token(app: &AppHandle) {
    if let Ok(p) = account_file(app) {
        let _ = std::fs::remove_file(p);
    }
}

fn random_state() -> String {
    let mut b = [0u8; 32];
    rand::thread_rng().fill_bytes(&mut b);
    base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(b)
}

/// The value of `key` in a query string (values here are base64url, so no decoding needed).
fn query_value<'a>(query: &'a str, key: &str) -> Option<&'a str> {
    query.split('&').find_map(|kv| kv.strip_prefix(key)?.strip_prefix('='))
}

const DONE_PAGE: &str = "<!doctype html><html><head><meta charset=utf-8><title>NoryxGUI</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0b0b10;color:#e8e8ef;font:15px system-ui,sans-serif}main{padding:32px;border:1px solid #26262f;border-radius:16px;background:#13131a;text-align:center}p{color:#a0a0ad}</style></head><body><main><h2>Almost done</h2><p>NoryxGUI is finishing your sign-in and has come back to the front. You can close this tab.</p></main></body></html>";
const NO_EMAIL_PAGE: &str = "<!doctype html><html><head><meta charset=utf-8><title>NoryxGUI</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0b0b10;color:#e8e8ef;font:15px system-ui,sans-serif}main{max-width:440px;padding:32px;border:1px solid #26262f;border-radius:16px;background:#13131a;text-align:center}p{color:#a0a0ad}</style></head><body><main><h2>An email is needed</h2><p>Your Discord account has no verified email. Add and verify one in Discord (User Settings, My Account), then sign in again from NoryxGUI.</p></main></body></html>";
const FAIL_PAGE: &str = "<!doctype html><html><head><meta charset=utf-8><title>NoryxGUI</title></head><body style=\"font:15px system-ui;background:#0b0b10;color:#e8e8ef;display:grid;place-items:center;min-height:100vh\"><p>Sign-in did not finish. Try again from NoryxGUI.</p></body></html>";

/// Waits for the browser to come back with `?code=&state=`. Other requests (a favicon) get 404.
async fn wait_for_code(listener: tokio::net::TcpListener, state: &str) -> Result<String, String> {
    loop {
        let (mut sock, _) = listener.accept().await.map_err(|e| e.to_string())?;
        let mut buf = vec![0u8; 8192];
        let n = tokio::time::timeout(Duration::from_secs(10), sock.read(&mut buf))
            .await
            .map_err(|_| "timeout".to_string())?
            .map_err(|e| e.to_string())?;
        let head = String::from_utf8_lossy(&buf[..n]);
        let target = head.lines().next().and_then(|l| l.split(' ').nth(1)).unwrap_or("");
        let Some(query) = target.strip_prefix("/callback?") else {
            let _ = sock.write_all(b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").await;
            continue;
        };
        let code = query_value(query, "code").unwrap_or("");
        let got_state = query_value(query, "state").unwrap_or("");
        // The website stops sign-in when Discord has no verified email for the account.
        if got_state == state && query_value(query, "error") == Some("no-email") {
            let resp = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n{NO_EMAIL_PAGE}",
                NO_EMAIL_PAGE.len()
            );
            let _ = sock.write_all(resp.as_bytes()).await;
            let _ = sock.shutdown().await;
            return Err("no-email".into());
        }
        let ok = !code.is_empty()
            && code.len() <= 64
            && code.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
            && got_state == state;
        let page = if ok { DONE_PAGE } else { FAIL_PAGE };
        let resp = format!(
            "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n{page}",
            page.len()
        );
        let _ = sock.write_all(resp.as_bytes()).await;
        let _ = sock.shutdown().await;
        return if ok { Ok(code.to_string()) } else { Err("bad-callback".into()) };
    }
}

async fn read_json(res: reqwest::Response) -> Result<Value, String> {
    let status = res.status();
    if status.is_redirection() {
        return Err("server-moved".into());
    }
    let v: Value = res.json().await.unwrap_or(Value::Null);
    if status.is_success() {
        Ok(v)
    } else {
        let code = v.get("error").and_then(Value::as_str).unwrap_or("request-failed");
        Err(if status.as_u16() == 401 { "signed-out".into() } else { code.to_string() })
    }
}

/// Brings the main window back after the browser step, whatever the outcome.
fn bring_back(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
}

/// Opens Discord sign-in in the browser and waits for it. Returns `{ user, admin }`.
#[tauri::command]
pub async fn cloud_login(app: AppHandle) -> Result<Value, String> {
    let out = login_flow(&app).await;
    bring_back(&app);
    out
}

async fn login_flow(app: &AppHandle) -> Result<Value, String> {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.map_err(|e| e.to_string())?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    let state = random_state();
    let url = format!("{}/login?port={port}&state={state}", api_base());
    app.opener().open_url(url, None::<&str>).map_err(|e| e.to_string())?;
    let code = tokio::time::timeout(LOGIN_WAIT, wait_for_code(listener, &state))
        .await
        .map_err(|_| "timeout".to_string())??;
    let res = client()?
        .post(format!("{}/exchange", api_base()))
        .json(&serde_json::json!({ "code": code, "state": state }))
        .send()
        .await
        .map_err(|e| e.to_string())?;
    let v = read_json(res).await?;
    let token = v.get("token").and_then(Value::as_str).ok_or("no-token")?;
    save_token(app, token)?;
    Ok(serde_json::json!({ "user": v.get("user"), "admin": v.get("admin") }))
}

/// Account actions the page may call, with their HTTP method.
fn route(action: &str) -> Option<reqwest::Method> {
    use reqwest::Method;
    Some(match action {
        "me" | "backup" | "stats" | "sync" => Method::GET,
        "logout" | "backup-begin" | "backup-commit" | "stats-add" | "profile" | "sync-put" => Method::POST,
        "backup-delete" | "account-delete" => Method::DELETE,
        _ => return None,
    })
}

/// One JSON call to the account API. Signs out locally when the server says the session ended.
#[tauri::command]
pub async fn cloud_call(app: AppHandle, action: String, body: Option<Value>, query: Option<String>) -> Result<Value, String> {
    let method = route(&action).ok_or("unknown action")?;
    let path = match action.as_str() {
        "stats-add" => "stats",
        "sync-put" => "sync",
        "backup-delete" => "backup",
        "account-delete" => "account",
        a => a,
    };
    if let Some(q) = &query {
        if q.len() > 100 || !q.bytes().all(|b| b.is_ascii_alphanumeric() || b"=&-_".contains(&b)) {
            return Err("bad query".into());
        }
    }
    let token = load_token(&app).ok_or("signed-out")?;
    let url = match &query {
        Some(q) => format!("{}/{path}?{q}", api_base()),
        None => format!("{}/{path}", api_base()),
    };
    let mut req = client()?.request(method, url).bearer_auth(&token);
    if let Some(b) = body {
        req = req.json(&b);
    }
    let res = req.send().await.map_err(|e| e.to_string())?;
    let out = read_json(res).await;
    if matches!(&out, Err(e) if e == "signed-out") || (action == "logout" && out.is_ok()) || (action == "account-delete" && out.is_ok()) {
        forget_token(&app);
    }
    out
}

/// Whether a sign-in token is stored (the page then asks `me` for the details).
#[tauri::command]
pub fn cloud_has_account(app: AppHandle) -> bool {
    load_token(&app).is_some()
}

/// Forgets the token on this device only (used when the server can't be reached).
#[tauri::command]
pub fn cloud_forget(app: AppHandle) {
    forget_token(&app);
}

/// Uploads one backup part (base64 from the page). The server checks the SHA-256.
#[tauri::command]
pub async fn cloud_put_chunk(app: AppHandle, id: String, i: u32, data: String) -> Result<(), String> {
    if id.len() > 64 || !id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_') {
        return Err("bad id".into());
    }
    let bytes = base64::engine::general_purpose::STANDARD.decode(data).map_err(|e| e.to_string())?;
    let hash = format!("{:x}", Sha256::digest(&bytes));
    let token = load_token(&app).ok_or("signed-out")?;
    let res = client()?
        .put(format!("{}/backup-chunk?id={id}&i={i}", api_base()))
        .bearer_auth(token)
        .header("Content-Type", "application/octet-stream")
        .header("X-Chunk-Sha256", hash)
        .body(bytes)
        .send()
        .await
        .map_err(|e| e.to_string())?;
    read_json(res).await.map(|_| ())
}

/// Downloads one backup part, as base64 for the page.
#[tauri::command]
pub async fn cloud_get_chunk(app: AppHandle, i: u32) -> Result<String, String> {
    let token = load_token(&app).ok_or("signed-out")?;
    let res = client()?
        .get(format!("{}/backup-chunk?i={i}", api_base()))
        .bearer_auth(token)
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if !res.status().is_success() {
        return read_json(res).await.map(|_| String::new());
    }
    let bytes = res.bytes().await.map_err(|e| e.to_string())?;
    Ok(base64::engine::general_purpose::STANDARD.encode(bytes))
}

// ── Skills in a backup ──────────────────────────────────────────────────────

#[derive(Serialize, Deserialize)]
pub struct PackedFile {
    /// Path inside the skills folder, "/" separated.
    pub path: String,
    /// File contents, base64.
    pub data: String,
}

const MAX_SKILL_FILE: u64 = 2 * 1024 * 1024;
const MAX_SKILLS_TOTAL: u64 = 40 * 1024 * 1024;

/// Every file in the global skills folder (big files are skipped).
#[tauri::command]
pub fn skills_pack() -> Result<Vec<PackedFile>, String> {
    let root = crate::market::global_root()?;
    let mut out = Vec::new();
    if !root.is_dir() {
        return Ok(out);
    }
    let mut total = 0u64;
    let mut stack = vec![root.clone()];
    while let Some(dir) = stack.pop() {
        let Ok(items) = std::fs::read_dir(&dir) else { continue };
        for item in items.flatten() {
            let Ok(kind) = item.file_type() else { continue };
            let path = item.path();
            if kind.is_dir() {
                stack.push(path);
            } else if kind.is_file() {
                let size = item.metadata().map(|m| m.len()).unwrap_or(u64::MAX);
                if size > MAX_SKILL_FILE || total + size > MAX_SKILLS_TOTAL {
                    continue;
                }
                let Ok(rel) = path.strip_prefix(&root) else { continue };
                let rel = rel.to_string_lossy().replace('\\', "/");
                let bytes = std::fs::read(&path).map_err(|e| e.to_string())?;
                total += size;
                out.push(PackedFile { path: rel, data: base64::engine::general_purpose::STANDARD.encode(bytes) });
            }
        }
    }
    Ok(out)
}

/// A path from a backup that stays inside the skills folder.
fn safe_rel(rel: &str) -> Option<PathBuf> {
    if rel.is_empty() || rel.len() > 400 || rel.starts_with('/') || rel.contains('\\') || rel.contains(':') {
        return None;
    }
    let mut p = PathBuf::new();
    for part in rel.split('/') {
        if part.is_empty() || part == "." || part == ".." {
            return None;
        }
        p.push(part);
    }
    Some(p)
}

/// Writes skills from a backup. Files that already exist are kept. Returns how many were added.
#[tauri::command]
pub fn skills_unpack(files: Vec<PackedFile>) -> Result<u32, String> {
    let root = crate::market::global_root()?;
    let mut added = 0;
    for f in files.iter().take(5000) {
        let Some(rel) = safe_rel(&f.path) else { continue };
        let dest = root.join(rel);
        if dest.exists() {
            continue;
        }
        let bytes = base64::engine::general_purpose::STANDARD.decode(&f.data).map_err(|e| e.to_string())?;
        if bytes.len() as u64 > MAX_SKILL_FILE {
            continue;
        }
        if let Some(parent) = dest.parent() {
            std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        std::fs::write(&dest, bytes).map_err(|e| e.to_string())?;
        added += 1;
    }
    Ok(added)
}

/// Saves restored conversations as Markdown files in Documents\NoryxGUI\Restored conversations
/// and opens the folder. Returns the folder.
#[tauri::command]
pub fn save_restored_chats(app: AppHandle, files: Vec<PackedFile>) -> Result<String, String> {
    let docs = app.path().document_dir().map_err(|e| e.to_string())?;
    let dir = docs.join("NoryxGUI").join("Restored conversations");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    for f in files.iter().take(10_000) {
        let name: String = f
            .path
            .chars()
            .filter(|c| !c.is_control() && !r#"<>:"/\|?*"#.contains(*c))
            .take(120)
            .collect();
        if name.trim().is_empty() || !name.ends_with(".md") {
            continue;
        }
        let bytes = base64::engine::general_purpose::STANDARD.decode(&f.data).map_err(|e| e.to_string())?;
        std::fs::write(dir.join(name.trim()), bytes).map_err(|e| e.to_string())?;
    }
    let text = dir.to_string_lossy().into_owned();
    let _ = app.opener().open_path(text.clone(), None::<&str>);
    Ok(text)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_query_values() {
        assert_eq!(query_value("code=abc&state=xyz", "state"), Some("xyz"));
        assert_eq!(query_value("code=abc", "state"), None);
        assert_eq!(query_value("xcode=1&code=2", "code"), Some("2"));
    }

    #[test]
    fn keeps_skill_paths_inside() {
        assert!(safe_rel("my-skill/SKILL.md").is_some());
        assert!(safe_rel("../evil").is_none());
        assert!(safe_rel("a/../../b").is_none());
        assert!(safe_rel("/etc/passwd").is_none());
        assert!(safe_rel("C:/x").is_none());
        assert!(safe_rel("a\\b").is_none());
        assert!(safe_rel("").is_none());
    }

    async fn hit(port: u16, path: &str) -> String {
        let mut s = tokio::net::TcpStream::connect(("127.0.0.1", port)).await.unwrap();
        s.write_all(format!("GET {path} HTTP/1.1\r\nHost: x\r\n\r\n").as_bytes()).await.unwrap();
        let mut out = String::new();
        let _ = s.read_to_string(&mut out).await;
        out
    }

    #[tokio::test]
    async fn sign_in_callback() {
        // A good code comes through; a favicon request is ignored on the way.
        let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = l.local_addr().unwrap().port();
        let wait = tokio::spawn(async move { wait_for_code(l, "S1").await });
        assert!(hit(port, "/favicon.ico").await.contains("404"));
        assert!(hit(port, "/callback?code=abc_123&state=S1").await.contains("Almost done"));
        assert_eq!(wait.await.unwrap().unwrap(), "abc_123");

        // No verified email: stops at once with "no-email".
        let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = l.local_addr().unwrap().port();
        let wait = tokio::spawn(async move { wait_for_code(l, "S2").await });
        assert!(hit(port, "/callback?error=no-email&state=S2").await.contains("email is needed"));
        assert_eq!(wait.await.unwrap().unwrap_err(), "no-email");

        // A wrong state is refused.
        let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = l.local_addr().unwrap().port();
        let wait = tokio::spawn(async move { wait_for_code(l, "S3").await });
        hit(port, "/callback?code=abc&state=EVIL").await;
        assert_eq!(wait.await.unwrap().unwrap_err(), "bad-callback");
    }

    #[test]
    fn only_known_actions() {
        assert!(route("me").is_some());
        assert!(route("backup-chunk").is_none());
        assert!(route("../x").is_none());
    }
}
