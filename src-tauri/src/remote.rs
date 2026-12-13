//! Remote workspaces over SSH: the IDE edits files on a server (a VPS) through SFTP, runs a
//! shell there in its terminal, and moves files between this computer and the server.
//!
//! A remote project root looks like `ssh://user@host:port/home/me/app`. The workspace
//! commands send roots like that here instead of to the local file code.
//!
//! Security: the server's host key is checked like `ssh` does. The first time, the user is
//! shown its fingerprint and decides; after that a different key is refused. Passwords and
//! key passphrases are used to sign in and never stored.

use crate::search::{globs, hit, query_regex, FileHits, Query, Results};
use crate::terminal::{take_utf8, TermEvent};
use crate::workspace::{
    encode_text, image_content, image_mime, large_content, text_content, valid_name, Entry, FileContent,
    HEAVY_DIRS, MAX_FILES, MAX_IMAGE, MAX_TEXT, MAX_WRITE,
};
use russh::client::{self, Handle, Msg};
use russh::keys::{HashAlg, PrivateKeyWithHashAlg};
use russh::{ChannelMsg, ChannelWriteHalf};
use russh_sftp::client::SftpSession;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex as StdMutex};
use std::time::Duration;
use tauri::ipc::Channel;
use tokio::io::AsyncWriteExt;
use tokio::sync::Mutex;

/// Remote terminal ids start here, so they never clash with local terminal ids.
pub const TERM_BASE: u32 = 1_000_000;
/// Output kept from a command run on the server (search, file list).
const MAX_EXEC_OUTPUT: usize = 16 * 1024 * 1024;
const MAX_HITS: usize = 2000;

// ── Known hosts ──

/// Server key fingerprints the user trusted, by "host:port".
fn known_path(dir: &Path) -> PathBuf {
    dir.join("known-ssh-hosts.json")
}

