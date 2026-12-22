//! A git branch per task. Each task gets its own worktree (a second checkout of the same
//! repository) on a branch named "noryx/<task>", in a folder next to the project. The AI
//! works there without touching the main checkout; finishing a task merges the branch back
//! or throws it away, and removes the folder.

use crate::workspace::{plain, resolve_root};
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

const BRANCH_PREFIX: &str = "noryx/";
const MAX_NAME: usize = 40;

#[derive(Serialize, Debug, PartialEq)]
pub struct Task {
    /// Short name, also the folder name.
    pub name: String,
    pub branch: String,
    /// The task's project folder (the worktree, or the same subfolder inside it).
    pub path: String,
    /// Changed files not committed yet.
    pub changes: usize,
    /// Commits on the task branch that the main branch doesn't have.
    pub ahead: usize,
}

#[derive(Serialize)]
pub struct Tasks {
    pub repo: bool,
    /// The main checkout's project folder (where finished tasks go back to).
    pub main: String,
    /// The task this project is, if it is one.
    pub current: Option<String>,
    pub tasks: Vec<Task>,
}

/// Runs git and returns stdout, or stderr as the error.
fn run(dir: &Path, args: &[&str]) -> Result<String, String> {
    let mut cmd = Command::new("git");
    cmd.current_dir(dir)
        .args(["-c", "core.quotepath=off"])
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // no console window
    }
    let out = cmd.output().map_err(|e| format!("git: {e}"))?;
    if out.status.success() {
        Ok(String::from_utf8_lossy(&out.stdout).into_owned())
    } else {
        let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
        Err(if err.is_empty() { "git failed".into() } else { err })
    }
}

/// Turns what the user typed into a safe branch and folder name: "Fix login bug!" →
/// "fix-login-bug". None when nothing usable is left.
pub fn clean_name(name: &str) -> Option<String> {
    let mut out = String::new();
    for c in name.trim().chars().flat_map(char::to_lowercase) {
        if c.is_ascii_alphanumeric() {
            out.push(c);
        } else if !out.ends_with('-') && !out.is_empty() {
            out.push('-');
        }
        if out.len() >= MAX_NAME {
            break;
        }
    }
    let out = out.trim_matches('-').to_string();
    (!out.is_empty()).then_some(out)
}

/// One entry of `git worktree list --porcelain`.
#[derive(Debug, PartialEq)]
struct Entry {
    path: PathBuf,
    branch: Option<String>,
}

fn parse_list(out: &str) -> Vec<Entry> {
    let mut list = Vec::new();
    let mut path: Option<PathBuf> = None;
    let mut branch = None;
    for line in out.lines().chain(std::iter::once("")) {
        if line.is_empty() {
            if let Some(p) = path.take() {
                list.push(Entry { path: p, branch: branch.take() });
            }
            branch = None;
        } else if let Some(p) = line.strip_prefix("worktree ") {
            path = Some(PathBuf::from(p));
        } else if let Some(b) = line.strip_prefix("branch refs/heads/") {
            branch = Some(b.to_string());
        }
    }
    list
}

fn same_path(a: &Path, b: &Path) -> bool {
    match (std::fs::canonicalize(a), std::fs::canonicalize(b)) {
        (Ok(a), Ok(b)) => a == b,
        _ => a == b,
    }
}

struct Repo {
    /// The project folder inside the repository ("" at the top), "/" separated.
    prefix: String,
    /// Every checkout; the first is the main one.
    entries: Vec<Entry>,
    /// The checkout the project is in.
    here: PathBuf,
}

fn repo(root: &Path) -> Result<Repo, String> {
    let prefix = run(root, &["rev-parse", "--show-prefix"])?.trim().trim_end_matches('/').to_string();
    let here = PathBuf::from(run(root, &["rev-parse", "--show-toplevel"])?.trim());
    let entries = parse_list(&run(root, &["worktree", "list", "--porcelain"])?);
    if entries.is_empty() {
        return Err("no worktrees".into());
    }
    Ok(Repo { prefix, entries, here })
}

