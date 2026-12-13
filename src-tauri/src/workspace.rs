// File access for the built-in code editor.
//
// Every command takes the project folder (`root`) and a path relative to it, written with
// "/". Paths are resolved and checked so nothing outside the project can be read, written,
// moved or deleted, including through ".." or links that point elsewhere. Saves go through
// a temporary file so a crash never leaves a half-written file, and a save is refused if the
// file changed on disk since it was opened (for example because the AI edited it).

use base64::Engine;
use notify::{RecursiveMode, Watcher};
use serde::Serialize;
use std::path::{Component, Path, PathBuf};
use std::sync::{mpsc, Mutex};
use std::time::{Duration, UNIX_EPOCH};
use tauri::{AppHandle, Emitter};

/// Largest text file the editor opens.
pub(crate) const MAX_TEXT: u64 = 10 * 1024 * 1024;
/// Largest image shown in the preview.
pub(crate) const MAX_IMAGE: u64 = 20 * 1024 * 1024;
/// Largest file the editor saves.
pub(crate) const MAX_WRITE: usize = 50 * 1024 * 1024;
/// Quick open stops listing after this many files.
pub(crate) const MAX_FILES: usize = 20_000;

/// Folders that are skipped by quick open and the watcher (still shown in the tree).
pub(crate) const HEAVY_DIRS: &[&str] = &[
    ".git",
    "node_modules",
    "target",
    "dist",
    "build",
    ".next",
    ".nuxt",
    ".svelte-kit",
    "__pycache__",
    ".venv",
    "venv",
    ".gradle",
    ".idea",
    "out",
];

const IMAGE_EXTS: &[(&str, &str)] = &[
    ("png", "image/png"),
    ("jpg", "image/jpeg"),
    ("jpeg", "image/jpeg"),
    ("gif", "image/gif"),
    ("webp", "image/webp"),
    ("bmp", "image/bmp"),
    ("ico", "image/x-icon"),
    ("avif", "image/avif"),
    ("svg", "image/svg+xml"),
];

#[derive(Serialize, Debug, PartialEq)]
pub struct Entry {
    pub name: String,
    pub dir: bool,
    pub size: u64,
}

#[derive(Serialize, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct FileContent {
    /// "text", "image", "binary" or "large".
    pub kind: &'static str,
    pub text: Option<String>,
    pub data_url: Option<String>,
    pub size: u64,
    pub mtime: u64,
    /// The file used Windows line endings; they are restored on save.
    pub crlf: bool,
    /// The file started with a UTF-8 byte order mark; it is restored on save.
    pub bom: bool,
    /// Not valid UTF-8: shown read-only so saving can't damage it.
    pub lossy: bool,
}

fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}

