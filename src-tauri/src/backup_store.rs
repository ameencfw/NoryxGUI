//! Backups kept outside NoryxGUI's cloud: a file on this PC, or the user's own Google Drive.
//!
//! Files: the save/open dialogs run here and the chosen path stays here, so the page can only
//! write the file the user just picked (never an arbitrary path).
//!
//! Google Drive: sign-in with Google in the browser (loopback + PKCE), scope `drive.file`, so
//! NoryxGUI only sees the files it creates. The code swap and token refresh go through the
//! website, which holds the Google client secret; the refresh token stays in `google.json`
//! next to the settings. Uploads are resumable, in the same 4 MB parts as the cloud backup.

use base64::Engine;
use rand::RngCore;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager};
use tauri_plugin_opener::OpenerExt;
use tokio::io::{AsyncReadExt, AsyncWriteExt};

use crate::guard;

/// Same part size as the page uses (and a multiple of 256 KiB, as Drive requires).
pub const CHUNK: u64 = 4 * 1024 * 1024;
/// Same upper limit as the cloud backup.
const MAX_BACKUP: u64 = 25 * CHUNK;
const B64: base64::engine::GeneralPurpose = base64::engine::general_purpose::STANDARD;

// ── File on this PC ─────────────────────────────────────────────────────────

static PICKED: Mutex<Option<PathBuf>> = Mutex::new(None);

fn picked() -> Result<PathBuf, String> {
    PICKED.lock().unwrap().clone().ok_or_else(|| "no-file".to_string())
}

/// Asks where to save a backup file. False if cancelled.
#[tauri::command]
pub async fn backup_file_save_pick(app: AppHandle, file_name: String) -> Result<bool, String> {
    let name: String = file_name
        .chars()
        .filter(|c| !c.is_control() && !r#"<>:"/\|?*"#.contains(*c))
        .take(100)
        .collect();
    let Some(mut path) = guard::save_file(&app, guard::text("saveBackup", &[]), name, ("NoryxGUI backup", &["nrxbackup"])).await else {
        return Ok(false);
    };
    if !path.extension().is_some_and(|e| e.eq_ignore_ascii_case("nrxbackup")) {
        path.set_extension("nrxbackup");
    }
    *PICKED.lock().unwrap() = Some(path);
    Ok(true)
}

/// Writes part `i` of the backup to the picked file (part 0 starts the file).
#[tauri::command]
pub fn backup_file_write(i: u32, data: String) -> Result<(), String> {
    let bytes = B64.decode(data).map_err(|e| e.to_string())?;
    if bytes.len() as u64 > CHUNK || u64::from(i) * CHUNK >= MAX_BACKUP {
        return Err("too-large".into());
    }
    let path = picked()?;
    let mut f = if i == 0 {
        std::fs::File::create(&path)
    } else {
        std::fs::OpenOptions::new().append(true).open(&path)
    }
    .map_err(|e| e.to_string())?;
    f.write_all(&bytes).map_err(|e| e.to_string())
}

/// Asks for a backup file to restore. Returns its size, or None if cancelled.
#[tauri::command]
pub async fn backup_file_open_pick(app: AppHandle) -> Result<Option<u64>, String> {
    let Some(path) = guard::pick_file(&app, guard::text("openBackup", &[]), Some(("NoryxGUI backup", &["nrxbackup"]))).await else {
        return Ok(None);
    };
    let size = std::fs::metadata(&path).map_err(|e| e.to_string())?.len();
    if size == 0 || size > MAX_BACKUP {
        return Err("too-large".into());
    }
    *PICKED.lock().unwrap() = Some(path);
    Ok(Some(size))
}

/// Reads part `i` of the picked file, as base64.
#[tauri::command]
pub fn backup_file_read(i: u32) -> Result<String, String> {
    let mut f = std::fs::File::open(picked()?).map_err(|e| e.to_string())?;
    f.seek(SeekFrom::Start(u64::from(i) * CHUNK)).map_err(|e| e.to_string())?;
    let mut buf = Vec::with_capacity(CHUNK as usize);
    f.take(CHUNK).read_to_end(&mut buf).map_err(|e| e.to_string())?;
    Ok(B64.encode(buf))
}

// ── Google Drive ────────────────────────────────────────────────────────────

const SCOPE: &str = "https://www.googleapis.com/auth/drive.file email";
const DRIVE: &str = "https://www.googleapis.com/drive/v3";
const UPLOAD: &str = "https://www.googleapis.com/upload/drive/v3";
const FILE_NAME: &str = "NoryxGUI backup.nrxbackup";
/// Finds NoryxGUI's backup among the files it created.
const QUERY: &str = "appProperties has { key='noryxgui' and value='backup' } and trashed=false";

#[derive(Serialize, Deserialize, Default)]
struct GoogleStored {
    refresh_token: String,
    email: String,
}

static ACCESS: Mutex<Option<(String, Instant)>> = Mutex::new(None);
static SESSION: Mutex<Option<(String, u64)>> = Mutex::new(None);

fn google_file(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.join("google.json"))
}