fn load_known(dir: &Path) -> HashMap<String, String> {
    std::fs::read_to_string(known_path(dir))
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

fn save_known(dir: &Path, known: &HashMap<String, String>) -> Result<(), String> {
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let text = serde_json::to_string_pretty(known).map_err(|e| e.to_string())?;
    std::fs::write(known_path(dir), text).map_err(|e| e.to_string())
}

struct Client {
    host: String,
    known: Option<String>,
    trust: Option<String>,
    /// The fingerprint the server showed (filled during the handshake).
    seen: Arc<StdMutex<Option<String>>>,
}

impl client::Handler for Client {
    type Error = russh::Error;

    async fn check_server_key(&mut self, key: &russh::keys::PublicKeyOrCertificate) -> Result<bool, Self::Error> {
        let data = match key {
            russh::keys::PublicKeyOrCertificate::PublicKey { key, .. } => key.key_data().clone(),
            russh::keys::PublicKeyOrCertificate::Certificate(cert) => cert.public_key().clone(),
        };
        let fp = data.fingerprint(HashAlg::Sha256).to_string();
        if let Ok(mut s) = self.seen.lock() {
            *s = Some(fp.clone());
        }
        let _ = &self.host;
        Ok(match &self.known {
            // Known server: only the same key is accepted.
            Some(known) => *known == fp,
            // New server: only if the user confirmed this exact fingerprint.
            None => self.trust.as_deref() == Some(fp.as_str()),
        })
    }
}

// ── Connections ──

struct Conn {
    handle: Handle<Client>,
    sftp: SftpSession,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConnectArgs {
    pub host: String,
    pub port: u16,
    pub user: String,
    pub password: Option<String>,
    pub key_path: Option<String>,
    pub passphrase: Option<String>,
    /// A fingerprint the user agreed to trust (for a server seen the first time).
    pub trust: Option<String>,
}

#[derive(Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum ConnectResult {
    /// Signed in. `id` is "user@host:port"; `home` is the user's home folder on the server.
    Connected { id: String, home: String },
    /// First time with this server: ask the user to check and trust the fingerprint.
    Unknown { fingerprint: String },
    /// The server's key changed since last time. Never connect; warn the user.
    Changed { fingerprint: String, expected: String },
}

struct RemoteTerm {
    writer: ChannelWriteHalf<Msg>,
}

#[derive(Default)]
pub struct Remotes {
    conns: Mutex<HashMap<String, Arc<Conn>>>,
    terms: Arc<Mutex<HashMap<u32, RemoteTerm>>>,
    next_term: AtomicU32,
}

pub fn is_remote(root: &str) -> bool {
    root.starts_with("ssh://")
}

/// "ssh://user@host:port/abs/path" → ("user@host:port", "/abs/path").
pub fn parse_root(root: &str) -> Result<(String, String), String> {
    let rest = root.strip_prefix("ssh://").ok_or("not a remote root")?;
    let slash = rest.find('/').ok_or("no folder in the remote root")?;
    let (id, path) = rest.split_at(slash);
    if !id.contains('@') || !id.contains(':') {
        return Err("bad remote root".into());
    }
    let path = if path.len() > 1 { path.trim_end_matches('/') } else { path };
    Ok((id.to_string(), path.to_string()))
}

/// A path inside the remote project. `rel` must stay inside (no "..", not absolute).
pub fn join(base: &str, rel: &str) -> Result<String, String> {
    let rel = rel.trim_matches('/');
    if rel.is_empty() {
        return Ok(base.to_string());
    }
    if rel.split('/').any(|p| p.is_empty() || p == "." || p == "..") || rel.contains('\\') || rel.contains('\0') {
        return Err("path outside the project".into());
    }
    Ok(if base == "/" { format!("/{rel}") } else { format!("{base}/{rel}") })
}

/// Quotes text for a POSIX shell.
pub fn sh_quote(s: &str) -> String {
    format!("'{}'", s.replace('\'', "'\\''"))
}

fn e(err: impl std::fmt::Display) -> String {
    err.to_string()
}

impl Remotes {
    pub async fn connect(&self, data_dir: &Path, args: ConnectArgs) -> Result<ConnectResult, String> {
        let host_key = format!("{}:{}", args.host, args.port);
        let mut known_all = load_known(data_dir);
        let known = known_all.get(&host_key).cloned();
        let seen = Arc::new(StdMutex::new(None));
        let handler = Client { host: host_key.clone(), known: known.clone(), trust: args.trust.clone(), seen: seen.clone() };
        let config = Arc::new(client::Config {
            keepalive_interval: Some(Duration::from_secs(30)),
            keepalive_max: 4,
            ..Default::default()
        });
        let connected = tokio::time::timeout(
            Duration::from_secs(20),
            client::connect(config, (args.host.as_str(), args.port), handler),
        )
        .await
        .map_err(|_| "timed out connecting".to_string())?;
        let mut handle = match connected {
            Ok(h) => h,
            Err(err) => {
                let fp = seen.lock().ok().and_then(|s| s.clone());
                return match (fp, known) {
                    (Some(fp), Some(expected)) if fp != expected => Ok(ConnectResult::Changed { fingerprint: fp, expected }),
                    (Some(fp), None) if args.trust.as_deref() != Some(fp.as_str()) => Ok(ConnectResult::Unknown { fingerprint: fp }),
                    _ => Err(e(err)),
                };
            }
        };
        // A newly trusted server is remembered once the handshake accepted it.
        if known.is_none() {
            if let Some(fp) = seen.lock().ok().and_then(|s| s.clone()) {
                known_all.insert(host_key.clone(), fp);
                save_known(data_dir, &known_all)?;
            }
        }

        let ok = if let Some(path) = args.key_path.as_deref().filter(|p| !p.is_empty()) {
            let key = russh::keys::load_secret_key(path, args.passphrase.as_deref().filter(|p| !p.is_empty()))
                .map_err(|err| format!("key: {err}"))?;
            let hash = handle.best_supported_rsa_hash().await.map_err(e)?.flatten();
            handle
                .authenticate_publickey(&args.user, PrivateKeyWithHashAlg::new(Arc::new(key), hash))
                .await
                .map_err(e)?
                .success()
        } else {
            handle
                .authenticate_password(&args.user, args.password.clone().unwrap_or_default())
                .await
                .map_err(e)?
                .success()
        };
        if !ok {
            return Err("auth-failed".into());
        }

        let channel = handle.channel_open_session().await.map_err(e)?;
        channel.request_subsystem(true, "sftp").await.map_err(e)?;
        let sftp = SftpSession::new(channel.into_stream()).await.map_err(e)?;
        let home = sftp.canonicalize(".").await.map_err(e)?.to_string();
        let id = format!("{}@{}", args.user, host_key);
        let conn = Arc::new(Conn { handle, sftp });
        if let Some(old) = self.conns.lock().await.insert(id.clone(), conn) {
            let _ = old.handle.disconnect(russh::Disconnect::ByApplication, "", "en").await;
        }
        Ok(ConnectResult::Connected { id, home })
    }

    pub async fn disconnect(&self, id: &str) {
        if let Some(c) = self.conns.lock().await.remove(id) {
            let _ = c.sftp.close().await;
            let _ = c.handle.disconnect(russh::Disconnect::ByApplication, "", "en").await;
        }
    }

    pub async fn disconnect_all(&self) {
        let ids: Vec<String> = self.conns.lock().await.keys().cloned().collect();
        for id in ids {
            self.disconnect(&id).await;
        }
    }

    /// The connection for a remote root, and the root's folder on the server.
    async fn conn(&self, root: &str) -> Result<(Arc<Conn>, String), String> {
        let (id, base) = parse_root(root)?;
        let conn = self.conns.lock().await.get(&id).cloned().ok_or("disconnected")?;
        if conn.handle.is_closed() {
            self.conns.lock().await.remove(&id);
            return Err("disconnected".into());
        }
        Ok((conn, base))
    }

    /// Runs a command on the server and returns its output (cut at MAX_EXEC_OUTPUT).
    async fn exec(conn: &Conn, command: &str) -> Result<(Vec<u8>, Option<u32>), String> {
        let mut ch = conn.handle.channel_open_session().await.map_err(e)?;
        ch.exec(true, command).await.map_err(e)?;
        let mut out = Vec::new();
        let mut code = None;
        while let Some(msg) = ch.wait().await {
            match msg {
                ChannelMsg::Data { data } => {
                    if out.len() < MAX_EXEC_OUTPUT {
                        out.extend_from_slice(&data);
                    }
                }
                ChannelMsg::ExitStatus { exit_status } => code = Some(exit_status),
                ChannelMsg::Close => break,
                _ => {}
            }
        }
        Ok((out, code))
    }

    pub async fn list(&self, root: &str, rel: &str) -> Result<Vec<Entry>, String> {
        let (conn, base) = self.conn(root).await?;
        let dir = join(&base, rel)?;
        let mut out = Vec::new();
        for item in conn.sftp.read_dir(dir.clone()).await.map_err(e)? {
            let name = item.file_name().to_string();
            if name == "." || name == ".." {
                continue;
            }
            let mut meta = item.metadata();
            // Follow links, so a link to a folder opens like a folder.
            if item.file_type().is_symlink() {
                if let Ok(target) = conn.sftp.metadata(format!("{dir}/{name}")).await {
                    meta = target;
                }
            }
            let is_dir = meta.is_dir();
            out.push(Entry { name, dir: is_dir, size: if is_dir { 0 } else { meta.size.unwrap_or(0) } });
        }
        out.sort_by(|a, b| b.dir.cmp(&a.dir).then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase())));
        Ok(out)
    }

    pub async fn read(&self, root: &str, rel: &str) -> Result<FileContent, String> {
        let (conn, base) = self.conn(root).await?;
        let path = join(&base, rel)?;
        let meta = conn.sftp.metadata(path.clone()).await.map_err(e)?;
        if meta.is_dir() {
            return Err("is a folder".into());
        }
        let size = meta.size.unwrap_or(0);
        let mtime = meta.mtime.unwrap_or(0) as u64 * 1000;
        let ext = rel.rsplit('.').next().filter(|x| *x != rel).unwrap_or("").to_lowercase();
        if let Some(mime) = image_mime(&ext) {
            if size > MAX_IMAGE {
                return Ok(large_content(size, mtime));
            }
            let bytes = conn.sftp.read(path).await.map_err(e)?;
            return Ok(image_content(mime, &bytes, size, mtime));
        }
        if size > MAX_TEXT {
            return Ok(large_content(size, mtime));
        }
        let bytes = conn.sftp.read(path).await.map_err(e)?;
        Ok(text_content(&bytes, size, mtime))
    }

    /// Saves text. Like local saves, it refuses ("conflict") if the file changed since
    /// `expected`, and writes a temporary file first when the server can rename over files.
    pub async fn write(&self, root: &str, rel: &str, text: &str, expected: Option<u64>, crlf: bool, bom: bool) -> Result<u64, String> {
        if text.len() > MAX_WRITE {
            return Err("too large".into());
        }
        let (conn, base) = self.conn(root).await?;
        let path = join(&base, rel)?;
        let old = conn.sftp.metadata(path.clone()).await.ok();
        if let (Some(meta), Some(expected)) = (&old, expected) {
            if meta.is_dir() {
                return Err("is a folder".into());
            }
            if meta.mtime.unwrap_or(0) as u64 * 1000 != expected {
                return Err("conflict".into());
            }
        }
        let bytes = encode_text(text, crlf, bom);
        let name = rel.rsplit('/').next().unwrap_or(rel);
        let tmp = format!("{}/.{name}.noryx-save", path.rsplit_once('/').map(|(d, _)| d).unwrap_or(&base));
        let wrote_tmp = async {
            let mut f = conn.sftp.create(tmp.clone()).await.map_err(e)?;
            f.write_all(&bytes).await.map_err(e)?;
            f.shutdown().await.map_err(e)?;
            if let Some(meta) = &old {
                let mut attrs = russh_sftp::protocol::FileAttributes::empty();
                attrs.permissions = meta.permissions;
                let _ = conn.sftp.set_metadata(tmp.clone(), attrs).await;
            }
            conn.sftp.posix_rename(tmp.clone(), path.clone()).await.map_err(e)
        }
        .await;
        if !matches!(wrote_tmp, Ok(true)) {
            // No atomic rename on this server: write the file directly.
            let _ = conn.sftp.remove_file(tmp).await;
            conn.sftp.write(path.clone(), &bytes).await.map_err(e)?;
        }
        let meta = conn.sftp.metadata(path).await.map_err(e)?;
        Ok(meta.mtime.unwrap_or(0) as u64 * 1000)
    }

    pub async fn create(&self, root: &str, rel: &str, dir: bool) -> Result<(), String> {
        let (conn, base) = self.conn(root).await?;
        let name = rel.rsplit('/').next().unwrap_or("");
        if !valid_name(name) {
            return Err(format!("invalid name: {name}"));
        }
        let path = join(&base, rel)?;
        if conn.sftp.try_exists(path.clone()).await.unwrap_or(false) {
            return Err("exists".into());
        }
        if dir {
            conn.sftp.create_dir(path).await.map_err(e)
        } else {
            let mut f = conn.sftp.create(path).await.map_err(e)?;
            f.shutdown().await.map_err(e)
        }
    }

    pub async fn rename(&self, root: &str, from: &str, to: &str) -> Result<(), String> {
        let (conn, base) = self.conn(root).await?;
        let name = to.rsplit('/').next().unwrap_or("");
        if !valid_name(name) {
            return Err(format!("invalid name: {name}"));
        }
        if from.trim_matches('/').is_empty() {
            return Err("the project folder can't be moved".into());
        }
        let src = join(&base, from)?;
        let dst = join(&base, to)?;
        if dst.starts_with(&format!("{src}/")) {
            return Err("a folder can't be moved into itself".into());
        }
        if src != dst && conn.sftp.try_exists(dst.clone()).await.unwrap_or(false) {
            return Err("exists".into());
        }
        conn.sftp.rename(src, dst).await.map_err(e)
    }

    /// Deletes for good (servers have no Recycle Bin); the IDE asks first and says so.
    pub async fn delete(&self, root: &str, rel: &str) -> Result<(), String> {
        let (conn, base) = self.conn(root).await?;
        if rel.trim_matches('/').is_empty() {
            return Err("the project folder can't be deleted".into());
        }
        let path = join(&base, rel)?;
        let meta = conn.sftp.symlink_metadata(path.clone()).await.map_err(e)?;
        if meta.is_dir() {
            let (_, code) = Self::exec(&conn, &format!("rm -rf -- {}", sh_quote(&path))).await?;
            if code != Some(0) {
                return Err("could not delete the folder".into());
            }
            Ok(())
        } else {
            conn.sftp.remove_file(path).await.map_err(e)
        }
    }

    /// Every file under the project (for quick open), skipping heavy folders.
    pub async fn files(&self, root: &str) -> Result<Vec<String>, String> {
        let (conn, base) = self.conn(root).await?;
        let prune = HEAVY_DIRS.iter().map(|d| format!("-name {}", sh_quote(d))).collect::<Vec<_>>().join(" -o ");
        let cmd = format!(
            "cd -- {} && find . \\( {prune} \\) -prune -o -type f -print 2>/dev/null | head -n {MAX_FILES}",
            sh_quote(&base)
        );
        let (out, _) = Self::exec(&conn, &cmd).await?;
        let mut list: Vec<String> = String::from_utf8_lossy(&out)
            .lines()
            .filter_map(|l| l.strip_prefix("./"))
            .map(str::to_string)
            .collect();
        list.sort();
        Ok(list)
    }

    /// Search in files with grep on the server; matches are found again here to get columns.
    pub async fn search(&self, root: &str, q: &Query) -> Result<Results, String> {
        if q.text.is_empty() {
            return Ok(Results { files: vec![], total: 0, truncated: false });
        }
        let re = query_regex(q)?;
        let (conn, base) = self.conn(root).await?;
        let mut flags = String::from("-rnIZ");
        if !q.case_sensitive {
            flags.push('i');
        }
        if q.whole_word {
            flags.push('w');
        }
        flags.push(if q.regex { 'E' } else { 'F' });
        let excludes = HEAVY_DIRS.iter().map(|d| format!("--exclude-dir={}", sh_quote(d))).collect::<Vec<_>>().join(" ");
        let cmd = format!(
            "cd -- {} && grep {flags} {excludes} -e {} . 2>/dev/null | head -n {}",
            sh_quote(&base),
            sh_quote(&q.text),
            MAX_HITS * 2
        );
        let (out, _) = Self::exec(&conn, &cmd).await?;
        let include = globs(&q.include);
        let exclude = globs(&q.exclude);
        let mut files: Vec<FileHits> = Vec::new();
        let mut total = 0;
        // Each line is "./path\0line:text".
        for record in String::from_utf8_lossy(&out).lines() {
            let Some((path, rest)) = record.split_once('\0') else { continue };
            let Some(path) = path.strip_prefix("./") else { continue };
            let Some((num, text)) = rest.split_once(':') else { continue };
            let Ok(num) = num.parse::<usize>() else { continue };
            if (!include.is_empty() && !include.iter().any(|g| g.is_match(path))) || exclude.iter().any(|g| g.is_match(path)) {
                continue;
            }
            for m in re.find_iter(text) {
                if m.start() == m.end() {
                    continue;
                }
                let h = hit(num - 1, text, m.start(), m.end());
                match files.last_mut() {
                    Some(f) if f.path == path => f.hits.push(h),
                    _ => files.push(FileHits { path: path.to_string(), hits: vec![h] }),
                }
                total += 1;
                if total >= MAX_HITS {
                    return Ok(Results { files, total, truncated: true });
                }
            }
        }
        Ok(Results { files, total, truncated: false })
    }

    /// Copies files from this computer into a folder on the server. Names that are taken
    /// get " (2)", " (3)"... instead of overwriting. Returns the new names.
    pub async fn upload(&self, root: &str, dir_rel: &str, sources: &[String]) -> Result<Vec<String>, String> {
        let (conn, base) = self.conn(root).await?;
        let dir = join(&base, dir_rel)?;
        let mut done = Vec::new();
        for src in sources {
            let src = Path::new(src);
            let name = src.file_name().ok_or("bad file")?.to_string_lossy().into_owned();
            if !valid_name(&name) {
                return Err(format!("invalid name: {name}"));
            }
            let target = free_name(&conn, &dir, &name).await;
            let mut local = tokio::fs::File::open(src).await.map_err(e)?;
            let mut remote = conn.sftp.create(format!("{dir}/{target}")).await.map_err(e)?;
            tokio::io::copy(&mut local, &mut remote).await.map_err(e)?;
            remote.shutdown().await.map_err(e)?;
            done.push(target);
        }
        Ok(done)
    }

    /// Copies a file from the server to a path on this computer the user picked.
    pub async fn download(&self, root: &str, rel: &str, dest: &str) -> Result<(), String> {
        let (conn, base) = self.conn(root).await?;
        let path = join(&base, rel)?;
        if conn.sftp.metadata(path.clone()).await.map_err(e)?.is_dir() {
            return Err("folders can't be downloaded yet".into());
        }
        let mut remote = conn.sftp.open(path).await.map_err(e)?;
        let mut local = tokio::fs::File::create(dest).await.map_err(e)?;
        tokio::io::copy(&mut remote, &mut local).await.map_err(e)?;
        local.flush().await.map_err(e)
    }

    // ── Terminal ──

    /// Opens a shell on the server in the project folder. Output goes to `out`, like a
    /// local terminal; the id it returns is used with `term_write`, `term_resize` and `term_kill`.
    pub async fn shell(&self, root: &str, cols: u16, rows: u16, out: Channel<TermEvent>) -> Result<u32, String> {
        let (conn, base) = self.conn(root).await?;
        let ch = conn.handle.channel_open_session().await.map_err(e)?;
        ch.request_pty(false, "xterm-256color", cols.max(10) as u32, rows.max(2) as u32, 0, 0, &[])
            .await
            .map_err(e)?;
        ch.request_shell(false).await.map_err(e)?;
        let (mut reader, writer) = ch.split();
        // Start in the project folder, then clear that line away.
        let start = format!("cd -- {} 2>/dev/null; clear\n", sh_quote(&base));
        writer.data(start.as_bytes()).await.map_err(e)?;
        let id = TERM_BASE + self.next_term.fetch_add(1, Ordering::SeqCst) + 1;
        self.terms.lock().await.insert(id, RemoteTerm { writer });
        let terms = self.terms.clone();
        tauri::async_runtime::spawn(async move {
            let mut pending = Vec::new();
            let mut code = None;
            while let Some(msg) = reader.wait().await {
                match msg {
                    ChannelMsg::Data { data } | ChannelMsg::ExtendedData { data, .. } => {
                        pending.extend_from_slice(&data);
                        let text = take_utf8(&mut pending);
                        if !text.is_empty() && out.send(TermEvent::Data { data: text }).is_err() {
                            break;
                        }
                    }
                    ChannelMsg::ExitStatus { exit_status } => code = Some(exit_status),
                    ChannelMsg::Close => break,
                    _ => {}
                }
            }
            terms.lock().await.remove(&id);
            let _ = out.send(TermEvent::Exit { code });
        });
        Ok(id)
    }

    pub async fn term_write(&self, id: u32, data: &str) -> Result<(), String> {
        let terms = self.terms.lock().await;
        let t = terms.get(&id).ok_or("terminal closed")?;
        t.writer.data(data.as_bytes()).await.map_err(e)
    }

    pub async fn term_resize(&self, id: u32, cols: u16, rows: u16) -> Result<(), String> {
        let terms = self.terms.lock().await;
        let t = terms.get(&id).ok_or("terminal closed")?;
        t.writer.window_change(cols.max(10) as u32, rows.max(2) as u32, 0, 0).await.map_err(e)
    }

    pub async fn term_kill(&self, id: u32) {
        if let Some(t) = self.terms.lock().await.remove(&id) {
            let _ = t.writer.eof().await;
            let _ = t.writer.close().await;
        }
    }
}