/// The project folder inside a checkout, written the way Windows writes paths.
fn project_in(checkout: &Path, prefix: &str) -> String {
    let p = if prefix.is_empty() { checkout.to_path_buf() } else { checkout.join(prefix) };
    let s = plain(&p).to_string_lossy().into_owned();
    if cfg!(windows) { s.replace('/', "\\") } else { s }
}

fn count_lines(s: &str) -> usize {
    s.lines().filter(|l| !l.trim().is_empty()).count()
}

pub fn list(root: &str) -> Result<Tasks, String> {
    let root = resolve_root(root)?;
    let Ok(r) = repo(&root) else {
        return Ok(Tasks { repo: false, main: String::new(), current: None, tasks: vec![] });
    };
    let main = &r.entries[0].path;
    let main_branch = r.entries[0].branch.clone().unwrap_or_else(|| "HEAD".into());
    let mut tasks = Vec::new();
    let mut current = None;
    for e in &r.entries[1..] {
        let Some(branch) = e.branch.as_deref() else { continue };
        let Some(name) = branch.strip_prefix(BRANCH_PREFIX) else { continue };
        let changes = run(&e.path, &["status", "--porcelain"]).map(|s| count_lines(&s)).unwrap_or(0);
        let ahead = run(main, &["rev-list", "--count", &format!("{main_branch}..{branch}")])
            .ok()
            .and_then(|s| s.trim().parse().ok())
            .unwrap_or(0);
        if same_path(&e.path, &r.here) {
            current = Some(name.to_string());
        }
        tasks.push(Task {
            name: name.to_string(),
            branch: branch.to_string(),
            path: project_in(&e.path, &r.prefix),
            changes,
            ahead,
        });
    }
    Ok(Tasks { repo: true, main: project_in(main, &r.prefix), current, tasks })
}

/// Starts a task: a new branch from what the main checkout has now, checked out in
/// "<repo>.tasks/<name>" next to the repository. Returns the task.
pub fn create(root: &str, name: &str) -> Result<Task, String> {
    let root = resolve_root(root)?;
    let name = clean_name(name).ok_or("bad-name")?;
    let r = repo(&root)?;
    let main = &r.entries[0].path;
    let branch = format!("{BRANCH_PREFIX}{name}");
    if run(main, &["rev-parse", "--verify", "--quiet", &format!("refs/heads/{branch}")]).is_ok() {
        return Err("exists".into());
    }
    let repo_name = main.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| "repo".into());
    let parent = main.parent().ok_or("no parent folder")?;
    let dir = parent.join(format!("{repo_name}.tasks")).join(&name);
    if dir.exists() {
        return Err("exists".into());
    }
    let dir_text = dir.to_string_lossy().into_owned();
    run(main, &["worktree", "add", "-b", &branch, &dir_text, "HEAD"])?;
    Ok(Task { name, branch, path: project_in(&dir, &r.prefix), changes: 0, ahead: 0 })
}

