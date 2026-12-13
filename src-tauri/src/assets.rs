//! User files for customising the app: a background image and custom fonts.
//!
//! A picked file is copied into `<config dir>/assets/` so it keeps working after the
//! original is moved or deleted. Each slot holds one file, named after the slot.

use std::path::{Path, PathBuf};

/// Slots the UI may use, with the extensions and size limit each accepts.
const SLOTS: &[(&str, &[&str], u64)] = &[
    (
        "background",
        &["png", "jpg", "jpeg", "webp", "gif", "avif", "bmp"],
        25 * 1024 * 1024,
    ),
    // The IDE's own background, when it shouldn't use the chat's.
    (
        "ide-background",
        &["png", "jpg", "jpeg", "webp", "gif", "avif", "bmp"],
        25 * 1024 * 1024,
    ),
    (
        "font-ui",
        &["ttf", "otf", "woff", "woff2"],
        15 * 1024 * 1024,
    ),
    (
        "font-code",
        &["ttf", "otf", "woff", "woff2"],
        15 * 1024 * 1024,
    ),
];

fn slot(name: &str) -> Result<&'static (&'static str, &'static [&'static str], u64), String> {
    SLOTS
        .iter()
        .find(|(n, _, _)| *n == name)
        .ok_or_else(|| format!("unknown slot {name}"))
}

fn dir(config: &Path) -> PathBuf {
    config.join("assets")
}

/// Deletes every stored file for a slot (any extension).
fn clear(config: &Path, slot_name: &str) {
    if let Ok(entries) = std::fs::read_dir(dir(config)) {
        for e in entries.flatten() {
            let p = e.path();
            if p.file_stem().and_then(|s| s.to_str()) == Some(slot_name) {
                let _ = std::fs::remove_file(p);
            }
        }
    }
}

/// Copies `source` into the slot and returns the stored file name, e.g. "background.png".
pub fn import(config: &Path, slot_name: &str, source: &str) -> Result<String, String> {
    let (name, exts, max) = slot(slot_name)?;
    let src = PathBuf::from(source);
    let ext = src
        .extension()
        .and_then(|e| e.to_str())
        .map(str::to_ascii_lowercase)
        .filter(|e| exts.contains(&e.as_str()))
        .ok_or_else(|| format!("unsupported file type, use {}", exts.join(", ")))?;
    let meta = std::fs::metadata(&src).map_err(|e| e.to_string())?;
    if !meta.is_file() {
        return Err("not a file".into());
    }
    if meta.len() > *max {
        return Err(format!("file is larger than {} MB", max / 1024 / 1024));
    }
    std::fs::create_dir_all(dir(config)).map_err(|e| e.to_string())?;
    clear(config, name);
    let file = format!("{name}.{ext}");
    std::fs::copy(&src, dir(config).join(&file)).map_err(|e| e.to_string())?;
    Ok(file)
}

/// Reads a stored file by the name `import` returned. Only plain names in a known slot are allowed.
pub fn read(config: &Path, file: &str) -> Result<Vec<u8>, String> {
    let p = Path::new(file);
    let stem = p.file_stem().and_then(|s| s.to_str()).unwrap_or_default();
    if p.components().count() != 1 || slot(stem).is_err() {
        return Err("invalid asset name".into());
    }
    std::fs::read(dir(config).join(file)).map_err(|e| e.to_string())
}

pub fn remove(config: &Path, slot_name: &str) -> Result<(), String> {
    slot(slot_name)?;
    clear(config, slot_name);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn imports_reads_and_removes() {
        let root = std::env::temp_dir().join(format!("noryx-assets-{}", std::process::id()));
        let src = root.join("pic.PNG");
        std::fs::create_dir_all(&root).unwrap();
        std::fs::write(&src, b"img").unwrap();

        let file = import(&root, "background", &src.to_string_lossy()).unwrap();
        assert_eq!(file, "background.png");
        assert_eq!(read(&root, &file).unwrap(), b"img");

        remove(&root, "background").unwrap();
        assert!(read(&root, &file).is_err());
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn rejects_bad_input() {
        let root = std::env::temp_dir();
        assert!(import(&root, "background", "C:\\x\\font.ttf").is_err());
        assert!(import(&root, "nope", "C:\\x\\a.png").is_err());
        assert!(read(&root, "../settings.json").is_err());
        assert!(read(&root, "settings.json").is_err());
    }
}
