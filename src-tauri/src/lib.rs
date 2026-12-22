mod assets;
mod backup_store;
mod claude;
mod cloud;
mod detect;
mod discord;
mod git;
mod guard;
mod install;
mod local;
mod lsp;
mod market;
mod remote;
mod search;
mod server;
mod settings;
mod terminal;
mod workspace;
mod worktree;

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

/// Set while the main window waits for the IDE window to close first (it may ask about
/// unsaved files, and the user can cancel).
static CLOSING_MAIN: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

/// Opens the code editor in its own window, or brings it to the front.
/// Must be async: creating a window from a synchronous command deadlocks on Windows
/// (the command would block the thread that has to create the window).
#[tauri::command]
async fn open_ide(app: AppHandle) -> Result<(), String> {
    if let Some(w) = app.get_webview_window("ide") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
        return Ok(());
    }
    tauri::WebviewWindowBuilder::new(&app, "ide", tauri::WebviewUrl::App("index.html".into()))
        .title("NoryxGUI IDE")
        .inner_size(1280.0, 820.0)
        .min_inner_size(640.0, 420.0)
        .center()
        // Lets the file tree use drag and drop to move files.
        .disable_drag_drop_handler()
        // Edge's own shortcuts (Ctrl+J downloads, Ctrl+H history, F5 reload...) are off,
        // so the IDE's shortcuts work. Copy, paste and undo still work.
        .browser_accelerator_keys(false)
        // Shown by the page once its first frame is ready (no white flash).
        .visible(false)
        .build()
        .map_err(|e| e.to_string())?;
    show_later(app, "ide");
    Ok(())
}

/// The IDE sends code to the chat in the main window and brings it forward.
#[tauri::command]
fn focus_main_window(app: AppHandle) {
    focus_main(&app);
}

/// The user chose to keep the IDE open, so the main window stays open too.
#[tauri::command]
fn ide_close_cancelled() {
    CLOSING_MAIN.store(false, std::sync::atomic::Ordering::SeqCst);
}

#[tauri::command]
fn term_shells() -> Vec<terminal::Shell> {
    terminal::shells()
}

/// Starts a shell in the project folder. `shell` is an id from `term_shells`.
#[tauri::command]
async fn term_spawn(
    terms: State<'_, terminal::Terminals>,
    remotes: State<'_, remote::Remotes>,
    root: String,
    shell: String,
    cols: u16,
    rows: u16,
    on_event: tauri::ipc::Channel<terminal::TermEvent>,
) -> Result<u32, String> {
    // In a remote project the terminal is a shell on the server.
    if remote::is_remote(&root) {
        return remotes.shell(&root, cols, rows, on_event).await;
    }
    terms.spawn(&root, &shell, cols, rows, on_event)
}

#[tauri::command]
async fn term_write(
    terms: State<'_, terminal::Terminals>,
    remotes: State<'_, remote::Remotes>,
    id: u32,
    data: String,
) -> Result<(), String> {
    if id >= remote::TERM_BASE {
        return remotes.term_write(id, &data).await;
    }
    terms.write(id, &data)
}

#[tauri::command]
async fn term_resize(
    terms: State<'_, terminal::Terminals>,
    remotes: State<'_, remote::Remotes>,
    id: u32,
    cols: u16,
    rows: u16,
) -> Result<(), String> {
    if id >= remote::TERM_BASE {
        return remotes.term_resize(id, cols, rows).await;
    }
    terms.resize(id, cols, rows)
}

#[tauri::command]
async fn term_kill(terms: State<'_, terminal::Terminals>, remotes: State<'_, remote::Remotes>, id: u32) -> Result<(), String> {
    if id >= remote::TERM_BASE {
        remotes.term_kill(id).await;
    } else {
        terms.kill(id);
    }
    Ok(())
}

/// Connects to a server over SSH. The page shows the server's fingerprint the first
/// time (`Unknown`) and calls again with `trust` set when the user agrees.
#[tauri::command]
async fn remote_connect(
    app: AppHandle,
    remotes: State<'_, remote::Remotes>,
    args: remote::ConnectArgs,
) -> Result<remote::ConnectResult, String> {
    let dir = app.path().app_local_data_dir().map_err(|e| e.to_string())?;
    remotes.connect(&dir, args).await
}

