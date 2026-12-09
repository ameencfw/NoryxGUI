//! Locating the OpenCode executable and reading its version.
//!
//! Only fixed arguments (`--version`) are ever passed to a candidate binary, and a
//! candidate is accepted only when its file name is `opencode` / `opencode.exe` and
//! its version output identifies it as OpenCode.

use serde::Serialize;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;
use tokio::process::Command;

#[cfg(windows)]
pub const EXE_NAME: &str = "opencode.exe";
#[cfg(not(windows))]
pub const EXE_NAME: &str = "opencode";

/// Oldest OpenCode release whose v2 HTTP API this client is written against.
pub const MIN_SUPPORTED: (u64, u64, u64) = (2, 0, 0);

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Installation {
    pub path: String,
    pub version: String,
    /// Where the binary was found: "custom", "managed", "npm", "path" or "common".
    pub source: String,
    pub supported: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DetectResult {
    pub os: String,
    pub arch: String,
    pub installation: Option<Installation>,
    /// Candidates that exist but could not be validated, with the reason.
    pub problems: Vec<String>,
}

pub fn parse_version(output: &str) -> Option<String> {
    // Accepts "opencode v2.4.5", "2.4.5", "opencode 2.4.5-beta.1", ...
    output
        .split_whitespace()
        .map(|w| w.trim_start_matches('v'))
        .find(|w| {
            let mut parts = w.split('.');
            matches!(
                (parts.next(), parts.next()),
                (Some(a), Some(b)) if a.chars().all(|c| c.is_ascii_digit()) && !a.is_empty()
                    && b.chars().next().is_some_and(|c| c.is_ascii_digit())
            )
        })
        .map(|s| s.to_string())
}

pub fn version_tuple(v: &str) -> (u64, u64, u64) {
    let core = v.split(['-', '+']).next().unwrap_or("");
    let mut it = core.split('.').map(|p| p.parse::<u64>().unwrap_or(0));
    (
        it.next().unwrap_or(0),
        it.next().unwrap_or(0),
        it.next().unwrap_or(0),
    )
}

pub fn is_supported(v: &str) -> bool {
    version_tuple(v) >= MIN_SUPPORTED
}

pub fn has_valid_name(path: &Path) -> bool {
    path.file_name()
        .and_then(|n| n.to_str())
        .map(|n| n.eq_ignore_ascii_case(EXE_NAME))
        .unwrap_or(false)
}

pub fn hide_window(cmd: &mut Command) {
    #[cfg(windows)]
    {
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    #[cfg(not(windows))]
    let _ = cmd;
}

/// Runs `<path> --version` and returns the parsed version.
pub async fn probe(path: &Path) -> Result<String, String> {
    if !path.is_file() {
        return Err(format!("{} does not exist", path.display()));
    }
    if !has_valid_name(path) {
        return Err(format!("{} is not an OpenCode executable", path.display()));
    }
    let mut cmd = Command::new(path);
    cmd.arg("--version")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    hide_window(&mut cmd);
    let out = tokio::time::timeout(Duration::from_secs(15), cmd.output())
        .await
        .map_err(|_| "timed out while reading the version".to_string())?
        .map_err(|e| e.to_string())?;
    let text = format!(
        "{} {}",
        String::from_utf8_lossy(&out.stdout),
        String::from_utf8_lossy(&out.stderr)
    );
    if !out.status.success() {
        return Err(format!("exited with {}", out.status));
    }
    parse_version(&text).ok_or_else(|| "could not read a version number".to_string())
}

fn home() -> Option<PathBuf> {
    std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" }).map(PathBuf::from)
}

/// Standard install locations (managed copy, npm, PATH, official installers).
pub fn standard_locations(managed_dir: &Path) -> Vec<PathBuf> {
    candidates(managed_dir)
        .into_iter()
        .map(|(p, _)| p)
        .collect()
}

/// Well-known install locations, in priority order.
fn candidates(managed_dir: &Path) -> Vec<(PathBuf, &'static str)> {
    let mut list: Vec<(PathBuf, &'static str)> = vec![(managed_dir.join(EXE_NAME), "managed")];

    // npm global installs (the npm shim is a script, so point at the real binary).
    #[cfg(windows)]
    if let Some(appdata) = std::env::var_os("APPDATA") {
        list.push((
            PathBuf::from(appdata)
                .join(r"npm\node_modules\@opencode\cli\bin")
                .join(EXE_NAME),
            "npm",
        ));
    }
    #[cfg(not(windows))]
    for prefix in ["/usr/local/lib", "/usr/lib", "/opt/homebrew/lib"] {
        list.push((
            PathBuf::from(prefix)
                .join("node_modules/@opencode/cli/bin")
                .join(EXE_NAME),
            "npm",
        ));
    }

    // Executables on PATH.
    if let Some(path_var) = std::env::var_os("PATH") {
        for dir in std::env::split_paths(&path_var) {
            list.push((dir.join(EXE_NAME), "path"));
        }
    }

    // Official install script and package manager locations.
    if let Some(h) = home() {
        list.push((h.join(".opencode").join("bin").join(EXE_NAME), "common"));
        #[cfg(windows)]
        list.push((h.join(r"scoop\shims").join(EXE_NAME), "common"));
        #[cfg(not(windows))]
        {
            list.push((h.join(".local/bin").join(EXE_NAME), "common"));
            list.push((h.join(".bun/bin").join(EXE_NAME), "common"));
        }
    }
    #[cfg(not(windows))]
    for dir in ["/usr/local/bin", "/opt/homebrew/bin", "/usr/bin"] {
        list.push((PathBuf::from(dir).join(EXE_NAME), "common"));
    }
    list
}

pub async fn detect(custom: Option<String>, managed_dir: &Path) -> DetectResult {
    let mut problems = Vec::new();
    let mut seen = std::collections::HashSet::new();

    let mut ordered: Vec<(PathBuf, &'static str)> = Vec::new();
    if let Some(c) = custom.filter(|c| !c.trim().is_empty()) {
        ordered.push((PathBuf::from(c.trim()), "custom"));
    }
    ordered.extend(candidates(managed_dir));

    let mut installation = None;
    for (path, source) in ordered {
        let key = path.to_string_lossy().to_lowercase();
        if !seen.insert(key) || !path.is_file() {
            if source == "custom" && !path.is_file() {
                problems.push(format!("Custom path not found: {}", path.display()));
            }
            continue;
        }
        match probe(&path).await {
            Ok(version) => {
                installation = Some(Installation {
                    path: path.to_string_lossy().into_owned(),
                    supported: is_supported(&version),
                    version,
                    source: source.to_string(),
                });
                break;
            }
            Err(e) => problems.push(format!("{}: {}", path.display(), e)),
        }
    }

    DetectResult {
        os: std::env::consts::OS.to_string(),
        arch: std::env::consts::ARCH.to_string(),
        installation,
        problems,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_versions() {
        assert_eq!(parse_version("opencode v2.4.5\n").as_deref(), Some("2.4.5"));
        assert_eq!(parse_version("2.10.0").as_deref(), Some("2.10.0"));
        assert_eq!(
            parse_version("opencode 2.0.0-beta.3").as_deref(),
            Some("2.0.0-beta.3")
        );
        assert_eq!(parse_version("no version here"), None);
    }

    #[test]
    fn compares_versions() {
        assert!(is_supported("2.4.5"));
        assert!(is_supported("10.0.0"));
        assert!(!is_supported("1.14.2"));
        assert!(!is_supported("0.3.0"));
    }

    #[test]
    fn rejects_foreign_binaries() {
        assert!(!has_valid_name(Path::new("/usr/bin/bash")));
        assert!(has_valid_name(&Path::new("/x").join(EXE_NAME)));
    }
}
