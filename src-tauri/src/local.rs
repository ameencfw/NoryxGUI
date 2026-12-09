//! Local model runtimes: Ollama and LM Studio on this computer.
//!
//! OpenCode finds models from these runtimes on its own (no account, works offline).
//! This module shows their status, lists models with what they can do, downloads Ollama
//! models with progress, and starts Ollama if it is installed but not running.
//! Every request goes to 127.0.0.1 only.

use std::path::PathBuf;
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use futures_util::future::join_all;
use futures_util::StreamExt;
use serde::Serialize;
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter};

const OLLAMA: &str = "http://127.0.0.1:11434";
const LMSTUDIO: &str = "http://127.0.0.1:1234";

/// Set by `cancel_pull` to stop a download in progress.
static CANCEL_PULL: AtomicBool = AtomicBool::new(false);
static PULLING: AtomicBool = AtomicBool::new(false);

fn client(timeout: Duration) -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .user_agent(concat!("NoryxGUI/", env!("CARGO_PKG_VERSION")))
        .timeout(timeout)
        // Local runtimes only; never follow a redirect elsewhere.
        .redirect(reqwest::redirect::Policy::none())
        .no_proxy()
        .build()
        .map_err(|e| e.to_string())
}

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct LocalModel {
    /// Name as the runtime knows it, e.g. "qwen3:8b".
    pub name: String,
    pub size: u64,
    pub parameters: Option<String>,
    pub quantization: Option<String>,
    pub family: Option<String>,
    /// e.g. "completion", "tools", "vision", "thinking". Empty when unknown.
    pub capabilities: Vec<String>,
    pub context: Option<u64>,
}

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct Runtime {
    /// The server answers on its default port.
    pub running: bool,
    /// The program is on this computer (only checked for Ollama).
    pub installed: bool,
    pub version: Option<String>,
    pub models: Vec<LocalModel>,
    /// OLLAMA_CONTEXT_LENGTH saved for this user (Ollama only). None = Ollama's default.
    pub context_setting: Option<u64>,
    /// Context window of the model Ollama has loaded right now, if any.
    pub loaded_context: Option<u64>,
}

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct LocalStatus {
    pub ollama: Runtime,
    pub lmstudio: Runtime,
}

/// Where the Ollama program usually is.
fn ollama_executable() -> Option<PathBuf> {
    let name = if cfg!(windows) {
        "ollama.exe"
    } else {
        "ollama"
    };
    let mut candidates: Vec<PathBuf> = Vec::new();
    #[cfg(windows)]
    if let Some(local) = std::env::var_os("LOCALAPPDATA") {
        candidates.push(PathBuf::from(local).join(r"Programs\Ollama").join(name));
    }
    #[cfg(target_os = "macos")]
    candidates.push(PathBuf::from(
        "/Applications/Ollama.app/Contents/Resources/ollama",
    ));
    #[cfg(not(windows))]
    for dir in ["/usr/local/bin", "/usr/bin", "/opt/homebrew/bin"] {
        candidates.push(PathBuf::from(dir).join(name));
    }
    if let Some(path) = std::env::var_os("PATH") {
        candidates.extend(std::env::split_paths(&path).map(|d| d.join(name)));
    }
    candidates.into_iter().find(|p| p.is_file())
}

fn str_field(v: &Value, key: &str) -> Option<String> {
    v.get(key)
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
}