fn mtime_ms(meta: &std::fs::Metadata) -> u64 {
    meta.modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/// Canonical project folder. Drive roots and the Windows folder are refused.
pub fn resolve_root(root: &str) -> Result<PathBuf, String> {
    if root.trim().is_empty() {
        return Err("no project folder".into());
    }
    let path = std::fs::canonicalize(root).map_err(|_| "project folder not found".to_string())?;
    if !path.is_dir() {
        return Err("project folder not found".into());
    }
    if path.parent().is_none() {
        return Err("a whole drive can't be opened as a project".into());
    }
    #[cfg(windows)]
    if let Ok(win) = std::env::var("SystemRoot") {
        if let Ok(win) = std::fs::canonicalize(win) {
            if path.starts_with(&win) {
                return Err("the Windows folder can't be opened as a project".into());
            }
        }
    }
    Ok(path)
}

/// A file or folder name the user typed: no separators, reserved characters or names.
pub(crate) fn valid_name(name: &str) -> bool {
    if name.is_empty() || name.len() > 255 || name == "." || name == ".." {
        return false;
    }
    if name
        .chars()
        .any(|c| c.is_control() || r#"<>:"/\|?*"#.contains(c))
    {
        return false;
    }
    if name.ends_with('.') || name.ends_with(' ') {
        return false;
    }
    let stem = name.split('.').next().unwrap_or("").to_ascii_uppercase();
    let reserved = ["CON", "PRN", "AUX", "NUL"];
    let numbered = ["COM", "LPT"];
    // is_ascii first: slicing a 4-byte stem with a non-ASCII letter would panic.
    !(reserved.contains(&stem.as_str())
        || (stem.len() == 4
            && stem.is_ascii()
            && numbered.contains(&&stem[..3])
            && stem.as_bytes()[3].is_ascii_digit()))
}

/// Joins a relative "/" path onto the root, refusing anything that could leave it.
pub fn resolve(root: &Path, rel: &str) -> Result<PathBuf, String> {
    let mut path = root.to_path_buf();
    for part in rel.split('/').filter(|p| !p.is_empty()) {
        if !valid_name(part) {
            return Err(format!("invalid name: {part}"));
        }
        let mut comps = Path::new(part).components();
        match (comps.next(), comps.next()) {
            (Some(Component::Normal(_)), None) => path.push(part),
            _ => return Err(format!("invalid name: {part}")),
        }
    }
    // Links can point outside the project: check where the path really is.
    let check = if path.exists() {
        std::fs::canonicalize(&path).map_err(err)?
    } else {
        let parent = path.parent().ok_or("invalid path")?;
        let parent = std::fs::canonicalize(parent).map_err(|_| "folder not found".to_string())?;
        parent.join(path.file_name().ok_or("invalid path")?)
    };
    if !check.starts_with(root) {
        return Err("outside the project folder".into());
    }
    Ok(path)
}

/// Path relative to the root with "/" separators.
pub(crate) fn relative(root: &Path, path: &Path) -> Option<String> {
    let rel = path.strip_prefix(root).ok()?;
    let parts: Vec<String> = rel
        .components()
        .filter_map(|c| match c {
            Component::Normal(s) => Some(s.to_string_lossy().into_owned()),
            _ => None,
        })
        .collect();
    Some(parts.join("/"))
}

/// Without the "\\?\" prefix canonicalize adds on Windows (Explorer doesn't accept it).
pub fn plain(path: &Path) -> PathBuf {
    let s = path.to_string_lossy();
    match s.strip_prefix(r"\\?\") {
        Some(rest) if !rest.starts_with("UNC\\") => PathBuf::from(rest),
        _ => path.to_path_buf(),
    }
}

pub fn list(root: &str, rel: &str) -> Result<Vec<Entry>, String> {
    let root = resolve_root(root)?;
    let dir = resolve(&root, rel)?;
    let mut out = Vec::new();
    for item in std::fs::read_dir(&dir).map_err(err)?.flatten() {
        let name = item.file_name().to_string_lossy().into_owned();
        // Follows links, so a link to a folder opens like a folder.
        let Ok(meta) = std::fs::metadata(item.path()) else {
            continue;
        };
        out.push(Entry {
            name,
            dir: meta.is_dir(),
            size: if meta.is_dir() { 0 } else { meta.len() },
        });
    }
    out.sort_by(|a, b| {
        b.dir
            .cmp(&a.dir)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });
    Ok(out)
}

/// The image type for a file extension, if the editor previews it as an image.
pub(crate) fn image_mime(ext: &str) -> Option<&'static str> {
    IMAGE_EXTS.iter().find(|(e, _)| *e == ext).map(|(_, m)| *m)
}

pub(crate) fn image_content(mime: &str, bytes: &[u8], size: u64, mtime: u64) -> FileContent {
    let data = base64::engine::general_purpose::STANDARD.encode(bytes);
    FileContent {
        kind: "image",
        data_url: Some(format!("data:{mime};base64,{data}")),
        size,
        mtime,
        ..Default::default()
    }
}

pub(crate) fn large_content(size: u64, mtime: u64) -> FileContent {
    FileContent {
        kind: "large",
        size,
        mtime,
        ..Default::default()
    }
}

/// Text (or "binary") content from a file's bytes, with its BOM and line endings noted.
pub(crate) fn text_content(bytes: &[u8], size: u64, mtime: u64) -> FileContent {
    if bytes.iter().take(8000).any(|b| *b == 0) {
        return FileContent {
            kind: "binary",
            size,
            mtime,
            ..Default::default()
        };
    }
    let (bom, body) = match bytes.strip_prefix(&[0xEF, 0xBB, 0xBF]) {
        Some(rest) => (true, rest),
        None => (false, bytes),
    };
    let (text, lossy) = match std::str::from_utf8(body) {
        Ok(s) => (s.to_string(), false),
        Err(_) => (String::from_utf8_lossy(body).into_owned(), true),
    };
    let crlf = text.contains("\r\n");
    FileContent {
        kind: "text",
        text: Some(if crlf { text.replace("\r\n", "\n") } else { text }),
        size,
        mtime,
        crlf,
        bom,
        lossy,
        ..Default::default()
    }
}

/// The bytes to save for editor text, putting back the BOM and line endings it had.
pub(crate) fn encode_text(text: &str, crlf: bool, bom: bool) -> Vec<u8> {
    let mut bytes = Vec::with_capacity(text.len() + 4);
    if bom {
        bytes.extend_from_slice(&[0xEF, 0xBB, 0xBF]);
    }
    if crlf {
        bytes.extend_from_slice(text.replace("\r\n", "\n").replace('\n', "\r\n").as_bytes());
    } else {
        bytes.extend_from_slice(text.as_bytes());
    }
    bytes
}

pub fn read(root: &str, rel: &str) -> Result<FileContent, String> {
    let root = resolve_root(root)?;
    let path = resolve(&root, rel)?;
    let meta = std::fs::metadata(&path).map_err(err)?;
    if meta.is_dir() {
        return Err("is a folder".into());
    }
    let size = meta.len();
    let mtime = mtime_ms(&meta);
    let ext = path
        .extension()
        .map(|e| e.to_string_lossy().to_lowercase())
        .unwrap_or_default();

    if let Some(mime) = image_mime(&ext) {
        if size > MAX_IMAGE {
            return Ok(large_content(size, mtime));
        }
        let bytes = std::fs::read(&path).map_err(err)?;
        return Ok(image_content(mime, &bytes, size, mtime));
    }
    if size > MAX_TEXT {
        return Ok(large_content(size, mtime));
    }
    let bytes = std::fs::read(&path).map_err(err)?;
    Ok(text_content(&bytes, size, mtime))
}

/// Saves text and returns the new modified time. `expected` is the modified time the
/// editor last saw; if the file changed since, nothing is written and "conflict" is returned.
pub fn write(
    root: &str,
    rel: &str,
    text: &str,
    expected: Option<u64>,
    crlf: bool,
    bom: bool,
) -> Result<u64, String> {
    if text.len() > MAX_WRITE {
        return Err("too large".into());
    }
    let root = resolve_root(root)?;
    let path = resolve(&root, rel)?;
    let old = std::fs::metadata(&path).ok();
    if let (Some(meta), Some(expected)) = (&old, expected) {
        if meta.is_dir() {
            return Err("is a folder".into());
        }
        if mtime_ms(meta) != expected {
            return Err("conflict".into());
        }
    }

    let bytes = encode_text(text, crlf, bom);

    let name = path.file_name().ok_or("invalid path")?.to_string_lossy();
    let tmp = path.with_file_name(format!(".{name}.noryx-save"));
    std::fs::write(&tmp, &bytes).map_err(err)?;
    if let Some(meta) = &old {
        let _ = std::fs::set_permissions(&tmp, meta.permissions());
    }
    if let Err(e) = std::fs::rename(&tmp, &path) {
        let _ = std::fs::remove_file(&tmp);
        return Err(err(e));
    }
    Ok(std::fs::metadata(&path).map(|m| mtime_ms(&m)).unwrap_or(0))
}

pub fn create(root: &str, rel: &str, dir: bool) -> Result<(), String> {
    let root = resolve_root(root)?;
    let name = rel.rsplit('/').next().unwrap_or("");
    if !valid_name(name) {
        return Err(format!("invalid name: {name}"));
    }
    let path = resolve(&root, rel)?;
    if path.exists() {
        return Err("exists".into());
    }
    if dir {
        std::fs::create_dir(&path).map_err(err)
    } else {
        std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&path)
            .map(|_| ())
            .map_err(err)
    }
}