/// `name`, or `name (2).ext`, `name (3).ext`... whichever doesn't exist yet in `dir`.
async fn free_name(conn: &Conn, dir: &str, name: &str) -> String {
    if !conn.sftp.try_exists(format!("{dir}/{name}")).await.unwrap_or(false) {
        return name.to_string();
    }
    let (stem, ext) = match name.rsplit_once('.') {
        Some((s, x)) if !s.is_empty() => (s, format!(".{x}")),
        _ => (name, String::new()),
    };
    for n in 2..1000 {
        let candidate = format!("{stem} ({n}){ext}");
        if !conn.sftp.try_exists(format!("{dir}/{candidate}")).await.unwrap_or(false) {
            return candidate;
        }
    }
    format!("{stem} ({}){ext}", rand::random::<u32>())
}

#[cfg(test)]
#[path = "remote_test_server.rs"]
mod test_server;

#[cfg(test)]
mod tests {
    use super::*;

    fn args(port: u16, password: &str, trust: Option<String>) -> ConnectArgs {
        ConnectArgs {
            host: "127.0.0.1".into(),
            port,
            user: "me".into(),
            password: Some(password.into()),
            key_path: None,
            passphrase: None,
            trust,
        }
    }

    /// Connects to a real (in-memory) SSH server: trust on first use, a changed key
    /// refused, a wrong password refused, then files listed, read, saved and moved.
    #[tokio::test(flavor = "multi_thread")]
    async fn works_against_an_ssh_server() {
        let data = std::env::temp_dir().join(format!("noryx-remote-{}", rand::random::<u64>()));
        let fs: Arc<Mutex<test_server::Fs>> = Arc::default();
        {
            let mut f = fs.lock().await;
            f.dirs = vec!["/home/me".into(), "/home/me/app".into(), "/home/me/app/src".into()];
            f.files.insert("/home/me/app/readme.md".into(), b"hello\r\nworld\r\n".to_vec());
            f.files.insert("/home/me/app/src/main.rs".into(), b"fn main() {}\n".to_vec());
        }
        let port = test_server::start(7, fs.clone()).await;
        let remotes = Remotes::default();

        // First time: not connected, the fingerprint is shown to the user instead.
        let fp = match remotes.connect(&data, args(port, "secret", None)).await.unwrap() {
            ConnectResult::Unknown { fingerprint } => fingerprint,
            _ => panic!("an unknown server must not connect without trust"),
        };
        assert!(fp.starts_with("SHA256:"));

        // A wrong password fails even with the right fingerprint.
        let wrong = remotes.connect(&data, args(port, "nope", Some(fp.clone()))).await;
        assert!(matches!(wrong, Err(ref e) if e.contains("auth-failed")), "{:?}", wrong.err());

        // Trusted and signed in.
        let (id, home) = match remotes.connect(&data, args(port, "secret", Some(fp.clone()))).await.unwrap() {
            ConnectResult::Connected { id, home } => (id, home),
            _ => panic!("should connect"),
        };
        assert_eq!(home, "/home/me");
        let root = format!("ssh://{id}/home/me/app");

        // Files and folders.
        let list = remotes.list(&root, "").await.unwrap();
        assert_eq!(list.iter().map(|e| (e.name.as_str(), e.dir)).collect::<Vec<_>>(), vec![("src", true), ("readme.md", false)]);
        let file = remotes.read(&root, "readme.md").await.unwrap();
        assert_eq!(file.kind, "text");
        assert_eq!(file.text.as_deref(), Some("hello\nworld\n"));
        assert!(file.crlf);

        // Saving keeps the line endings, and refuses if the file changed meanwhile.
        let mtime = remotes.write(&root, "readme.md", "hi\nthere\n", Some(file.mtime), true, false).await.unwrap();
        assert_eq!(fs.lock().await.files["/home/me/app/readme.md"], b"hi\r\nthere\r\n");
        let stale = remotes.write(&root, "readme.md", "x", Some(file.mtime), false, false).await;
        assert_eq!(stale.err().as_deref(), Some("conflict"));
        assert!(mtime > 0);

        // New file, rename, delete; and paths can't leave the project.
        remotes.create(&root, "src/lib.rs", false).await.unwrap();
        remotes.rename(&root, "src/lib.rs", "src/util.rs").await.unwrap();
        assert!(fs.lock().await.files.contains_key("/home/me/app/src/util.rs"));
        remotes.delete(&root, "src/util.rs").await.unwrap();
        assert!(!fs.lock().await.files.contains_key("/home/me/app/src/util.rs"));
        assert!(remotes.read(&root, "../.ssh/id_rsa").await.is_err());

        // Saving left no temporary file behind.
        assert!(!fs.lock().await.files.keys().any(|k| k.ends_with(".noryx-save")));

        // Upload from this computer (a taken name gets " (2)"), then download it back.
        let local = data.join("upload");
        std::fs::create_dir_all(&local).unwrap();
        let src = local.join("readme.md");
        std::fs::write(&src, b"from the pc").unwrap();
        let names = remotes.upload(&root, "", &[src.to_string_lossy().into_owned()]).await.unwrap();
        assert_eq!(names, vec!["readme (2).md".to_string()]);
        assert_eq!(fs.lock().await.files["/home/me/app/readme (2).md"], b"from the pc");
        let back = local.join("back.md");
        remotes.download(&root, "readme (2).md", &back.to_string_lossy()).await.unwrap();
        assert_eq!(std::fs::read(&back).unwrap(), b"from the pc");
        remotes.disconnect(&id).await;
        assert_eq!(remotes.list(&root, "").await.err().as_deref(), Some("disconnected"));

        // The same address with a different key is refused, with both fingerprints.
        let port2 = test_server::start(9, fs.clone()).await;
        let mut known = load_known(&data);
        known.insert(format!("127.0.0.1:{port2}"), fp.clone());
        save_known(&data, &known).unwrap();
        match remotes.connect(&data, args(port2, "secret", None)).await.unwrap() {
            ConnectResult::Changed { fingerprint, expected } => {
                assert_eq!(expected, fp);
                assert_ne!(fingerprint, fp);
            }
            _ => panic!("a changed key must not connect"),
        }
        let _ = std::fs::remove_dir_all(&data);
    }

