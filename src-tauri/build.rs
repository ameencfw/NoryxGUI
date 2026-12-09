use std::path::Path;

/// Bundles only the "native" section of each translation (the texts of native dialogs),
/// instead of every full translation file, to keep the executable small.
fn native_dialog_texts() {
    let locales = Path::new("../locales");
    println!("cargo:rerun-if-changed=../locales");
    let mut out = serde_json::Map::new();
    let mut entries: Vec<_> = std::fs::read_dir(locales)
        .expect("locales folder")
        .flatten()
        .collect();
    entries.sort_by_key(|e| e.file_name());
    for entry in entries {
        let file = entry.path().join("translation.json");
        let Ok(text) = std::fs::read_to_string(&file) else {
            continue;
        };
        println!("cargo:rerun-if-changed={}", file.display());
        let json: serde_json::Value = serde_json::from_str(&text).expect("valid translation JSON");
        if let Some(native) = json.get("native") {
            out.insert(
                entry.file_name().to_string_lossy().into_owned(),
                native.clone(),
            );
        }
    }
    let dest = Path::new(&std::env::var("OUT_DIR").unwrap()).join("native-dialogs.json");
    std::fs::write(dest, serde_json::to_string(&out).unwrap()).unwrap();
}

fn main() {
    native_dialog_texts();
    tauri_build::build()
}