/// Renames or moves a file or folder inside the project.
pub fn rename(root: &str, from: &str, to: &str) -> Result<(), String> {
    let root = resolve_root(root)?;
    let name = to.rsplit('/').next().unwrap_or("");
    if !valid_name(name) {
        return Err(format!("invalid name: {name}"));
    }
    let src = resolve(&root, from)?;
    let dst = resolve(&root, to)?;
    if src == root {
        return Err("the project folder can't be moved".into());
    }
    if !src.exists() {
        return Err("not found".into());
    }
    if dst.starts_with(&src) && dst != src {
        return Err("a folder can't be moved into itself".into());
    }
    // A change of letter case only is allowed on case-insensitive disks.
    let same = std::fs::canonicalize(&src).ok() == std::fs::canonicalize(&dst).ok();
    if dst.exists() && !same {
        return Err("exists".into());
    }
    std::fs::rename(&src, &dst).map_err(err)
}

/// Moves a file or folder to the Recycle Bin / Trash.
pub fn delete(root: &str, rel: &str) -> Result<(), String> {
    let root = resolve_root(root)?;
    let path = resolve(&root, rel)?;
    if path == root || rel.split('/').all(|p| p.is_empty()) {
        return Err("the project folder can't be deleted".into());
    }
    if !path.exists() {
        return Err("not found".into());
    }
    trash::delete(plain(&path)).map_err(err)
}

