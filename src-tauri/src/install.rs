//! Installing OpenCode from its official npm distribution.
//!
//! OpenCode publishes one prebuilt binary per platform as `@opencode/cli-<os>-<arch>`
//! on the npm registry. We read the package metadata, download the tarball, verify
//! it against the registry's published SHA-512 integrity hash, and extract only the
//! `opencode` binary into the app's own data directory. No scripts are executed and
//! no system settings are changed.

use base64::Engine;
use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha512};
use std::io::Read;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Emitter};

const REGISTRY: &str = "https://registry.npmjs.org";
const MAX_TARBALL: u64 = 600 * 1024 * 1024;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReleaseInfo {
    pub package: String,
    pub version: String,
    pub tarball: String,
    pub integrity: String,
    pub size: Option<u64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    pub phase: &'static str,
    pub downloaded: u64,
    pub total: Option<u64>,
}

#[derive(Deserialize)]
struct PackageMeta {
    version: String,
    dist: Dist,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Dist {
    tarball: String,
    integrity: String,
    unpacked_size: Option<u64>,
}

#[cfg(target_arch = "x86_64")]
fn has_avx2() -> bool {
    std::arch::is_x86_feature_detected!("avx2")
}
#[cfg(not(target_arch = "x86_64"))]
fn has_avx2() -> bool {
    false
}

fn is_musl() -> bool {
    if cfg!(target_os = "linux") {
        if Path::new("/etc/alpine-release").exists() {
            return true;
        }
        if let Ok(entries) = std::fs::read_dir("/lib") {
            return entries
                .flatten()
                .any(|e| e.file_name().to_string_lossy().starts_with("ld-musl"));
        }
    }
    false
}

/// Platform package names to try, best match first (mirrors OpenCode's own installer).
pub fn package_candidates() -> Result<Vec<String>, String> {
    let os = match std::env::consts::OS {
        "windows" => "windows",
        "macos" => "darwin",
        "linux" => "linux",
        other => return Err(format!("OpenCode does not publish binaries for {other}")),
    };
    let arch = match std::env::consts::ARCH {
        "x86_64" => "x64",
        "aarch64" => "arm64",
        other => {
            return Err(format!(
                "OpenCode does not publish binaries for {other} CPUs"
            ))
        }
    };
    let base = format!("@opencode/cli-{os}-{arch}");
    let baseline = arch == "x64" && !has_avx2();
    let mut names = Vec::new();
    if os == "linux" && is_musl() {
        if baseline {
            names.push(format!("{base}-baseline-musl"));
        }
        names.push(format!("{base}-musl"));
    }
    if baseline {
        names.push(format!("{base}-baseline"));
    }
    names.push(base.clone());
    if !baseline && arch == "x64" {
        names.push(format!("{base}-baseline"));
    }
    Ok(names)
}

fn client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .user_agent(concat!("NoryxGUI/", env!("CARGO_PKG_VERSION")))
        .https_only(true)
        .build()
        .map_err(|e| e.to_string())
}

/// Looks up the latest official release for this platform.
pub async fn latest() -> Result<ReleaseInfo, String> {
    let http = client()?;
    let mut last_err = String::new();
    for name in package_candidates()? {
        let url = format!("{REGISTRY}/{}/latest", name.replace('/', "%2F"));
        match http.get(&url).send().await {
            Ok(resp) if resp.status().is_success() => {
                let meta: PackageMeta = resp.json().await.map_err(|e| e.to_string())?;
                if !meta.dist.tarball.starts_with("https://registry.npmjs.org/") {
                    return Err("Unexpected download location in package metadata".into());
                }
                return Ok(ReleaseInfo {
                    package: name,
                    version: meta.version,
                    tarball: meta.dist.tarball,
                    integrity: meta.dist.integrity,
                    size: meta.dist.unpacked_size,
                });
            }
            Ok(resp) => last_err = format!("{name}: HTTP {}", resp.status()),
            Err(e) => last_err = format!("{name}: {e}"),
        }
    }
    Err(format!(
        "Could not find an OpenCode release for this computer ({last_err})"
    ))
}

/// Verifies an npm SRI string such as `sha512-<base64>`.
pub fn verify_integrity(bytes: &[u8], integrity: &str) -> Result<(), String> {
    let expected = integrity
        .split_whitespace()
        .find_map(|e| e.strip_prefix("sha512-"))
        .ok_or("The release does not publish a SHA-512 checksum")?;
    let expected = base64::engine::general_purpose::STANDARD
        .decode(expected)
        .map_err(|_| "Malformed checksum in release metadata")?;
    let actual = Sha512::digest(bytes);
    if actual.as_slice() == expected.as_slice() {
        Ok(())
    } else {
        Err("Checksum mismatch: the download is corrupted or was tampered with".into())
    }
}

