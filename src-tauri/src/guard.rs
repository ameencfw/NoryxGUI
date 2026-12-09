//! Security checks that don't rely on the web view.
//!
//! The web view shows text we don't control (AI replies, tool output, descriptions of
//! skills and plugins). It is sanitized and locked down by the CSP, but if that ever
//! failed, these checks keep a compromised page from doing real damage:
//!
//! - Anything that can run code (plugins, skills) or touch files is confirmed in a
//!   **native** dialog whose text and facts come from here, not from the page.
//! - Files to read or write are chosen in native dialogs opened from Rust, so the page
//!   never gets to name an arbitrary path.
//! - OpenCode is only started from a standard install location or a file the user
//!   picked or approved in a native dialog.

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};

use tauri::{AppHandle, Runtime};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};

// ── Translations for native dialogs ────────────────────────────────────────
// Bundled at build time, so a page can't change what the dialogs say.

/// `{ "<lang>": { "<key>": "<text>" } }`, extracted from the translations by build.rs.
const NATIVE_JSON: &str = include_str!(concat!(env!("OUT_DIR"), "/native-dialogs.json"));

fn native_texts() -> &'static HashMap<String, HashMap<String, String>> {
    static TEXTS: OnceLock<HashMap<String, HashMap<String, String>>> = OnceLock::new();
    TEXTS.get_or_init(|| serde_json::from_str(NATIVE_JSON).unwrap_or_default())
}

static LANGUAGE: Mutex<String> = Mutex::new(String::new());

/// Remembers the app language for native dialogs. Unknown codes fall back to English.
pub fn set_language(lang: &str) {
    if native_texts().contains_key(lang) {
        *LANGUAGE.lock().unwrap() = lang.to_string();
    }
}

/// A native dialog string with `{name}` placeholders filled in.
pub fn text(key: &str, vars: &[(&str, &str)]) -> String {
    let lang = LANGUAGE.lock().unwrap().clone();
    let texts = native_texts();
    let raw = texts
        .get(lang.as_str())
        .and_then(|m| m.get(key))
        .or_else(|| texts.get("en").and_then(|m| m.get(key)))
        .cloned()
        .unwrap_or_else(|| key.to_string());
    vars.iter()
        .fold(raw, |s, (k, v)| s.replace(&format!("{{{k}}}"), v))
}

// ── Native dialogs ─────────────────────────────────────────────────────────

/// Asks the user to confirm in a native dialog. Resolves to false if they cancel.
pub async fn confirm<R: Runtime>(
    app: &AppHandle<R>,
    title: String,
    body: String,
    ok: String,
) -> bool {
    let (tx, rx) = tokio::sync::oneshot::channel();
    app.dialog()
        .message(body)
        .title(title)
        .kind(MessageDialogKind::Warning)
        .buttons(MessageDialogButtons::OkCancelCustom(
            ok,
            text("cancel", &[]),
        ))
        .show(move |ok| {
            let _ = tx.send(ok);
        });
    rx.await.unwrap_or(false)
}

/// Lets the user pick one file in a native dialog.
pub async fn pick_file<R: Runtime>(
    app: &AppHandle<R>,
    title: String,
    filter: Option<(&str, &[&str])>,
) -> Option<PathBuf> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    let mut builder = app.dialog().file().set_title(title);
    if let Some((name, exts)) = filter {
        builder = builder.add_filter(name, exts);
    }
    builder.pick_file(move |p| {
        let _ = tx.send(p.and_then(|p| p.into_path().ok()));
    });
    rx.await.ok().flatten()
}

/// Lets the user choose where to save a file in a native dialog.
pub async fn save_file<R: Runtime>(
    app: &AppHandle<R>,
    title: String,
    file_name: String,
    filter: (&str, &[&str]),
) -> Option<PathBuf> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    app.dialog()
        .file()
        .set_title(title)
        .set_file_name(file_name)
        .add_filter(filter.0, filter.1)
        .save_file(move |p| {
            let _ = tx.send(p.and_then(|p| p.into_path().ok()));
        });
    rx.await.ok().flatten()
}

// ── Approved OpenCode executables ──────────────────────────────────────────

