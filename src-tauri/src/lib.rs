mod assets;
mod claude;
mod detect;
mod discord;
mod guard;
mod install;
mod local;
mod market;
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

/// Opens a native file picker and copies the chosen file into an asset slot.
/// Returns the stored file name, or None if the user cancelled.
#[tauri::command]
async fn import_asset(app: AppHandle, slot: String) -> Result<Option<String>, String> {
    let (title, label, exts): (&str, &str, &[&str]) = match slot.as_str() {
        "background" => (
            "pickImage",
            "Image",
            &["png", "jpg", "jpeg", "webp", "gif", "avif", "bmp"],
        ),
        "font-ui" | "font-code" => ("pickFont", "Font", &["ttf", "otf", "woff", "woff2"]),
        _ => return Err("unknown slot".into()),
    };
    let Some(path) = guard::pick_file(&app, guard::text(title, &[]), Some((label, exts))).await
    else {
        return Ok(None);
    };
    assets::import(&config_dir(&app)?, &slot, &path.to_string_lossy()).map(Some)
}

#[tauri::command]
fn read_asset(app: AppHandle, file: String) -> Result<tauri::ipc::Response, String> {
    assets::read(&config_dir(&app)?, &file).map(tauri::ipc::Response::new)
}

#[tauri::command]
fn remove_asset(app: AppHandle, slot: String) -> Result<(), String> {
    assets::remove(&config_dir(&app)?, &slot)
}

#[tauri::command]
async fn search_skills(query: String) -> Result<Vec<market::SkillHit>, String> {
    market::search_skills(query).await
}

#[tauri::command]
async fn scan_skills(source: String) -> Result<market::RepoScan, String> {
    market::scan(source).await
}

/// Installs skills after the user confirms in a native dialog. Returns the installed folders,
/// or an empty list if they cancelled.
#[tauri::command]
async fn install_skills(
    app: AppHandle,
    request: market::InstallSkill,
) -> Result<Vec<String>, String> {
    let plan = market::plan(&request)?;
    let mut body = guard::text(
        "skillAddBody",
        &[
            ("skills", &plan.names.join(", ")),
            (
                "source",
                &format!("github.com/{}/{}", request.owner, request.repo),
            ),
            ("folder", &plan.root.to_string_lossy()),
        ],
    );
    if !plan.replaces.is_empty() {
        body.push_str("\n\n");
        body.push_str(&guard::text(
            "skillReplace",
            &[("names", &plan.replaces.join(", "))],
        ));
    }
    if !guard::confirm(
        &app,
        guard::text("skillAddTitle", &[]),
        body,
        guard::text("install", &[]),
    )
    .await
    {
        return Ok(Vec::new());
    }
    market::install(request).await
}

#[tauri::command]
fn removable_skills(paths: Vec<String>) -> Vec<bool> {
    paths.iter().map(|p| market::can_remove(p)).collect()
}

/// Deletes an installed skill after the user confirms. Returns false if they cancelled.
#[tauri::command]
async fn remove_skill(app: AppHandle, path: String) -> Result<bool, String> {
    if !market::can_remove(&path) {
        return Err("not-removable".into());
    }
    let folder = Path::new(&path)
        .parent()
        .map(Path::to_path_buf)
        .unwrap_or_default();
    let name = folder
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default();
    let body = guard::text(
        "skillRemoveBody",
        &[("name", &name), ("folder", &folder.to_string_lossy())],
    );
    if !guard::confirm(
        &app,
        guard::text("skillRemoveTitle", &[]),
        body,
        guard::text("remove", &[]),
    )
    .await
    {
        return Ok(false);
    }
    market::remove(&path).map(|_| true)
}

#[tauri::command]
async fn project_stack(project: String) -> Vec<String> {
    tokio::task::spawn_blocking(move || market::project_stack(&project))
        .await
        .unwrap_or_default()
}

#[tauri::command]
async fn search_plugins(query: String) -> Result<Vec<market::PluginHit>, String> {
    market::search_plugins(query).await
}