async fn ollama_status(http: &reqwest::Client) -> Runtime {
    let mut rt = Runtime {
        installed: ollama_executable().is_some(),
        context_setting: saved_context_length(),
        ..Default::default()
    };
    let Ok(res) = http.get(format!("{OLLAMA}/api/version")).send().await else {
        return rt;
    };
    if !res.status().is_success() {
        return rt;
    }
    rt.running = true;
    rt.installed = true;
    rt.version = res
        .json::<Value>()
        .await
        .ok()
        .and_then(|v| str_field(&v, "version"));

    rt.loaded_context = match http.get(format!("{OLLAMA}/api/ps")).send().await {
        Ok(r) => r.json::<Value>().await.ok().and_then(|v| {
            v["models"]
                .as_array()?
                .iter()
                .filter_map(|m| m["context_length"].as_u64())
                .max()
        }),
        Err(_) => None,
    };

    let tags: Value = match http.get(format!("{OLLAMA}/api/tags")).send().await {
        Ok(r) => r.json().await.unwrap_or(Value::Null),
        Err(_) => Value::Null,
    };
    let mut models: Vec<LocalModel> = tags["models"]
        .as_array()
        .map(|list| {
            list.iter()
                .filter_map(|m| {
                    let d = &m["details"];
                    Some(LocalModel {
                        name: str_field(m, "name").or_else(|| str_field(m, "model"))?,
                        size: m["size"].as_u64().unwrap_or(0),
                        parameters: str_field(d, "parameter_size"),
                        quantization: str_field(d, "quantization_level"),
                        family: str_field(d, "family"),
                        ..Default::default()
                    })
                })
                .collect()
        })
        .unwrap_or_default();

    // What each model can do (tools matter most: OpenCode needs them to edit files).
    let shows = models.iter().take(40).map(|m| {
        let http = http.clone();
        let name = m.name.clone();
        async move {
            let v: Value = http
                .post(format!("{OLLAMA}/api/show"))
                .json(&json!({ "model": name }))
                .send()
                .await
                .ok()?
                .json()
                .await
                .ok()?;
            let caps: Vec<String> = v["capabilities"]
                .as_array()
                .map(|a| {
                    a.iter()
                        .filter_map(|c| c.as_str().map(str::to_string))
                        .collect()
                })
                .unwrap_or_default();
            let context = v["model_info"].as_object().and_then(|info| {
                info.iter()
                    .find(|(k, _)| k.ends_with(".context_length"))
                    .and_then(|(_, v)| v.as_u64())
            });
            Some((caps, context))
        }
    });
    let details = join_all(shows).await;
    for (m, d) in models.iter_mut().zip(details) {
        if let Some((caps, context)) = d {
            m.capabilities = caps;
            m.context = context;
        }
    }
    // Models that can't chat (embeddings) are hidden, as OpenCode hides them too.
    models
        .retain(|m| m.capabilities.is_empty() || m.capabilities.iter().any(|c| c == "completion"));
    models.sort_by(|a, b| a.name.cmp(&b.name));
    rt.models = models;
    rt
}

async fn lmstudio_status(http: &reqwest::Client) -> Runtime {
    let mut rt = Runtime::default();
    let Ok(res) = http.get(format!("{LMSTUDIO}/v1/models")).send().await else {
        return rt;
    };
    if !res.status().is_success() {
        return rt;
    }
    rt.running = true;
    rt.installed = true;
    let v: Value = res.json().await.unwrap_or(Value::Null);
    rt.models = v["data"]
        .as_array()
        .map(|list| {
            list.iter()
                .filter_map(|m| str_field(m, "id"))
                .filter(|id| !id.contains("embed"))
                .map(|name| LocalModel {
                    name,
                    ..Default::default()
                })
                .collect()
        })
        .unwrap_or_default();
    rt
}

pub async fn status() -> Result<LocalStatus, String> {
    let http = client(Duration::from_secs(4))?;
    let (ollama, lmstudio) = tokio::join!(ollama_status(&http), lmstudio_status(&http));
    Ok(LocalStatus { ollama, lmstudio })
}

/// The program that starts Ollama the way the user normally would, so its own settings
/// (models folder, context length, network access) apply. On Windows and macOS that is
/// the Ollama app, which runs the server itself; elsewhere it's `ollama serve`.
fn ollama_launcher() -> Option<(PathBuf, Vec<&'static str>)> {
    let exe = ollama_executable()?;
    #[cfg(windows)]
    if let Some(app) = exe
        .parent()
        .map(|d| d.join("ollama app.exe"))
        .filter(|p| p.is_file())
    {
        return Some((app, vec![]));
    }
    #[cfg(target_os = "macos")]
    if PathBuf::from("/Applications/Ollama.app").is_dir() {
        return Some((PathBuf::from("/usr/bin/open"), vec!["-g", "-a", "Ollama"]));
    }
    Some((exe, vec!["serve"]))
}