    #[test]
    fn parses_remote_roots() {
        assert_eq!(parse_root("ssh://me@vps.example.com:22/home/me/app").unwrap(), ("me@vps.example.com:22".into(), "/home/me/app".into()));
        assert_eq!(parse_root("ssh://root@1.2.3.4:2222/").unwrap(), ("root@1.2.3.4:2222".into(), "/".into()));
        assert_eq!(parse_root("ssh://root@1.2.3.4:22/srv/").unwrap().1, "/srv");
        assert!(parse_root("ssh://nohost/path").is_err());
        assert!(parse_root("/local/path").is_err());
    }

    #[test]
    fn keeps_paths_inside_the_project() {
        assert_eq!(join("/home/me/app", "src/a.ts").unwrap(), "/home/me/app/src/a.ts");
        assert_eq!(join("/home/me/app", "").unwrap(), "/home/me/app");
        assert_eq!(join("/", "etc").unwrap(), "/etc");
        assert!(join("/home/me/app", "../secret").is_err());
        assert!(join("/home/me/app", "a/../../b").is_err());
        assert!(join("/home/me/app", "a\\b").is_err());
    }

    #[test]
    fn quotes_for_the_shell() {
        assert_eq!(sh_quote("it's"), "'it'\\''s'");
        assert_eq!(sh_quote("$(rm -rf /)"), "'$(rm -rf /)'");
    }
}