/// Every file in the project (for quick open), skipping heavy folders.
pub fn files(root: &str) -> Result<Vec<String>, String> {
    let root = resolve_root(root)?;
    let mut out = Vec::new();
    let mut stack = vec![root.clone()];
    while let Some(dir) = stack.pop() {
        let Ok(items) = std::fs::read_dir(&dir) else {
            continue;
        };
        for item in items.flatten() {
            let name = item.file_name();
            let Ok(kind) = item.file_type() else {
                continue;
            };
            // Links are not followed here, so a link loop can't make this run forever.
            if kind.is_dir() {
                if !HEAVY_DIRS.contains(&name.to_string_lossy().as_ref()) {
                    stack.push(item.path());
                }
            } else if let Some(rel) = relative(&root, &item.path()) {
                out.push(rel);
                if out.len() >= MAX_FILES {
                    return Ok(out);
                }
            }
        }
    }
    out.sort();
    Ok(out)
}

pub fn reveal(root: &str, rel: &str) -> Result<(), String> {
    let root = resolve_root(root)?;
    let path = resolve(&root, rel)?;
    tauri_plugin_opener::reveal_item_in_dir(plain(&path)).map_err(err)
}

/// Watches the open project and emits "workspace-changed" with the changed paths
/// (relative, "/"), or ["*"] when too much changed at once.
#[derive(Default)]
pub struct Watch(Mutex<Option<(notify::RecommendedWatcher, PathBuf)>>);

/// Files git changes on stage, commit, checkout and pull (not on `git status`, which the
/// IDE runs with --no-optional-locks so it never writes the index).
fn git_meta(rel: &str) -> bool {
    matches!(rel, ".git/index" | ".git/HEAD" | ".git/MERGE_HEAD") || rel.starts_with(".git/refs/")
}

fn ignored(rel: &str) -> bool {
    rel.split('/').any(|p| HEAVY_DIRS.contains(&p)) || rel.ends_with(".noryx-save")
}

impl Watch {
    pub fn start(&self, app: AppHandle, root: &str) -> Result<(), String> {
        let root = resolve_root(root)?;
        let mut slot = self.0.lock().map_err(err)?;
        if matches!(&*slot, Some((_, r)) if *r == root) {
            return Ok(());
        }
        *slot = None;
        let (tx, rx) = mpsc::channel::<notify::Result<notify::Event>>();
        let mut watcher = notify::recommended_watcher(tx).map_err(err)?;
        watcher
            .watch(&root, RecursiveMode::Recursive)
            .map_err(err)?;

        let base = root.clone();
        std::thread::spawn(move || {
            // Ends when the watcher is dropped (the sender goes with it).
            while let Ok(first) = rx.recv() {
                let mut changed: Vec<String> = Vec::new();
                let mut git = false;
                let mut add = |ev: notify::Result<notify::Event>| {
                    if let Ok(ev) = ev {
                        for p in ev.paths {
                            if let Some(rel) = relative(&base, &p) {
                                git |= git_meta(&rel);
                                if !ignored(&rel) && !changed.contains(&rel) {
                                    changed.push(rel);
                                }
                            }
                        }
                    }
                };
                add(first);
                // Collect a burst of changes (a save, git checkout, the AI editing files).
                while let Ok(ev) = rx.recv_timeout(Duration::from_millis(250)) {
                    add(ev);
                }
                if git {
                    let _ = app.emit("git-changed", ());
                }
                if changed.is_empty() {
                    continue;
                }
                if changed.len() > 300 {
                    changed = vec!["*".into()];
                }
                let _ = app.emit("workspace-changed", changed);
            }
        });
        *slot = Some((watcher, root));
        Ok(())
    }