/// The models folder the Ollama app last used, read from its server log
/// ("server config" line). The app keeps this setting itself, so a plain
/// `ollama serve` wouldn't know it.
fn models_dir_from_logs() -> Option<String> {
    let dir = if cfg!(windows) {
        PathBuf::from(std::env::var_os("LOCALAPPDATA")?).join("Ollama")
    } else {
        PathBuf::from(std::env::var_os("HOME")?)
            .join(".ollama")
            .join("logs")
    };
    let mut logs: Vec<_> = std::fs::read_dir(&dir)
        .ok()?
        .flatten()
        .filter(|e| e.file_name().to_string_lossy().starts_with("server"))
        .filter_map(|e| Some((e.metadata().ok()?.modified().ok()?, e.path())))
        .collect();
    logs.sort_by_key(|l| std::cmp::Reverse(l.0));
    logs.iter()
        .find_map(|(_, path)| models_dir_in_log(&std::fs::read_to_string(path).ok()?))
}

/// The value of OLLAMA_MODELS in the last "server config" line of a log.
pub fn models_dir_in_log(log: &str) -> Option<String> {
    let line = log.lines().rev().find(|l| l.contains("server config"))?;
    let rest = &line[line.find("OLLAMA_MODELS:")? + "OLLAMA_MODELS:".len()..];
    // Values are separated by " OLLAMA_" (paths can contain spaces).
    let end = rest.find(" OLLAMA_").unwrap_or(rest.len());
    let value = rest[..end].trim().replace("\\\\", "\\");
    (!value.is_empty()).then_some(value)
}

async fn wait_for_server(http: &reqwest::Client, tries: u32) -> bool {
    for _ in 0..tries {
        tokio::time::sleep(Duration::from_millis(250)).await;
        if http
            .get(format!("{OLLAMA}/api/version"))
            .send()
            .await
            .is_ok()
        {
            return true;
        }
    }
    false
}

fn spawn_hidden(
    program: &std::path::Path,
    args: &[&str],
    models: Option<&str>,
) -> Result<(), String> {
    let mut cmd = tokio::process::Command::new(program);
    cmd.args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    if let Some(dir) = models {
        cmd.env("OLLAMA_MODELS", dir);
    }
    // NoryxGUI may have started before the setting was saved, so pass it explicitly.
    if let Some(ctx) = saved_context_length() {
        cmd.env("OLLAMA_CONTEXT_LENGTH", ctx.to_string());
    }
    crate::detect::hide_window(&mut cmd);
    // Ollama keeps running after NoryxGUI closes, like when started from its own app.
    cmd.spawn().map(|_| ()).map_err(|e| e.to_string())
}

/// Starts Ollama in the background if it is installed and not running.
pub async fn start_ollama() -> Result<(), String> {
    let http = client(Duration::from_secs(2))?;
    if http
        .get(format!("{OLLAMA}/api/version"))
        .send()
        .await
        .is_ok()
    {
        return Ok(());
    }
    let (program, args) = ollama_launcher().ok_or("not-installed")?;
    spawn_hidden(&program, &args, None)?;
    if wait_for_server(&http, 40).await {
        return Ok(());
    }
    // The app can be open with its server stopped (it doesn't restart it). Start the
    // server directly, with the models folder the app uses.
    let exe = ollama_executable().ok_or("not-installed")?;
    if exe != program {
        spawn_hidden(&exe, &["serve"], models_dir_from_logs().as_deref())?;
        if wait_for_server(&http, 60).await {
            return Ok(());
        }
    }
    Err("Ollama did not start".into())
}

/// Context windows the settings offer (tokens).
pub const CONTEXT_CHOICES: [u64; 5] = [8192, 16384, 32768, 65536, 131072];