/// Adds or removes an OpenCode plugin after the user confirms in a native dialog.
/// Returns false if they cancelled.
#[tauri::command]
async fn plugin_command(
    app: AppHandle,
    trust: State<'_, guard::Trust>,
    executable: String,
    action: String,
    package: String,
) -> Result<bool, String> {
    if !market::valid_package(&package) || !matches!(action.as_str(), "add" | "remove") {
        return Err("bad-package".into());
    }
    if !guard::executable_allowed(&trust, Path::new(&executable), &managed_dir(&app)?) {
        return Err("OpenCode was not found".into());
    }
    let (title, body, ok) = if action == "add" {
        ("pluginAddTitle", "pluginAddBody", "install")
    } else {
        ("pluginRemoveTitle", "pluginRemoveBody", "remove")
    };
    let pkg = package.trim();
    let confirmed = guard::confirm(
        &app,
        guard::text(title, &[]),
        guard::text(body, &[("package", pkg)]),
        guard::text(ok, &[]),
    )
    .await;
    if !confirmed {
        return Ok(false);
    }
    market::plugin_command(&executable, &action, pkg)
        .await
        .map(|_| true)
}

/// Asks where to save an exported conversation (native dialog) and writes it there.
/// Only text formats are written. Returns false if the user cancelled.
#[tauri::command]
async fn save_export(
    app: AppHandle,
    kind: String,
    file_name: String,
    contents: String,
) -> Result<bool, String> {
    let (label, ext) = match kind.as_str() {
        "md" => ("Markdown", "md"),
        "html" => ("HTML", "html"),
        _ => return Err("unsupported file type".into()),
    };
    if contents.len() > 200 * 1024 * 1024 {
        return Err("too large".into());
    }
    let name: String = file_name
        .chars()
        .filter(|c| !c.is_control() && !r#"<>:"/\|?*"#.contains(*c))
        .take(100)
        .collect();
    let Some(mut path) =
        guard::save_file(&app, guard::text("saveExport", &[]), name, (label, &[ext])).await
    else {
        return Ok(false);
    };
    // Whatever was typed, the file keeps a text extension.
    let has_ext = path.extension().and_then(|e| e.to_str()).is_some_and(|e| {
        e.eq_ignore_ascii_case(ext) || (ext == "html" && e.eq_ignore_ascii_case("htm"))
    });
    if !has_ext {
        path.set_extension(ext);
    }
    std::fs::write(&path, contents).map_err(|e| e.to_string())?;
    Ok(true)
}

/// Ollama and LM Studio on this computer: running or not, and their models.
#[tauri::command]
async fn local_status() -> Result<local::LocalStatus, String> {
    local::status().await
}

#[tauri::command]
async fn start_ollama() -> Result<(), String> {
    local::start_ollama().await
}

/// Downloads an Ollama model; progress arrives as `ollama-pull` events.
#[tauri::command]
async fn ollama_pull(app: AppHandle, model: String) -> Result<(), String> {
    local::pull(app, model).await
}

#[tauri::command]
fn ollama_cancel_pull() {
    local::cancel_pull();
}

/// Saves Ollama's context window and restarts Ollama, after a native confirmation.
/// Returns false if cancelled.
#[tauri::command]
async fn ollama_set_context(app: AppHandle, tokens: u64) -> Result<bool, String> {
    if !local::CONTEXT_CHOICES.contains(&tokens) {
        return Err("bad-context".into());
    }
    let size = format!("{}K", tokens / 1024);
    let confirmed = guard::confirm(
        &app,
        guard::text("ctxTitle", &[]),
        guard::text("ctxBody", &[("size", &size)]),
        guard::text("apply", &[]),
    )
    .await;
    if !confirmed {
        return Ok(false);
    }
    local::set_context_length(tokens).await.map(|_| true)
}

/// Deletes an Ollama model after a native confirmation. Returns false if cancelled.
#[tauri::command]
async fn ollama_delete(app: AppHandle, model: String) -> Result<bool, String> {
    if !local::valid_model_name(&model) {
        return Err("bad-model".into());
    }
    let confirmed = guard::confirm(
        &app,
        guard::text("modelDeleteTitle", &[]),
        guard::text("modelDeleteBody", &[("model", model.trim())]),
        guard::text("remove", &[]),
    )
    .await;
    if !confirmed {
        return Ok(false);
    }
    local::delete(&model).await.map(|_| true)
}

/// Writes NoryxGUI's light agent: Build with only the skills in `keep`, for local models.
#[tauri::command]
fn write_light_agent(keep: Vec<String>) -> Result<(), String> {
    market::write_light_agent(&keep)
}

#[tauri::command]
fn remove_light_agent() -> Result<(), String> {
    market::remove_light_agent()
}

/// Forgets OpenCode programs the user approved earlier.
#[tauri::command]
fn forget_approvals(trust: State<'_, guard::Trust>) {
    trust.clear();
}

/// The app language, so native dialogs match it.
#[tauri::command]
fn set_dialog_language(lang: String) {
    guard::set_language(&lang);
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
    trust: State<'_, guard::Trust>,
    custom_path: Option<String>,
) -> Result<detect::DetectResult, String> {
    let managed = managed_dir(&app)?;
    // A custom path is only used if the user approved it in a native dialog.
    let mut rejected = None;
    let custom = custom_path.filter(|c| {
        let ok =
            c.trim().is_empty() || guard::executable_allowed(&trust, Path::new(c.trim()), &managed);
        if !ok {
            rejected = Some(c.clone());
        }
        ok
    });
    let mut result = detect::detect(custom, &managed).await;
    if let Some(c) = rejected {
        result
            .problems
            .push(format!("Not approved, choose it again in Settings: {c}"));
    }
    Ok(result)
}

async fn approved_installation(path: PathBuf) -> Result<detect::Installation, String> {
    let version = detect::probe(&path).await?;
    Ok(detect::Installation {
        path: path.to_string_lossy().into_owned(),
        supported: detect::is_supported(&version),
        version,
        source: "custom".into(),
    })
}

/// Uses a typed path as OpenCode. Paths outside the standard locations need a native confirmation.
#[tauri::command]
async fn check_opencode_path(
    app: AppHandle,
    trust: State<'_, guard::Trust>,
    path: String,
) -> Result<Option<detect::Installation>, String> {
    let p = PathBuf::from(path.trim());
    if !p.is_absolute() || !p.is_file() || !detect::has_valid_name(&p) {
        return Err(format!("{} is not an OpenCode executable", p.display()));
    }
    if !guard::executable_allowed(&trust, &p, &managed_dir(&app)?) {
        let body = guard::text("exeBody", &[("path", &p.to_string_lossy())]);
        if !guard::confirm(
            &app,
            guard::text("exeTitle", &[]),
            body,
            guard::text("use", &[]),
        )
        .await
        {
            return Ok(None);
        }
    }
    let inst = approved_installation(p.clone()).await?;
    trust.add(&p);
    Ok(Some(inst))
}

/// Lets the user pick the OpenCode program in a native dialog. A file chosen this way is approved.
#[tauri::command]
async fn pick_opencode_executable(
    app: AppHandle,
    trust: State<'_, guard::Trust>,
) -> Result<Option<detect::Installation>, String> {
    let exts: &[&str] = if cfg!(windows) { &["exe"] } else { &["*"] };
    let Some(p) =
        guard::pick_file(&app, guard::text("pickExe", &[]), Some(("OpenCode", exts))).await
    else {
        return Ok(None);
    };
    if !detect::has_valid_name(&p) {
        return Err(format!("{} is not an OpenCode executable", p.display()));
    }
    let inst = approved_installation(p.clone()).await?;
    trust.add(&p);
    Ok(Some(inst))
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
    trust: State<'_, guard::Trust>,
    executable: String,
    working_dir: Option<String>,
) -> Result<server::ServerInfo, String> {
    // Only a standard install or a program the user approved is ever started.
    if !guard::executable_allowed(&trust, Path::new(&executable), &managed_dir(&app)?) {
        return Err(
            "This OpenCode program is not approved. Choose it again in Settings → OpenCode.".into(),
        );
    }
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
        .setup(|app| {
            let dir = app.path().app_local_data_dir()?;
            app.manage(guard::Trust::load(dir.join("trusted-executables.json")));
            Ok(())
        })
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
            import_asset,
            read_asset,
            remove_asset,
            search_skills,
            scan_skills,
            install_skills,
            removable_skills,
            remove_skill,
            search_plugins,
            project_stack,
            save_export,
            set_dialog_language,
            forget_approvals,
            write_light_agent,
            remove_light_agent,
            local_status,
            start_ollama,
            ollama_pull,
            ollama_cancel_pull,
            ollama_delete,
            ollama_set_context,
            pick_opencode_executable,
            plugin_command,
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