fn load_google(app: &AppHandle) -> Option<GoogleStored> {
    let s: GoogleStored = serde_json::from_str(&std::fs::read_to_string(google_file(app).ok()?).ok()?).ok()?;
    (!s.refresh_token.is_empty()).then_some(s)
}

fn forget_google(app: &AppHandle) {
    *ACCESS.lock().unwrap() = None;
    if let Ok(p) = google_file(app) {
        let _ = std::fs::remove_file(p);
    }
}

fn http() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .user_agent(concat!("NoryxGUI/", env!("CARGO_PKG_VERSION")))
        .timeout(Duration::from_secs(120))
        .build()
        .map_err(|e| e.to_string())
}

fn b64url(bytes: &[u8]) -> String {
    base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(bytes)
}

fn random(n: usize) -> String {
    let mut b = vec![0u8; n];
    rand::thread_rng().fill_bytes(&mut b);
    b64url(&b)
}

/// Decodes %XX in a query value (Google codes contain "/").
fn percent_decode(s: &str) -> Option<String> {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        match b[i] {
            b'%' => {
                let hex = std::str::from_utf8(b.get(i + 1..i + 3)?).ok()?;
                out.push(u8::from_str_radix(hex, 16).ok()?);
                i += 3;
            }
            b'+' => {
                out.push(b' ');
                i += 1;
            }
            c => {
                out.push(c);
                i += 1;
            }
        }
    }
    String::from_utf8(out).ok()
}

fn query_param(query: &str, key: &str) -> Option<String> {
    query.split('&').find_map(|kv| percent_decode(kv.strip_prefix(key)?.strip_prefix('=')?))
}

const DRIVE_DONE: &str = "<!doctype html><html><head><meta charset=utf-8><title>NoryxGUI</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0b0b10;color:#e8e8ef;font:15px system-ui,sans-serif}main{padding:32px;border:1px solid #26262f;border-radius:16px;background:#13131a;text-align:center}p{color:#a0a0ad}</style></head><body><main><h2>Google Drive connected</h2><p>NoryxGUI is back in front. You can close this tab.</p></main></body></html>";
const DRIVE_FAIL: &str = "<!doctype html><html><head><meta charset=utf-8><title>NoryxGUI</title></head><body style=\"font:15px system-ui;background:#0b0b10;color:#e8e8ef;display:grid;place-items:center;min-height:100vh\"><p>Google Drive wasn't connected. Try again from NoryxGUI.</p></body></html>";

/// Waits for Google to send the browser back with `?code=&state=` (or `?error=`).
async fn wait_for_google(listener: tokio::net::TcpListener, state: &str) -> Result<String, String> {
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
        let code = query_param(query, "code").unwrap_or_default();
        let ok = query_param(query, "state").as_deref() == Some(state)
            && !code.is_empty()
            && code.len() <= 512
            && code.bytes().all(|b| b.is_ascii_alphanumeric() || b"/-_.~".contains(&b));
        let page = if ok { DRIVE_DONE } else { DRIVE_FAIL };
        let resp = format!(
            "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n{page}",
            page.len()
        );
        let _ = sock.write_all(resp.as_bytes()).await;
        let _ = sock.shutdown().await;
        return if ok {
            Ok(code)
        } else if query_param(query, "error").as_deref() == Some("access_denied") {
            Err("drive-denied".into())
        } else {
            Err("bad-callback".into())
        };
    }
}

async fn site_json(res: reqwest::Response) -> Result<Value, String> {
    let ok = res.status().is_success();
    let v: Value = res.json().await.unwrap_or(Value::Null);
    if ok {
        Ok(v)
    } else {
        Err(v.get("error").and_then(Value::as_str).unwrap_or("drive-failed").to_string())
    }
}

/// Signs in to Google Drive in the browser. Returns `{ email }`.
#[tauri::command]
pub async fn drive_connect(app: AppHandle) -> Result<Value, String> {
    let out = connect_flow(&app).await;
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
    out
}