    pub fn stop(&self) {
        if let Ok(mut slot) = self.0.lock() {
            *slot = None;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp() -> PathBuf {
        let dir = std::env::temp_dir().join(format!("noryx-ws-{}", rand::random::<u64>()));
        std::fs::create_dir_all(dir.join("src")).unwrap();
        std::fs::canonicalize(dir).unwrap()
    }

    #[test]
    fn stays_inside_the_project() {
        let root = temp();
        assert!(resolve(&root, "src/main.rs").is_ok());
        assert!(resolve(&root, ".gitignore").is_ok());
        assert!(resolve(&root, "../outside.txt").is_err());
        assert!(resolve(&root, "src/../../x").is_err());
        assert!(resolve(&root, "C:/Windows/win.ini").is_err());
        assert!(resolve(&root, "a\\..\\..\\b").is_err());
        assert!(resolve(&root, "src/CON").is_err());
        assert!(resolve_root("").is_err());
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn checks_names() {
        assert!(valid_name("main.rs"));
        assert!(valid_name(".env"));
        assert!(!valid_name("a/b"));
        assert!(!valid_name("bad:name"));
        assert!(!valid_name("trailing."));
        assert!(!valid_name("COM1.txt"));
        assert!(!valid_name(".."));
        assert!(valid_name("abé.txt"));
        assert!(valid_name("ملف.rs"));
    }

    #[test]
    fn reads_and_writes_keeping_line_endings() {
        let root = temp();
        let r = root.to_string_lossy().to_string();
        std::fs::write(root.join("src/a.txt"), b"\xEF\xBB\xBFone\r\ntwo\r\n").unwrap();
        let f = read(&r, "src/a.txt").unwrap();
        assert_eq!(f.kind, "text");
        assert!(f.crlf && f.bom && !f.lossy);
        assert_eq!(f.text.as_deref(), Some("one\ntwo\n"));

        let m = write(
            &r,
            "src/a.txt",
            "one\ntwo\nthree\n",
            Some(f.mtime),
            true,
            true,
        )
        .unwrap();
        assert_eq!(
            std::fs::read(root.join("src/a.txt")).unwrap(),
            b"\xEF\xBB\xBFone\r\ntwo\r\nthree\r\n"
        );
        // A stale modified time is a conflict and writes nothing.
        assert_eq!(
            write(&r, "src/a.txt", "x", Some(m + 5000), false, false),
            Err("conflict".into())
        );

        std::fs::write(root.join("bin.dat"), [1u8, 0, 2]).unwrap();
        assert_eq!(read(&r, "bin.dat").unwrap().kind, "binary");
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn creates_renames_and_lists() {
        let root = temp();
        let r = root.to_string_lossy().to_string();
        create(&r, "src/new.ts", false).unwrap();
        assert_eq!(create(&r, "src/new.ts", false), Err("exists".into()));
        create(&r, "lib", true).unwrap();
        rename(&r, "src/new.ts", "lib/new.ts").unwrap();
        assert!(rename(&r, "lib", "lib/inner").is_err());
        let items = list(&r, "").unwrap();
        assert_eq!(
            items[0],
            Entry {
                name: "lib".into(),
                dir: true,
                size: 0
            }
        );
        assert_eq!(files(&r).unwrap(), vec!["lib/new.ts".to_string()]);
        assert!(delete(&r, "").is_err());
        let _ = std::fs::remove_dir_all(root);
    }
}