/// OLLAMA_CONTEXT_LENGTH saved for this user. On Windows it's read from the registry, so
/// a value saved after NoryxGUI started is still seen.
#[cfg(windows)]
pub fn saved_context_length() -> Option<u64> {
    let out = std::process::Command::new("reg")
        .args(["query", r"HKCU\Environment", "/v", "OLLAMA_CONTEXT_LENGTH"])
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .creation_flags_hidden()
        .output()
        .ok()?;
    String::from_utf8_lossy(&out.stdout)
        .lines()
        .find(|l| l.contains("OLLAMA_CONTEXT_LENGTH"))?
        .split_whitespace()
        .last()?
        .parse::<u64>()
        .ok()
        .filter(|v| *v > 0)
}

/// OLLAMA_CONTEXT_LENGTH from the environment.
#[cfg(not(windows))]
pub fn saved_context_length() -> Option<u64> {
    std::env::var("OLLAMA_CONTEXT_LENGTH")
        .ok()?
        .parse::<u64>()
        .ok()
        .filter(|v| *v > 0)
}

/// Hides the console window of helper commands on Windows.
trait HiddenWindow {
    fn creation_flags_hidden(&mut self) -> &mut Self;
}

impl HiddenWindow for std::process::Command {
    fn creation_flags_hidden(&mut self) -> &mut Self {
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            self.creation_flags(0x0800_0000);
        }
        self
    }
}

/// Saves OLLAMA_CONTEXT_LENGTH for this user and restarts Ollama so it takes effect.
/// The caller confirms with the user first.
pub async fn set_context_length(tokens: u64) -> Result<(), String> {
    if !CONTEXT_CHOICES.contains(&tokens) {
        return Err("bad-context".into());
    }
    #[cfg(windows)]
    {
        // setx saves it for the user and tells running programs (Explorer) about it.
        let status = std::process::Command::new("setx")
            .args(["OLLAMA_CONTEXT_LENGTH", &tokens.to_string()])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .creation_flags_hidden()
            .status()
            .map_err(|e| e.to_string())?;
        if !status.success() {
            return Err("could not save the setting".into());
        }
    }
    #[cfg(not(windows))]
    std::env::set_var("OLLAMA_CONTEXT_LENGTH", tokens.to_string());

    restart_ollama().await
}

/// Stops Ollama (app and server) and starts it again with the saved settings.
async fn restart_ollama() -> Result<(), String> {
    #[cfg(windows)]
    for image in ["ollama app.exe", "ollama.exe"] {
        let _ = std::process::Command::new("taskkill")
            .args(["/F", "/IM", image])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .creation_flags_hidden()
            .status();
    }
    #[cfg(not(windows))]
    {
        let _ = std::process::Command::new("pkill")
            .args(["-f", "ollama serve"])
            .status();
        #[cfg(target_os = "macos")]
        let _ = std::process::Command::new("pkill")
            .args(["-x", "Ollama"])
            .status();
    }
    // Give the port a moment to close.
    let http = client(Duration::from_secs(2))?;
    for _ in 0..20 {
        if http
            .get(format!("{OLLAMA}/api/version"))
            .send()
            .await
            .is_err()
        {
            break;
        }
        tokio::time::sleep(Duration::from_millis(250)).await;
    }
    start_ollama().await
}