async fn connect_flow(app: &AppHandle) -> Result<Value, String> {
    let api = crate::cloud::api_url();
    let client_id = site_json(http()?.get(format!("{api}/google-config")).send().await.map_err(|e| e.to_string())?)
        .await?
        .get("clientId")
        .and_then(Value::as_str)
        .ok_or("drive-not-configured")?
        .to_string();

    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.map_err(|e| e.to_string())?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    let redirect = format!("http://127.0.0.1:{port}/callback");
    let state = random(24);
    let verifier = random(48);
    let challenge = b64url(&Sha256::digest(verifier.as_bytes()));
    let mut url = reqwest::Url::parse("https://accounts.google.com/o/oauth2/v2/auth").map_err(|e| e.to_string())?;
    url.query_pairs_mut()
        .append_pair("client_id", &client_id)
        .append_pair("redirect_uri", &redirect)
        .append_pair("response_type", "code")
        .append_pair("scope", SCOPE)
        .append_pair("state", &state)
        .append_pair("code_challenge", &challenge)
        .append_pair("code_challenge_method", "S256")
        .append_pair("access_type", "offline")
        .append_pair("prompt", "consent");
    app.opener().open_url(url.as_str(), None::<&str>).map_err(|e| e.to_string())?;
    let code = tokio::time::timeout(Duration::from_secs(300), wait_for_google(listener, &state))
        .await
        .map_err(|_| "timeout".to_string())??;

    let v = site_json(
        http()?
            .post(format!("{api}/google-token"))
            .json(&serde_json::json!({ "code": code, "verifier": verifier, "redirectUri": redirect }))
            .send()
            .await
            .map_err(|e| e.to_string())?,
    )
    .await?;
    let access = v.get("accessToken").and_then(Value::as_str).ok_or("drive-failed")?.to_string();
    let refresh = v.get("refreshToken").and_then(Value::as_str).ok_or("drive-failed")?.to_string();
    if !v.get("scope").and_then(Value::as_str).unwrap_or("").contains("drive.file") {
        return Err("drive-denied".into());
    }
    let expires = v.get("expiresIn").and_then(Value::as_u64).unwrap_or(3600);
    *ACCESS.lock().unwrap() = Some((access.clone(), Instant::now() + Duration::from_secs(expires.saturating_sub(60))));

    let email = http()?
        .get("https://www.googleapis.com/oauth2/v3/userinfo")
        .bearer_auth(&access)
        .send()
        .await
        .ok();
    let email = match email {
        Some(r) => r.json::<Value>().await.ok().and_then(|v| v.get("email")?.as_str().map(str::to_string)).unwrap_or_default(),
        None => String::new(),
    };
    let stored = GoogleStored { refresh_token: refresh, email: email.clone() };
    std::fs::write(google_file(app)?, serde_json::to_string(&stored).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    Ok(serde_json::json!({ "email": email }))
}

/// The connected Google account's email, or None.
#[tauri::command]
pub fn drive_status(app: AppHandle) -> Option<String> {
    load_google(&app).map(|s| s.email)
}

/// Disconnects Google Drive here and revokes NoryxGUI's access. The backup file stays in Drive.
#[tauri::command]
pub async fn drive_disconnect(app: AppHandle) -> Result<(), String> {
    if let Some(s) = load_google(&app) {
        let _ = http()?
            .post("https://oauth2.googleapis.com/revoke")
            .form(&[("token", s.refresh_token.as_str())])
            .send()
            .await;
    }
    forget_google(&app);
    Ok(())
}

async fn access_token(app: &AppHandle) -> Result<String, String> {
    if let Some((t, until)) = ACCESS.lock().unwrap().clone() {
        if Instant::now() < until {
            return Ok(t);
        }
    }
    let stored = load_google(app).ok_or("drive-signed-out")?;
    let res = http()?
        .post(format!("{}/google-token", crate::cloud::api_url()))
        .json(&serde_json::json!({ "refreshToken": stored.refresh_token }))
        .send()
        .await
        .map_err(|e| e.to_string())?;
    let v = match site_json(res).await {
        Ok(v) => v,
        Err(e) => {
            if e == "drive-signed-out" {
                forget_google(app);
            }
            return Err(e);
        }
    };
    let t = v.get("accessToken").and_then(Value::as_str).ok_or("drive-failed")?.to_string();
    let expires = v.get("expiresIn").and_then(Value::as_u64).unwrap_or(3600);
    *ACCESS.lock().unwrap() = Some((t.clone(), Instant::now() + Duration::from_secs(expires.saturating_sub(60))));
    Ok(t)
}

async fn drive_error(res: reqwest::Response) -> String {
    let status = res.status().as_u16();
    let v: Value = res.json().await.unwrap_or(Value::Null);
    let reason = v.pointer("/error/errors/0/reason").and_then(Value::as_str).unwrap_or("");
    match (status, reason) {
        (401, _) => "drive-signed-out".into(),
        (403, "storageQuotaExceeded") => "drive-full".into(),
        (404, _) => "drive-missing".into(),
        _ => format!("drive-{status}"),
    }
}

/// Every backup file NoryxGUI made in Drive, newest first:
/// `[{ id, name, size, modifiedTime, appProperties }]`. Automatic ones have `auto: "true"`.
#[tauri::command]
pub async fn drive_list(app: AppHandle) -> Result<Vec<Value>, String> {
    let token = access_token(&app).await?;
    let res = http()?
        .get(format!("{DRIVE}/files"))
        .bearer_auth(token)
        .query(&[
            ("q", QUERY),
            ("spaces", "drive"),
            ("orderBy", "modifiedTime desc"),
            ("pageSize", "100"),
            ("fields", "files(id,name,size,modifiedTime,appProperties)"),
        ])
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if !res.status().is_success() {
        return Err(drive_error(res).await);
    }
    let v: Value = res.json().await.map_err(|e| e.to_string())?;
    Ok(v.get("files").and_then(Value::as_array).cloned().unwrap_or_default())
}

fn is_auto(file: &Value) -> bool {
    file.pointer("/appProperties/auto").and_then(Value::as_str) == Some("true")
}

/// The backup you save by hand (automatic ones are separate files), or null.
#[tauri::command]
pub async fn drive_info(app: AppHandle) -> Result<Value, String> {
    let files = drive_list(app).await?;
    Ok(files.into_iter().find(|f| !is_auto(f)).unwrap_or(Value::Null))
}

/// Deletes automatic backups beyond the newest `keep`. Returns how many were deleted.
#[tauri::command]
pub async fn drive_prune(app: AppHandle, keep: u32) -> Result<u32, String> {
    let keep = keep.clamp(1, 30) as usize;
    let old: Vec<String> = drive_list(app.clone())
        .await?
        .iter()
        .filter(|f| is_auto(f))
        .skip(keep)
        .filter_map(|f| f.get("id").and_then(Value::as_str).map(str::to_string))
        .collect();
    let mut n = 0;
    for id in old {
        drive_delete(app.clone(), id).await?;
        n += 1;
    }
    Ok(n)
}

/// Starts a resumable upload (replacing NoryxGUI's existing backup file, if any).
/// `meta` becomes the file's app properties (short strings only).
#[tauri::command]
pub async fn drive_begin(app: AppHandle, size: u64, meta: serde_json::Map<String, Value>, auto: Option<bool>) -> Result<(), String> {
    let auto = auto.unwrap_or(false);
    if size == 0 || size > MAX_BACKUP {
        return Err("too-large".into());
    }
    let mut props = serde_json::Map::new();
    props.insert("noryxgui".into(), Value::from("backup"));
    for (k, v) in meta.into_iter().take(12) {
        let v = match v {
            Value::String(s) => s,
            Value::Bool(b) => b.to_string(),
            Value::Number(n) => n.to_string(),
            _ => continue,
        };
        // Drive allows 124 bytes per key and value together.
        if k.len() <= 24 && k.bytes().all(|b| b.is_ascii_alphanumeric()) && k.len() + v.len() <= 120 {
            props.insert(k, Value::from(v));
        }
    }
    if auto {
        props.insert("auto".into(), Value::from("true"));
    } else {
        props.remove("auto");
    }
    // An automatic backup is always a new file; the manual one replaces itself.
    let existing = if auto { Value::Null } else { drive_info(app.clone()).await? };
    let name = if auto {
        format!("NoryxGUI auto backup {}.nrxbackup", chrono_day())
    } else {
        FILE_NAME.to_string()
    };
    let token = access_token(&app).await?;
    let req = match existing.get("id").and_then(Value::as_str) {
        Some(id) => http()?
            .patch(format!("{UPLOAD}/files/{id}?uploadType=resumable"))
            .json(&serde_json::json!({ "appProperties": props })),
        None => http()?.post(format!("{UPLOAD}/files?uploadType=resumable")).json(&serde_json::json!({
            "name": name,
            "mimeType": "application/octet-stream",
            "description": "NoryxGUI backup (settings, skills and conversations). Restore it from NoryxGUI, Settings, Account.",
            "appProperties": props,
        })),
    };
    let res = req
        .bearer_auth(token)
        .header("X-Upload-Content-Type", "application/octet-stream")
        .header("X-Upload-Content-Length", size.to_string())
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if !res.status().is_success() {
        return Err(drive_error(res).await);
    }
    let session = res
        .headers()
        .get("location")
        .and_then(|v| v.to_str().ok())
        .filter(|u| u.starts_with("https://www.googleapis.com/"))
        .ok_or("drive-failed")?
        .to_string();
    *SESSION.lock().unwrap() = Some((session, size));
    Ok(())
}

/// Uploads part `i` of the backup started with `drive_begin`.
#[tauri::command]
pub async fn drive_put_chunk(app: AppHandle, i: u32, data: String) -> Result<(), String> {
    let bytes = B64.decode(data).map_err(|e| e.to_string())?;
    let (session, total) = SESSION.lock().unwrap().clone().ok_or("no-upload")?;
    let start = u64::from(i) * CHUNK;
    let len = bytes.len() as u64;
    if len == 0 || len > CHUNK || start + len > total || (len < CHUNK && start + len != total) {
        return Err("bad-chunk".into());
    }
    let token = access_token(&app).await?;
    let res = http()?
        .put(session)
        .bearer_auth(token)
        .header("Content-Range", format!("bytes {start}-{}/{total}", start + len - 1))
        .body(bytes)
        .send()
        .await
        .map_err(|e| e.to_string())?;
    let status = res.status().as_u16();
    if status == 308 || res.status().is_success() {
        if start + len == total {
            *SESSION.lock().unwrap() = None;
        }
        Ok(())
    } else {
        Err(drive_error(res).await)
    }
}

/// Today's date as YYYY-MM-DD (UTC), for automatic backup file names.
fn chrono_day() -> String {
    let days = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() / 86_400)
        .unwrap_or(0) as i64;
    // Civil date from days since 1970 (Howard Hinnant's algorithm).
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + i64::from(m <= 2);
    format!("{y:04}-{m:02}-{d:02}")
}

