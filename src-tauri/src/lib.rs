mod claude;
mod detect;
mod discord;
mod install;
mod server;
mod settings;

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Emitter, Manager, RunEvent, State};

type Server<'a> = State<'a, Arc<server::ServerState>>;

/// Folder passed on the command line ("Open with NoryxGUI"), taken once by the UI.
#[derive(Default)]
struct LaunchPath(Mutex<Option<String>>);

/// Returns the first argument that names an existing folder, resolved against `cwd`.
/// Flags and anything that is not a directory are ignored.
fn folder_from_args(args: &[String], cwd: &Path) -> Option<String> {
    args.iter()
        .skip(1)
        .filter(|a| !a.starts_with('-'))
        .map(|a| {
            let p = PathBuf::from(a.trim_matches('"'));
            if p.is_absolute() {
                p
            } else {
                cwd.join(p)
            }
        })
        .find_map(|p| settings::validate_directory(&p.to_string_lossy()).ok())
}

fn focus_main(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
}

#[tauri::command]
fn discord_set(
    app: AppHandle,
    discord: State<'_, discord::DiscordState>,
    presence: discord::Presence,
) -> Result<(), String> {
    discord.set(&app, presence)
}

#[tauri::command]
fn discord_clear(discord: State<'_, discord::DiscordState>) {
    discord.clear();
}

#[tauri::command]
async fn claude_usage() -> Result<claude::ClaudeUsage, String> {
    claude::fetch().await
}

#[tauri::command]
fn take_launch_path(launch: State<'_, LaunchPath>) -> Option<String> {
    launch.0.lock().unwrap().take()
}

fn managed_dir(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app
        .path()
        .app_local_data_dir()
        .map_err(|e| e.to_string())?
        .join("opencode")
        .join("bin"))
}

fn config_dir(app: &AppHandle) -> Result<PathBuf, String> {
    app.path().app_config_dir().map_err(|e| e.to_string())
}

#[tauri::command]
async fn detect_opencode(
    app: AppHandle,
    custom_path: Option<String>,
) -> Result<detect::DetectResult, String> {
    Ok(detect::detect(custom_path, &managed_dir(&app)?).await)
}

#[tauri::command]
async fn check_opencode_path(path: String) -> Result<detect::Installation, String> {
    let p = PathBuf::from(path.trim());
    let version = detect::probe(&p).await?;
    Ok(detect::Installation {
        path: p.to_string_lossy().into_owned(),
        supported: detect::is_supported(&version),
        version,
        source: "custom".into(),
    })
}

#[tauri::command]
async fn latest_release() -> Result<install::ReleaseInfo, String> {
    install::latest().await
}

#[tauri::command]
async fn install_opencode(
    app: AppHandle,
    server: Server<'_>,
) -> Result<detect::Installation, String> {
    // A managed binary that is currently running cannot be replaced on Windows.
    if let Some(info) = server.info().await {
        if PathBuf::from(&info.executable).starts_with(managed_dir(&app)?) {
            server.stop().await;
        }
    }
    install::install(&app, &managed_dir(&app)?).await
}

#[tauri::command]
async fn start_server(
    app: AppHandle,
    server: Server<'_>,
    executable: String,
    working_dir: Option<String>,
) -> Result<server::ServerInfo, String> {
    server.inner().start(app, executable, working_dir).await
}

#[tauri::command]
async fn stop_server(server: Server<'_>) -> Result<(), String> {
    server.stop().await;
    Ok(())
}

#[tauri::command]
async fn server_status(server: Server<'_>) -> Result<Option<server::ServerInfo>, String> {
    Ok(server.info().await)
}

#[tauri::command]
fn server_logs(server: Server<'_>) -> Vec<String> {
    server.logs()
}

#[tauri::command]
fn load_settings(app: AppHandle) -> Result<serde_json::Value, String> {
    settings::load(&config_dir(&app)?)
}

#[tauri::command]
fn save_settings(app: AppHandle, value: serde_json::Value) -> Result<(), String> {
    settings::save(&config_dir(&app)?, &value)
}

#[tauri::command]
fn validate_directory(path: String) -> Result<String, String> {
    settings::validate_directory(&path)
}

#[tauri::command]
fn home_directory(app: AppHandle) -> Result<String, String> {
    app.path()
        .home_dir()
        .map(|p| p.to_string_lossy().into_owned())
        .map_err(|e| e.to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let server_state = Arc::new(server::ServerState::default());
    let exit_state = Arc::clone(&server_state);

    let args: Vec<String> = std::env::args().collect();
    let cwd = std::env::current_dir().unwrap_or_default();
    let launch = LaunchPath(Mutex::new(folder_from_args(&args, &cwd)));

    tauri::Builder::default()
        // Must be registered first: a second launch (e.g. "Open with NoryxGUI" while the
        // app is already open) hands its folder to this window and exits.
        .plugin(tauri_plugin_single_instance::init(|app, argv, cwd| {
            if let Some(path) = folder_from_args(&argv, Path::new(&cwd)) {
                let _ = app.emit("open-path", path);
            }
            focus_main(app);
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .manage(server_state)
        .manage(launch)
        .manage(discord::DiscordState::default())
        .invoke_handler(tauri::generate_handler![
            detect_opencode,
            check_opencode_path,
            latest_release,
            install_opencode,
            start_server,
            stop_server,
            server_status,
            server_logs,
            load_settings,
            save_settings,
            validate_directory,
            home_directory,
            take_launch_path,
            discord_set,
            discord_clear,
            claude_usage,
        ])
        .build(tauri::generate_context!())
        .expect("error while building NoryxGUI")
        .run(move |app, event| {
            if let RunEvent::Exit = event {
                exit_state.kill_blocking();
                app.state::<discord::DiscordState>().shutdown();
            }
        });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn picks_the_folder_argument() {
        let dir = std::env::temp_dir();
        let args = vec![
            "noryxgui.exe".to_string(),
            "--flag".to_string(),
            "does-not-exist-123".to_string(),
            dir.to_string_lossy().into_owned(),
        ];
        let found = folder_from_args(&args, Path::new("C:\\")).expect("folder");
        assert_eq!(
            PathBuf::from(found).canonicalize().unwrap(),
            dir.canonicalize().unwrap()
        );
    }

    #[test]
    fn ignores_missing_or_file_arguments() {
        let exe = std::env::current_exe().unwrap();
        let args = vec!["app".to_string(), exe.to_string_lossy().into_owned()];
        assert!(folder_from_args(&args, Path::new(".")).is_none());
        assert!(folder_from_args(&["app".to_string()], Path::new(".")).is_none());
    }
}