/// Comparable form of a path: canonical, without the `\\?\` prefix, lower case on Windows.
pub fn path_key(p: &Path) -> String {
    let canonical = p.canonicalize().unwrap_or_else(|_| p.to_path_buf());
    let s = canonical.to_string_lossy();
    let s = s.strip_prefix(r"\\?\").unwrap_or(&s).to_string();
    if cfg!(windows) {
        s.to_lowercase()
    } else {
        s
    }
}

/// Executables the user explicitly chose, saved where only the Rust side writes.
pub struct Trust {
    file: PathBuf,
    set: Mutex<HashSet<String>>,
}

impl Trust {
    pub fn load(file: PathBuf) -> Self {
        let set = std::fs::read_to_string(&file)
            .ok()
            .and_then(|t| serde_json::from_str::<Vec<String>>(&t).ok())
            .unwrap_or_default()
            .into_iter()
            .collect();
        Self {
            file,
            set: Mutex::new(set),
        }
    }

    pub fn contains(&self, p: &Path) -> bool {
        self.set.lock().unwrap().contains(&path_key(p))
    }

    /// Forgets every approved program (Settings → Privacy → Remove NoryxGUI data).
    pub fn clear(&self) {
        self.set.lock().unwrap().clear();
        let _ = std::fs::remove_file(&self.file);
    }

    pub fn add(&self, p: &Path) {
        let mut set = self.set.lock().unwrap();
        if set.insert(path_key(p)) {
            if let Some(dir) = self.file.parent() {
                let _ = std::fs::create_dir_all(dir);
            }
            let list: Vec<&String> = set.iter().collect();
            if let Ok(json) = serde_json::to_string_pretty(&list) {
                let _ = std::fs::write(&self.file, json);
            }
        }
    }
}

/// True if `exe` may be run as OpenCode: a standard install location or a file the user approved.
pub fn executable_allowed(trust: &Trust, exe: &Path, managed_dir: &Path) -> bool {
    if !exe.is_file() || !crate::detect::has_valid_name(exe) {
        return false;
    }
    let key = path_key(exe);
    crate::detect::standard_locations(managed_dir)
        .iter()
        .any(|p| p.is_file() && path_key(p) == key)
        || trust.contains(exe)
}

// ── Secrets in logs ────────────────────────────────────────────────────────

/// Token prefixes used by common providers. Words starting with these are masked.
const SECRET_PREFIXES: &[&str] = &[
    "sk-",
    "sk_",
    "pk_live_",
    "rk_live_",
    "ghp_",
    "gho_",
    "ghu_",
    "ghs_",
    "github_pat_",
    "glpat-",
    "xoxb-",
    "xoxp-",
    "xoxa-",
    "AKIA",
    "ASIA",
    "AIza",
    "hf_",
    "gsk_",
    "pplx-",
    "r8_",
    "npm_",
];

/// Masks API keys and similar secrets in a line of text.
pub fn redact_secrets(line: &str) -> String {
    let mut out = String::with_capacity(line.len());
    let mut word = String::new();
    let flush = |word: &mut String, out: &mut String| {
        let looks_secret = word.len() >= 20
            && SECRET_PREFIXES.iter().any(|p| word.starts_with(p))
            && word
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'));
        if looks_secret {
            out.push_str(&word[..word.len().min(6)]);
            out.push_str("••••••");
        } else {
            out.push_str(word);
        }
        word.clear();
    };
    for c in line.chars() {
        if c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.') {
            word.push(c);
        } else {
            flush(&mut word, &mut out);
            out.push(c);
        }
    }
    flush(&mut word, &mut out);
    // "Bearer <token>" headers.
    if let Some(i) = out.find("Bearer ") {
        let rest = &out[i + 7..];
        let end = rest
            .find(|c: char| c.is_whitespace() || c == '"')
            .unwrap_or(rest.len());
        if end >= 12 {
            out = format!("{}Bearer ••••••{}", &out[..i], &rest[end..]);
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_language_has_the_dialog_texts() {
        let texts = native_texts();
        let en = &texts["en"];
        assert!(en.contains_key("pluginAddBody"));
        for (code, map) in texts {
            for key in en.keys() {
                assert!(map.contains_key(key), "{code} is missing native.{key}");
            }
        }
    }

    #[test]
    fn fills_placeholders_and_falls_back() {
        set_language("xx");
        assert!(text("pluginAddTitle", &[]).len() > 3);
        assert!(text("pluginAddBody", &[("package", "evil-pkg")]).contains("evil-pkg"));
        assert_eq!(text("no-such-key", &[]), "no-such-key");
    }

    #[test]
    fn masks_secrets() {
        // Split so secret scanners don't see a whole token in the source.
        let line = concat!(
            "key=sk-ant-",
            "api03-abcdefghijklmnopqrstuvwxyz and gh",
            "p_ABCDEFGHIJKLMNOPQRSTUVWXYZ0123 done"
        );
        let out = redact_secrets(line);
        assert!(!out.contains("abcdefghijklmnop"));
        assert!(!out.contains("ABCDEFGHIJKLMNOP"));
        assert!(out.contains("sk-ant••••••"));
        assert!(out.ends_with("done"));
        assert_eq!(redact_secrets("sk-short"), "sk-short");
        assert_eq!(
            redact_secrets("Authorization: Bearer abcdefghijklmnop123"),
            "Authorization: Bearer ••••••"
        );
        assert_eq!(redact_secrets("plain log line"), "plain log line");
    }

    #[test]
    fn trusts_only_approved_files() {
        let dir = std::env::temp_dir().join(format!("noryx-trust-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let exe = dir.join(crate::detect::EXE_NAME);
        std::fs::write(&exe, b"x").unwrap();
        let trust = Trust::load(dir.join("trusted.json"));
        let managed = dir.join("managed");
        assert!(!executable_allowed(&trust, &exe, &managed));
        trust.add(&exe);
        assert!(executable_allowed(&trust, &exe, &managed));
        // Survives a restart.
        assert!(Trust::load(dir.join("trusted.json")).contains(&exe));
        // Wrong file name is never allowed.
        let other = dir.join("evil.exe");
        std::fs::write(&other, b"x").unwrap();
        trust.add(&other);
        assert!(!executable_allowed(&trust, &other, &managed));
        let _ = std::fs::remove_dir_all(&dir);
    }
}