/// An Ollama model name: "qwen3:8b", "hf.co/org/model:Q4_K_M", "library/llama3.2".
pub fn valid_model_name(name: &str) -> bool {
    let n = name.trim();
    !n.is_empty()
        && n.len() <= 200
        && !n.contains("..")
        && !n.starts_with(['-', '/', '.'])
        && n.chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-' | ':' | '/'))
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct PullProgress {
    model: String,
    status: String,
    completed: u64,
    total: u64,
}

/// Downloads an Ollama model, emitting `ollama-pull` progress events.
pub async fn pull(app: AppHandle, model: String) -> Result<(), String> {
    let model = model.trim().to_string();
    if !valid_model_name(&model) {
        return Err("bad-model".into());
    }
    if PULLING.swap(true, Ordering::SeqCst) {
        return Err("busy".into());
    }
    CANCEL_PULL.store(false, Ordering::SeqCst);
    let result = async {
        // No overall timeout: big models take a long time. Each chunk must keep arriving.
        let http = reqwest::Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .no_proxy()
            .read_timeout(Duration::from_secs(120))
            .build()
            .map_err(|e| e.to_string())?;
        let res = http
            .post(format!("{OLLAMA}/api/pull"))
            .json(&json!({ "model": model, "stream": true }))
            .send()
            .await
            .map_err(|_| "not-running".to_string())?;
        if !res.status().is_success() {
            return Err(format!("http:{}", res.status().as_u16()));
        }
        let mut stream = res.bytes_stream();
        let mut buf = Vec::new();
        let mut last_emit = std::time::Instant::now() - Duration::from_secs(1);
        while let Some(chunk) = stream.next().await {
            if CANCEL_PULL.load(Ordering::SeqCst) {
                return Err("cancelled".into());
            }
            buf.extend_from_slice(&chunk.map_err(|e| e.to_string())?);
            while let Some(pos) = buf.iter().position(|b| *b == b'\n') {
                let line: Vec<u8> = buf.drain(..=pos).collect();
                let Ok(v) = serde_json::from_slice::<Value>(&line) else {
                    continue;
                };
                if let Some(err) = str_field(&v, "error") {
                    return Err(err);
                }
                let status = str_field(&v, "status").unwrap_or_default();
                let done = status == "success";
                if done || last_emit.elapsed() >= Duration::from_millis(250) {
                    last_emit = std::time::Instant::now();
                    let _ = app.emit(
                        "ollama-pull",
                        PullProgress {
                            model: model.clone(),
                            status,
                            completed: v["completed"].as_u64().unwrap_or(0),
                            total: v["total"].as_u64().unwrap_or(0),
                        },
                    );
                }
                if done {
                    return Ok(());
                }
            }
        }
        Err("interrupted".into())
    }
    .await;
    PULLING.store(false, Ordering::SeqCst);
    result
}

pub fn cancel_pull() {
    CANCEL_PULL.store(true, Ordering::SeqCst);
}

/// Deletes an Ollama model. The caller confirms with the user first.
pub async fn delete(model: &str) -> Result<(), String> {
    if !valid_model_name(model) {
        return Err("bad-model".into());
    }
    let res = client(Duration::from_secs(30))?
        .delete(format!("{OLLAMA}/api/delete"))
        .json(&json!({ "model": model.trim() }))
        .send()
        .await
        .map_err(|_| "not-running".to_string())?;
    if res.status().is_success() {
        Ok(())
    } else {
        Err(format!("http:{}", res.status().as_u16()))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_models_folder_from_log() {
        let log = r#"time=x level=INFO msg="server config" env="map[OLLAMA_MAX_QUEUE:512 OLLAMA_MODELS:D:\\ollama\\my models OLLAMA_NOHISTORY:false]""#;
        assert_eq!(
            models_dir_in_log(log).as_deref(),
            Some(r"D:\ollama\my models")
        );
        assert_eq!(models_dir_in_log("no config here"), None);
    }

    #[test]
    fn checks_model_names() {
        for ok in [
            "qwen3:8b",
            "llama3.2",
            "hf.co/bartowski/Qwen-GGUF:Q4_K_M",
            "qwen2.5-coder:1.5b",
        ] {
            assert!(valid_model_name(ok), "{ok}");
        }
        for bad in [
            "",
            "../x",
            "-rf",
            "a b",
            "a;b",
            "/etc/passwd",
            "a\"b",
            &"x".repeat(201),
        ] {
            assert!(!valid_model_name(bad), "{bad}");
        }
    }
}

/// Talks to a real Ollama. Run with: cargo test live_ollama -- --ignored --nocapture
#[cfg(test)]
mod live {
    use super::*;

    #[tokio::test]
    #[ignore]
    async fn live_ollama() {
        let before = status().await.unwrap();
        println!(
            "before: installed={} running={}",
            before.ollama.installed, before.ollama.running
        );
        start_ollama().await.unwrap();
        let after = status().await.unwrap();
        println!(
            "after: running={} version={:?}",
            after.ollama.running, after.ollama.version
        );
        for m in &after.ollama.models {
            println!(
                "  {} {:?} caps={:?} ctx={:?}",
                m.name, m.parameters, m.capabilities, m.context
            );
        }
        assert!(after.ollama.running);
    }
}