fn check_id(id: &str) -> Result<(), String> {
    if id.is_empty() || id.len() > 100 || !id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_') {
        return Err("bad id".into());
    }
    Ok(())
}

/// Downloads part `i` of NoryxGUI's backup file in Drive, as base64.
#[tauri::command]
pub async fn drive_get_chunk(app: AppHandle, id: String, i: u32) -> Result<String, String> {
    check_id(&id)?;
    let token = access_token(&app).await?;
    let start = u64::from(i) * CHUNK;
    let res = http()?
        .get(format!("{DRIVE}/files/{id}?alt=media"))
        .bearer_auth(token)
        .header("Range", format!("bytes={start}-{}", start + CHUNK - 1))
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if !res.status().is_success() {
        return Err(drive_error(res).await);
    }
    let bytes = res.bytes().await.map_err(|e| e.to_string())?;
    if bytes.len() as u64 > CHUNK {
        return Err("bad-chunk".into());
    }
    Ok(B64.encode(bytes))
}

/// Deletes NoryxGUI's backup file from Drive.
#[tauri::command]
pub async fn drive_delete(app: AppHandle, id: String) -> Result<(), String> {
    check_id(&id)?;
    let token = access_token(&app).await?;
    let res = http()?
        .delete(format!("{DRIVE}/files/{id}"))
        .bearer_auth(token)
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if res.status().is_success() || res.status().as_u16() == 404 {
        Ok(())
    } else {
        Err(drive_error(res).await)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decodes_google_codes() {
        assert_eq!(query_param("state=S&code=4%2F0AbC-d_e", "code").as_deref(), Some("4/0AbC-d_e"));
        assert_eq!(query_param("code=a%2", "code"), None);
        assert_eq!(query_param("error=access_denied", "error").as_deref(), Some("access_denied"));
    }

    #[test]
    fn day_names() {
        let d = chrono_day();
        assert_eq!(d.len(), 10);
        assert!(d.starts_with("20"));
    }

    #[test]
    fn chunk_is_drive_sized() {
        assert_eq!(CHUNK % (256 * 1024), 0);
    }
}