/// Extracts `package/bin/<exe>` from a .tgz into `dest_dir`, returning the binary path.
pub fn extract_binary(tgz: &[u8], dest_dir: &Path) -> Result<PathBuf, String> {
    let wanted = format!("package/bin/{}", crate::detect::EXE_NAME);
    let mut archive = tar::Archive::new(flate2::read::GzDecoder::new(tgz));
    std::fs::create_dir_all(dest_dir).map_err(|e| e.to_string())?;
    let target = dest_dir.join(crate::detect::EXE_NAME);
    let tmp = dest_dir.join(format!("{}.download", crate::detect::EXE_NAME));
    for entry in archive.entries().map_err(|e| e.to_string())? {
        let mut entry = entry.map_err(|e| e.to_string())?;
        let path = entry
            .path()
            .map_err(|e| e.to_string())?
            .to_string_lossy()
            .replace('\\', "/");
        if path != wanted {
            continue;
        }
        let mut data = Vec::with_capacity(entry.size() as usize);
        entry.read_to_end(&mut data).map_err(|e| e.to_string())?;
        std::fs::write(&tmp, &data).map_err(|e| e.to_string())?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&tmp, std::fs::Permissions::from_mode(0o755))
                .map_err(|e| e.to_string())?;
        }
        if target.exists() {
            std::fs::remove_file(&target).map_err(|e| {
                format!("Could not replace the existing OpenCode binary (is it running?): {e}")
            })?;
        }
        std::fs::rename(&tmp, &target).map_err(|e| e.to_string())?;
        return Ok(target);
    }
    Err("The release archive does not contain the OpenCode binary".into())
}

pub async fn install(
    app: &AppHandle,
    dest_dir: &Path,
) -> Result<crate::detect::Installation, String> {
    let emit = |phase: &'static str, downloaded: u64, total: Option<u64>| {
        let _ = app.emit(
            "install-progress",
            Progress {
                phase,
                downloaded,
                total,
            },
        );
    };
    emit("resolving", 0, None);
    let release = latest().await?;

    let http = client()?;
    let resp = http
        .get(&release.tarball)
        .send()
        .await
        .map_err(|e| format!("Download failed: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("Download failed: HTTP {}", resp.status()));
    }
    let total = resp.content_length();
    if total.is_some_and(|t| t > MAX_TARBALL) {
        return Err("The download is unexpectedly large".into());
    }
    let mut bytes = Vec::with_capacity(total.unwrap_or(0) as usize);
    let mut stream = resp.bytes_stream();
    let mut last_emit = 0u64;
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|e| format!("Download interrupted: {e}"))?;
        bytes.extend_from_slice(&chunk);
        if bytes.len() as u64 > MAX_TARBALL {
            return Err("The download is unexpectedly large".into());
        }
        let n = bytes.len() as u64;
        if n - last_emit > 512 * 1024 {
            last_emit = n;
            emit("downloading", n, total);
        }
    }
    let downloaded = bytes.len() as u64;

    emit("verifying", downloaded, total);
    verify_integrity(&bytes, &release.integrity)?;

    emit("extracting", downloaded, total);
    let dest = dest_dir.to_path_buf();
    let path = tauri::async_runtime::spawn_blocking(move || extract_binary(&bytes, &dest))
        .await
        .map_err(|e| e.to_string())??;

    emit("checking", downloaded, total);
    let version = crate::detect::probe(&path).await?;
    emit("done", downloaded, total);
    Ok(crate::detect::Installation {
        path: path.to_string_lossy().into_owned(),
        supported: crate::detect::is_supported(&version),
        version,
        source: "managed".into(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn integrity_roundtrip() {
        let data = b"hello opencode";
        let sri = format!(
            "sha512-{}",
            base64::engine::general_purpose::STANDARD.encode(Sha512::digest(data))
        );
        assert!(verify_integrity(data, &sri).is_ok());
        assert!(verify_integrity(b"tampered", &sri).is_err());
        assert!(verify_integrity(data, "sha1-abc").is_err());
    }

    #[test]
    fn has_platform_candidates() {
        let names = package_candidates().unwrap();
        assert!(!names.is_empty());
        assert!(names.iter().all(|n| n.starts_with("@opencode/cli-")));
    }

    #[test]
    fn extracts_only_the_binary() {
        let mut builder = tar::Builder::new(Vec::new());
        for (name, body) in [
            ("package/package.json", b"{}".as_slice()),
            (
                &*format!("package/bin/{}", crate::detect::EXE_NAME),
                b"BINARY".as_slice(),
            ),
        ] {
            let mut header = tar::Header::new_gnu();
            header.set_size(body.len() as u64);
            header.set_mode(0o644);
            header.set_cksum();
            builder.append_data(&mut header, name, body).unwrap();
        }
        let tar_bytes = builder.into_inner().unwrap();
        let mut gz = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::fast());
        std::io::Write::write_all(&mut gz, &tar_bytes).unwrap();
        let tgz = gz.finish().unwrap();

        let dir = std::env::temp_dir().join(format!("noryxgui-test-{}", std::process::id()));
        let path = extract_binary(&tgz, &dir).unwrap();
        assert_eq!(std::fs::read(&path).unwrap(), b"BINARY");
        assert!(!dir.join("package.json").exists());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