#[tauri::command]
async fn remote_disconnect(remotes: State<'_, remote::Remotes>, id: String) -> Result<(), String> {
    remotes.disconnect(&id).await;
    Ok(())
}

/// Copies files the user picked on this computer into a folder of the remote project.
#[tauri::command]
async fn remote_upload(
    remotes: State<'_, remote::Remotes>,
    root: String,
    dir: String,
    sources: Vec<String>,
) -> Result<Vec<String>, String> {
    remotes.upload(&root, &dir, &sources).await
}

/// Copies a file from the remote project to the path the user picked.
#[tauri::command]
async fn remote_download(remotes: State<'_, remote::Remotes>, root: String, rel: String, dest: String) -> Result<(), String> {
    remotes.download(&root, &rel, &dest).await
}

#[tauri::command]
async fn ws_search(
    remotes: State<'_, remote::Remotes>,
    root: String,
    query: search::Query,
) -> Result<search::Results, String> {
    if remote::is_remote(&root) {
        return remotes.search(&root, &query).await;
    }
    tauri::async_runtime::spawn_blocking(move || search::search(&root, &query))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn git_status(root: String) -> Result<Vec<git::Status>, String> {
    tauri::async_runtime::spawn_blocking(move || git::status(&root))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn git_head(root: String, rel: String) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || git::head(&root, &rel))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn git_changes(root: String) -> Result<git::Changes, String> {
    tauri::async_runtime::spawn_blocking(move || git::changes(&root))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn git_stage(root: String, paths: Vec<String>) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || git::stage(&root, &paths))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn git_unstage(root: String, paths: Vec<String>) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || git::unstage(&root, &paths))
        .await
        .map_err(|e| e.to_string())?
}

