//! Persistent, non-sensitive application settings stored as JSON in the app config dir.
//!
//! No credentials are ever written here: provider keys are handed straight to OpenCode,
//! which stores them in its own credential store, and the server password is per-launch
//! and kept only in memory.

use std::path::{Path, PathBuf};

const MAX_SETTINGS_BYTES: usize = 2 * 1024 * 1024;
const FILE_NAME: &str = "settings.json";

pub fn load(dir: &Path) -> Result<serde_json::Value, String> {
    let path = dir.join(FILE_NAME);
    match std::fs::read_to_string(&path) {
        // Editors such as Notepad may prepend a UTF-8 byte-order mark; accept it.
        Ok(text) => serde_json::from_str(text.trim_start_matches('\u{feff}')).or_else(|_| {
            // Keep a copy of an unreadable file instead of silently discarding it.
            let _ = std::fs::rename(&path, dir.join("settings.corrupt.json"));
            Ok(serde_json::Value::Object(Default::default()))
        }),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            Ok(serde_json::Value::Object(Default::default()))
        }
        Err(e) => Err(e.to_string()),
    }
}

pub fn save(dir: &Path, value: &serde_json::Value) -> Result<(), String> {
    if !value.is_object() {
        return Err("Settings must be a JSON object".into());
    }
    let text = serde_json::to_string_pretty(value).map_err(|e| e.to_string())?;
    if text.len() > MAX_SETTINGS_BYTES {
        return Err("Settings are too large".into());
    }
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    // Write atomically so a crash never leaves a half-written file.
    let tmp = dir.join(format!("{FILE_NAME}.tmp"));
    std::fs::write(&tmp, text).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, dir.join(FILE_NAME)).map_err(|e| e.to_string())
}

/// Validates a user-chosen project folder and returns its canonical form.
pub fn validate_directory(path: &str) -> Result<String, String> {
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return Err("No folder selected".into());
    }
    let p = PathBuf::from(trimmed);
    if !p.is_absolute() {
        return Err("The folder path must be absolute".into());
    }
    let canonical =
        std::fs::canonicalize(&p).map_err(|_| "The folder does not exist".to_string())?;
    if !canonical.is_dir() {
        return Err("The path is not a folder".into());
    }
    Ok(simplify(canonical))
}

/// Strips the Windows `\\?\` verbatim prefix that `canonicalize` adds.
fn simplify(p: PathBuf) -> String {
    let s = p.to_string_lossy().into_owned();
    match s.strip_prefix(r"\\?\") {
        Some(rest) if !rest.starts_with("UNC\\") => rest.to_string(),
        _ => s,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn roundtrip_and_validation() {
        let dir = std::env::temp_dir().join(format!("noryxgui-settings-{}", std::process::id()));
        let value = serde_json::json!({ "language": "ar", "theme": "dark" });
        save(&dir, &value).unwrap();
        assert_eq!(load(&dir).unwrap(), value);
        assert!(save(&dir, &serde_json::json!([1, 2])).is_err());
        std::fs::write(dir.join(FILE_NAME), "\u{feff}{\"theme\":\"light\"}").unwrap();
        assert_eq!(load(&dir).unwrap(), serde_json::json!({ "theme": "light" }));
        assert!(validate_directory(dir.to_str().unwrap()).is_ok());
        assert!(validate_directory("relative/path").is_err());
        assert!(validate_directory(dir.join("missing").to_str().unwrap()).is_err());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