/// Ends a task. With `merge`, uncommitted work in the task is committed with `message`
/// and the branch is merged into the main checkout's branch; a conflict stops the merge and
/// leaves everything as it was. Then the task's folder and branch are removed.
/// Returns the main project folder to go back to.
pub fn finish(root: &str, name: &str, merge: bool, message: &str) -> Result<String, String> {
    let root = resolve_root(root)?;
    let r = repo(&root)?;
    let main = r.entries[0].path.clone();
    let branch = format!("{BRANCH_PREFIX}{name}");
    let task = r.entries[1..]
        .iter()
        .find(|e| e.branch.as_deref() == Some(branch.as_str()))
        .ok_or("not-a-task")?;
    if merge {
        if count_lines(&run(&task.path, &["status", "--porcelain"])?) > 0 {
            run(&task.path, &["add", "-A"])?;
            let msg = if message.trim().is_empty() { format!("Task: {name}") } else { message.trim().to_string() };
            run(&task.path, &["commit", "-q", "-m", &msg])?;
        }
        if let Err(e) = run(&main, &["merge", "--no-ff", "--no-edit", &branch]) {
            let _ = run(&main, &["merge", "--abort"]);
            return Err(format!("merge-failed: {e}"));
        }
    }
    let dir = task.path.to_string_lossy().into_owned();
    // On Windows a folder still open somewhere (a terminal, an editor) can't be removed. The
    // merge is done by then, so say so; discarding the task later cleans up the rest.
    if let Err(e) = run(&main, &["worktree", "remove", "--force", &dir]) {
        return Err(if merge { format!("merged-remove-failed: {e}") } else { format!("remove-failed: {e}") });
    }
    // Merged branches go with -d; a discarded one needs -D.
    run(&main, &["branch", if merge { "-d" } else { "-D" }, &branch])?;
    Ok(project_in(&main, &r.prefix))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cleans_names() {
        assert_eq!(clean_name("Fix login bug!").as_deref(), Some("fix-login-bug"));
        assert_eq!(clean_name("  --a__b--  ").as_deref(), Some("a-b"));
        assert_eq!(clean_name("!!!"), None);
        assert_eq!(clean_name("مرحبا"), None);
        assert!(clean_name(&"x".repeat(100)).unwrap().len() <= MAX_NAME);
    }

    /// Create, merge and discard tasks in a throwaway repository (skipped without git).
    #[test]
    fn task_round_trip() {
        if Command::new("git").arg("--version").output().is_err() {
            return;
        }
        let base = std::env::temp_dir().join(format!("noryx-task-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        let repo_dir = base.join("app");
        std::fs::create_dir_all(&repo_dir).unwrap();
        let g = |args: &[&str]| run(&repo_dir, args).unwrap();
        g(&["init", "-q", "-b", "main"]);
        g(&["config", "user.name", "Test"]);
        g(&["config", "user.email", "test@example.com"]);
        std::fs::write(repo_dir.join("a.txt"), "one\n").unwrap();
        g(&["add", "-A"]);
        g(&["commit", "-q", "-m", "first"]);
        let root = repo_dir.to_string_lossy().into_owned();

        // Merge: uncommitted work in the task is committed and lands on main.
        let task = create(&root, "Add Two").unwrap();
        assert_eq!(task.name, "add-two");
        assert!(matches!(create(&root, "add two").unwrap_err().as_str(), "exists"));
        std::fs::write(Path::new(&task.path).join("a.txt"), "one\ntwo\n").unwrap();
        let tasks = list(&root).unwrap();
        assert_eq!(tasks.tasks.len(), 1);
        assert_eq!(tasks.tasks[0].changes, 1);
        assert_eq!(list(&task.path).unwrap().current.as_deref(), Some("add-two"));
        finish(&root, "add-two", true, "Add two").unwrap();
        assert_eq!(std::fs::read_to_string(repo_dir.join("a.txt")).unwrap().replace("\r\n", "\n"), "one\ntwo\n");
        assert!(!Path::new(&task.path).exists());
        assert!(list(&root).unwrap().tasks.is_empty());

        // Discard: the work and the branch are gone, main is untouched.
        let task = create(&root, "throwaway").unwrap();
        std::fs::write(Path::new(&task.path).join("b.txt"), "x").unwrap();
        finish(&task.path, "throwaway", false, "").unwrap();
        assert!(!repo_dir.join("b.txt").exists());
        assert!(run(&repo_dir, &["rev-parse", "--verify", "--quiet", "refs/heads/noryx/throwaway"]).is_err());
        assert!(matches!(finish(&root, "nope", false, "").unwrap_err().as_str(), "not-a-task"));

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn parses_worktree_list() {
        let out = "worktree D:/code/app\nHEAD abc\nbranch refs/heads/main\n\nworktree D:/code/app.tasks/fix\nHEAD def\nbranch refs/heads/noryx/fix\n\nworktree D:/code/old\nHEAD 123\ndetached\n";
        let list = parse_list(out);
        assert_eq!(list.len(), 3);
        assert_eq!(list[0], Entry { path: PathBuf::from("D:/code/app"), branch: Some("main".into()) });
        assert_eq!(list[1].branch.as_deref(), Some("noryx/fix"));
        assert_eq!(list[2].branch, None);
    }
}