/// Throws away changes; the page asks the user first. New files go to the Recycle Bin.
#[tauri::command]
async fn git_discard(root: String, paths: Vec<String>, untracked: Vec<String>) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || git::discard(&root, &paths, &untracked))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn git_sync_status(root: String) -> Result<git::Sync, String> {
    tauri::async_runtime::spawn_blocking(move || git::sync_status(&root))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn git_fetch(root: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || git::fetch(&root))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn git_push(root: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || git::push(&root))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn git_pull(root: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || git::pull(&root))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn git_log(root: String, skip: u32, limit: u32) -> Result<Vec<git::Commit>, String> {
    tauri::async_runtime::spawn_blocking(move || git::log(&root, skip, limit))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn git_commit_files(root: String, rev: String) -> Result<Vec<git::CommitFile>, String> {
    tauri::async_runtime::spawn_blocking(move || git::commit_files(&root, &rev))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn git_show_at(root: String, rev: String, rel: String) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || git::show_at(&root, &rev, &rel))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn git_blame(root: String, rel: String, line: u32) -> Result<Option<git::Blame>, String> {
    tauri::async_runtime::spawn_blocking(move || git::blame(&root, &rel, line))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn git_branches(root: String) -> Result<Vec<git::Branch>, String> {
    tauri::async_runtime::spawn_blocking(move || git::branches(&root))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn git_switch_branch(root: String, name: String, remote: bool) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || git::switch_branch(&root, &name, remote))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn git_create_branch(root: String, name: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || git::create_branch(&root, &name))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn git_merge_state(root: String) -> Result<git::MergeState, String> {
    tauri::async_runtime::spawn_blocking(move || git::merge_state(&root)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn git_merge_abort(root: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || git::merge_abort(&root)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn git_merge_continue(root: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || git::merge_continue(&root)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn git_take_side(root: String, paths: Vec<String>, side: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || git::take_side(&root, &paths, &side)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn git_stash_list(root: String) -> Result<Vec<git::Stash>, String> {
    tauri::async_runtime::spawn_blocking(move || git::stash_list(&root)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn git_stash_push(root: String, message: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || git::stash_push(&root, &message)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn git_stash_apply(root: String, index: u32, pop: bool) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || git::stash_apply(&root, index, pop)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn git_stash_drop(root: String, index: u32) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || git::stash_drop(&root, index)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn git_commit(root: String, message: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || git::commit(&root, &message))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn task_list(root: String) -> Result<worktree::Tasks, String> {
    tauri::async_runtime::spawn_blocking(move || worktree::list(&root))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn task_create(root: String, name: String) -> Result<worktree::Task, String> {
    tauri::async_runtime::spawn_blocking(move || worktree::create(&root, &name))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn task_finish(root: String, name: String, merge: bool, message: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || worktree::finish(&root, &name, merge, &message))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn git_diff(root: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || git::diff(&root, 30_000))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn git_index(root: String, rel: String) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || git::index_text(&root, &rel))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn lsp_servers(root: String) -> Result<Vec<lsp::Server>, String> {
    tauri::async_runtime::spawn_blocking(move || lsp::servers(&root))
        .await
        .map_err(|e| e.to_string())?
}

/// Starts a language server from the fixed list (`server` is its id) in the project folder.
#[tauri::command]
async fn lsp_start(
    servers: State<'_, lsp::Servers>,
    root: String,
    server: String,
    on_event: tauri::ipc::Channel<lsp::LspEvent>,
) -> Result<u32, String> {
    servers.start(&root, &server, on_event)
}

#[tauri::command]
fn lsp_send(servers: State<'_, lsp::Servers>, id: u32, json: String) -> Result<(), String> {
    servers.send(id, &json)
}

#[tauri::command]
fn lsp_stop(servers: State<'_, lsp::Servers>, id: u32) {
    servers.stop(id);
}

/// Asks WebView2 to give memory back while a window is minimized, and to work normally
/// again when it's shown. Pages keep running; their caches are trimmed.
#[cfg(windows)]
fn webview_memory(app: &AppHandle, label: &str, low: bool) {
    use webview2_com::Microsoft::Web::WebView2::Win32::{
        ICoreWebView2_19, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW,
        COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL,
    };
    use windows_core::Interface;
    let Some(win) = app.get_webview_window(label) else {
        return;
    };
    let _ = win.with_webview(move |w| {
        // SAFETY: called on the UI thread with the live controller Tauri hands us.
        unsafe {
            let Ok(core) = w.controller().CoreWebView2() else {
                return;
            };
            // Older WebView2 runtimes don't have this; nothing changes then.
            if let Ok(core) = core.cast::<ICoreWebView2_19>() {
                let level = if low {
                    COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW
                } else {
                    COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL
                };
                let _ = core.SetMemoryUsageTargetLevel(level);
            }
        }
    });
}

#[cfg(not(windows))]
fn webview_memory(_app: &AppHandle, _label: &str, _low: bool) {}

/// Windows start hidden and the page shows itself after its first frame. If that never
/// happens (a script error, a very slow start), show the window anyway.
fn show_later(app: AppHandle, label: &'static str) {
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_secs(4));
        if let Some(w) = app.get_webview_window(label) {
            if !w.is_visible().unwrap_or(true) {
                let _ = w.show();
            }
        }
    });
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
        "background" | "ide-background" => (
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
// ── Code editor: files inside the open project ──

#[tauri::command]
async fn ws_list(remotes: State<'_, remote::Remotes>, root: String, rel: String) -> Result<Vec<workspace::Entry>, String> {
    if remote::is_remote(&root) {
        return remotes.list(&root, &rel).await;
    }
    tauri::async_runtime::spawn_blocking(move || workspace::list(&root, &rel))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn ws_read(remotes: State<'_, remote::Remotes>, root: String, rel: String) -> Result<workspace::FileContent, String> {
    if remote::is_remote(&root) {
        return remotes.read(&root, &rel).await;
    }
    tauri::async_runtime::spawn_blocking(move || workspace::read(&root, &rel))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn ws_write(
    remotes: State<'_, remote::Remotes>,
    root: String,
    rel: String,
    text: String,
    expected: Option<u64>,
    crlf: bool,
    bom: bool,
) -> Result<u64, String> {
    if remote::is_remote(&root) {
        return remotes.write(&root, &rel, &text, expected, crlf, bom).await;
    }
    tauri::async_runtime::spawn_blocking(move || {
        workspace::write(&root, &rel, &text, expected, crlf, bom)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn ws_create(remotes: State<'_, remote::Remotes>, root: String, rel: String, dir: bool) -> Result<(), String> {
    if remote::is_remote(&root) {
        return remotes.create(&root, &rel, dir).await;
    }
    workspace::create(&root, &rel, dir)
}

#[tauri::command]
async fn ws_rename(remotes: State<'_, remote::Remotes>, root: String, from: String, to: String) -> Result<(), String> {
    if remote::is_remote(&root) {
        return remotes.rename(&root, &from, &to).await;
    }
    workspace::rename(&root, &from, &to)
}

#[tauri::command]
async fn ws_delete(remotes: State<'_, remote::Remotes>, root: String, rel: String) -> Result<(), String> {
    if remote::is_remote(&root) {
        return remotes.delete(&root, &rel).await;
    }
    tauri::async_runtime::spawn_blocking(move || workspace::delete(&root, &rel))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn ws_files(remotes: State<'_, remote::Remotes>, root: String) -> Result<Vec<String>, String> {
    if remote::is_remote(&root) {
        return remotes.files(&root).await;
    }
    tauri::async_runtime::spawn_blocking(move || workspace::files(&root))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
fn ws_reveal(root: String, rel: String) -> Result<(), String> {
    if remote::is_remote(&root) {
        return Err("remote".into());
    }
    workspace::reveal(&root, &rel)
}

#[tauri::command]
fn ws_watch(
    app: AppHandle,
    watch: State<'_, workspace::Watch>,
    root: String,
) -> Result<(), String> {
    // Remote projects aren't watched; the IDE refreshes them on focus and after saves.
    if remote::is_remote(&root) {
        watch.stop();
        return Ok(());
    }
    watch.start(app, &root)
}

#[tauri::command]
fn ws_unwatch(watch: State<'_, workspace::Watch>) {
    watch.stop();
}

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

/// Writes an HTML export to a temporary file and opens it in the default browser, so a
/// conversation can be looked at, printed or sent on from there. Old previews are removed.
#[tauri::command]
fn preview_export(app: AppHandle, contents: String) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    if contents.len() > 200 * 1024 * 1024 {
        return Err("too large".into());
    }
    let dir = std::env::temp_dir().join("noryxgui-share");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    // Keep the folder small: previews older than a day go.
    if let Ok(items) = std::fs::read_dir(&dir) {
        for item in items.flatten() {
            let old = item
                .metadata()
                .and_then(|m| m.modified())
                .ok()
                .and_then(|t| t.elapsed().ok())
                .is_some_and(|age| age.as_secs() > 24 * 60 * 60);
            if old {
                let _ = std::fs::remove_file(item.path());
            }
        }
    }
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or_default();
    let path = dir.join(format!("conversation-{stamp}.html"));
    std::fs::write(&path, contents).map_err(|e| e.to_string())?;
    app.opener()
        .open_path(path.to_string_lossy(), None::<&str>)
        .map_err(|e| e.to_string())
}

/// Asks where to save a settings backup (native dialog) and writes it. False if cancelled.
#[tauri::command]
async fn settings_export(app: AppHandle, file_name: String, contents: String) -> Result<bool, String> {
    if contents.len() > SETTINGS_FILE_MAX {
        return Err("too large".into());
    }
    let name: String = file_name
        .chars()
        .filter(|c| !c.is_control() && !r#"<>:"/\|?*"#.contains(*c))
        .take(100)
        .collect();
    let Some(mut path) =
        guard::save_file(&app, guard::text("saveSettings", &[]), name, ("JSON", &["json"])).await
    else {
        return Ok(false);
    };
    if !path.extension().is_some_and(|e| e.eq_ignore_ascii_case("json")) {
        path.set_extension("json");
    }
    std::fs::write(&path, contents).map_err(|e| e.to_string())?;
    Ok(true)
}

/// Lets the user pick a settings backup and returns its text. None if cancelled.
#[tauri::command]
async fn settings_import(app: AppHandle) -> Result<Option<String>, String> {
    let Some(path) = guard::pick_file(&app, guard::text("openSettings", &[]), Some(("JSON", &["json"]))).await
    else {
        return Ok(None);
    };
    let len = std::fs::metadata(&path).map_err(|e| e.to_string())?.len();
    if len > SETTINGS_FILE_MAX as u64 {
        return Err("too large".into());
    }
    std::fs::read_to_string(&path).map(Some).map_err(|e| e.to_string())
}

/// Settings backups are small; anything bigger is not one.
const SETTINGS_FILE_MAX: usize = 1024 * 1024;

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
    ask_edits: Option<bool>,
) -> Result<server::ServerInfo, String> {
    // Only a standard install or a program the user approved is ever started.
    if !guard::executable_allowed(&trust, Path::new(&executable), &managed_dir(&app)?) {
        return Err(
            "This OpenCode program is not approved. Choose it again in Settings → OpenCode.".into(),
        );
    }
    server
        .inner()
        .start(app, executable, working_dir, ask_edits.unwrap_or(false))
        .await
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
        .manage(workspace::Watch::default())
        .manage(terminal::Terminals::default())
        .manage(lsp::Servers::default())
        .manage(remote::Remotes::default())
        // Closing the main window closes the IDE first, so its unsaved-files prompt can run.
        .on_window_event(|window, event| match (window.label(), event) {
            ("main", tauri::WindowEvent::CloseRequested { api, .. }) => {
                if let Some(ide) = window.app_handle().get_webview_window("ide") {
                    api.prevent_close();
                    CLOSING_MAIN.store(true, std::sync::atomic::Ordering::SeqCst);
                    let _ = ide.close();
                }
            }
            ("ide", tauri::WindowEvent::Destroyed) => {
                // Shells started in the IDE end with it.
                window.state::<terminal::Terminals>().kill_all();
                window.state::<lsp::Servers>().stop_all();
                // Remote connections end with the IDE.
                let remotes = window.app_handle().clone();
                tauri::async_runtime::spawn(async move {
                    remotes.state::<remote::Remotes>().disconnect_all().await;
                });
                if CLOSING_MAIN.swap(false, std::sync::atomic::Ordering::SeqCst) {
                    if let Some(main) = window.app_handle().get_webview_window("main") {
                        let _ = main.close();
                    }
                }
            }
            (label, tauri::WindowEvent::Resized(_)) => {
                let low = window.is_minimized().unwrap_or(false);
                webview_memory(window.app_handle(), label, low);
            }
            _ => {}
        })
        .setup(|app| {
            show_later(app.handle().clone(), "main");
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
            preview_export,
            cloud::cloud_login,
            cloud::cloud_call,
            cloud::cloud_has_account,
            cloud::cloud_forget,
            cloud::cloud_put_chunk,
            cloud::cloud_get_chunk,
            cloud::skills_pack,
            cloud::skills_unpack,
            cloud::save_restored_chats,
            backup_store::backup_file_save_pick,
            backup_store::backup_file_write,
            backup_store::backup_file_open_pick,
            backup_store::backup_file_read,
            backup_store::drive_connect,
            backup_store::drive_status,
            backup_store::drive_disconnect,
            backup_store::drive_info,
            backup_store::drive_list,
            backup_store::drive_prune,
            backup_store::drive_begin,
            backup_store::drive_put_chunk,
            backup_store::drive_get_chunk,
            backup_store::drive_delete,
            settings_export,
            settings_import,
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
            ws_list,
            ws_read,
            ws_write,
            ws_create,
            ws_rename,
            ws_delete,
            ws_files,
            ws_reveal,
            ws_watch,
            ws_unwatch,
            open_ide,
            focus_main_window,
            ide_close_cancelled,
            term_shells,
            term_spawn,
            term_write,
            term_resize,
            term_kill,
            ws_search,
            git_status,
            git_head,
            git_changes,
            git_stage,
            git_unstage,
            git_discard,
            git_commit,
            git_log,
            git_commit_files,
            git_show_at,
            git_blame,
            git_branches,
            git_switch_branch,
            git_create_branch,
            git_merge_state,
            git_merge_abort,
            git_merge_continue,
            git_take_side,
            git_stash_list,
            git_stash_push,
            git_stash_apply,
            git_stash_drop,
            git_sync_status,
            git_fetch,
            git_push,
            git_pull,
            git_diff,
            task_list,
            task_create,
            task_finish,
            git_index,
            lsp_servers,
            remote_connect,
            remote_disconnect,
            remote_upload,
            remote_download,
            lsp_start,
            lsp_send,
            lsp_stop,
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
