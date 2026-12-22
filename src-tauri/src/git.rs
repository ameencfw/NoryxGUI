//! Git information for the IDE: file status for the Explorer colors and a file's text at
//! HEAD for the change marks next to the line numbers. Uses the git command line; without
//! git, or outside a repository, everything is simply empty.

use crate::workspace::{resolve, resolve_root};
use serde::Serialize;
use std::path::Path;
use std::process::{Command, Stdio};

const MAX_HEAD_BYTES: usize = 2 * 1024 * 1024;

#[derive(Serialize)]
pub struct Status {
    /// Path relative to the project, "/" separated. Folders (untracked) end without "/".
    pub path: String,
    /// "M" modified, "A" added, "D" deleted, "U" untracked, "R" renamed, "C" conflict.
    pub code: &'static str,
}

fn git(dir: &Path, args: &[&str]) -> Option<Vec<u8>> {
    let mut cmd = Command::new("git");
    cmd.current_dir(dir)
        .args(["-c", "core.quotepath=off", "--no-optional-locks"])
        .args(args)
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .stdout(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // no console window
    }
    let out = cmd.output().ok()?;
    out.status.success().then_some(out.stdout)
}

fn code(xy: &[u8]) -> &'static str {
    match (xy[0], xy[1]) {
        (b'?', b'?') => "U",
        (b'U', _) | (_, b'U') | (b'A', b'A') | (b'D', b'D') => "C",
        (b'R', _) | (_, b'R') => "R",
        (b'A', _) => "A",
        (b'D', _) | (_, b'D') => "D",
        _ => "M",
    }
}

/// Parses `git status --porcelain=v1 -z`; paths are relative to the repository, so the
/// project's own prefix inside it is removed (and entries outside the project dropped).
fn parse(out: &[u8], prefix: &str) -> Vec<Status> {
    let mut list = Vec::new();
    let mut parts = out.split(|b| *b == 0).filter(|p| !p.is_empty());
    while let Some(entry) = parts.next() {
        if entry.len() < 4 {
            continue;
        }
        let c = code(&entry[..2]);
        if c == "R" {
            parts.next(); // the old name
        }
        let path = String::from_utf8_lossy(&entry[3..]);
        let Some(rel) = path.strip_prefix(prefix) else { continue };
        let rel = rel.trim_end_matches('/');
        if !rel.is_empty() {
            list.push(Status { path: rel.to_string(), code: c });
        }
    }
    list
}

pub fn status(root: &str) -> Result<Vec<Status>, String> {
    let root = resolve_root(root)?;
    let Some(prefix) = git(&root, &["rev-parse", "--show-prefix"]) else {
        return Ok(vec![]);
    };
    let prefix = String::from_utf8_lossy(&prefix).trim().to_string();
    let Some(out) = git(&root, &["status", "--porcelain=v1", "-z"]) else {
        return Ok(vec![]);
    };
    Ok(parse(&out, &prefix))
}

/// The file's text in the last commit, or None (not in git, not committed, binary or big).
pub fn head(root: &str, rel: &str) -> Result<Option<String>, String> {
    let root = resolve_root(root)?;
    resolve(&root, rel)?; // only paths inside the project
    let spec = format!("HEAD:./{rel}");
    let Some(bytes) = git(&root, &["show", &spec]) else {
        return Ok(None);
    };
    if bytes.len() > MAX_HEAD_BYTES || bytes[..bytes.len().min(8000)].contains(&0) {
        return Ok(None);
    }
    let text = String::from_utf8(bytes).ok().map(|t| t.replace("\r\n", "\n"));
    Ok(text.map(|t| t.strip_prefix('\u{feff}').map(str::to_string).unwrap_or(t)))
}

#[derive(Serialize)]
pub struct Changes {
    /// False when the project isn't in a git repository (or git isn't installed).
    pub repo: bool,
    pub branch: String,
    pub staged: Vec<Status>,
    pub unstaged: Vec<Status>,
}

fn prefix(root: &Path) -> Option<String> {
    git(root, &["rev-parse", "--show-prefix"]).map(|p| String::from_utf8_lossy(&p).trim().to_string())
}

/// Splits `git status` into staged (index) and unstaged (working tree) changes.
fn split(out: &[u8], prefix: &str) -> (Vec<Status>, Vec<Status>) {
    let mut staged = Vec::new();
    let mut unstaged = Vec::new();
    let mut parts = out.split(|b| *b == 0).filter(|p| !p.is_empty());
    while let Some(entry) = parts.next() {
        if entry.len() < 4 {
            continue;
        }
        let (x, y) = (entry[0], entry[1]);
        if x == b'R' || x == b'C' {
            parts.next();
        }
        let path = String::from_utf8_lossy(&entry[3..]);
        let Some(rel) = path.strip_prefix(prefix) else { continue };
        let rel = rel.trim_end_matches('/').to_string();
        if rel.is_empty() {
            continue;
        }
        let conflict = code(&entry[..2]) == "C";
        if x == b'?' {
            unstaged.push(Status { path: rel, code: "U" });
            continue;
        }
        if conflict {
            unstaged.push(Status { path: rel, code: "C" });
            continue;
        }
        let one = |c: u8| match c {
            b'A' => "A",
            b'D' => "D",
            b'R' => "R",
            _ => "M",
        };
        if x != b' ' {
            staged.push(Status { path: rel.clone(), code: one(x) });
        }
        if y != b' ' {
            unstaged.push(Status { path: rel, code: one(y) });
        }
    }
    (staged, unstaged)
}

pub fn changes(root: &str) -> Result<Changes, String> {
    let root = resolve_root(root)?;
    let empty = Changes { repo: false, branch: String::new(), staged: vec![], unstaged: vec![] };
    let Some(prefix) = prefix(&root) else { return Ok(empty) };
    let Some(out) = git(&root, &["status", "--porcelain=v1", "-z", "--untracked-files=all"]) else {
        return Ok(empty);
    };
    let branch = git(&root, &["branch", "--show-current"])
        .map(|b| String::from_utf8_lossy(&b).trim().to_string())
        .unwrap_or_default();
    let (staged, unstaged) = split(&out, &prefix);
    Ok(Changes { repo: true, branch, staged, unstaged })
}

/// Checks every path is inside the project and turns it into a "./path" pathspec.
fn pathspecs(root: &Path, paths: &[String]) -> Result<Vec<String>, String> {
    if paths.is_empty() || paths.len() > 5000 {
        return Err("no files".into());
    }
    paths
        .iter()
        .map(|p| resolve(root, p).map(|_| format!("./{p}")))
        .collect()
}

fn run(root: &Path, args: &[&str], paths: &[String]) -> Result<(), String> {
    let mut all: Vec<&str> = args.to_vec();
    all.push("--");
    all.extend(paths.iter().map(String::as_str));
    git(root, &all).map(|_| ()).ok_or_else(|| "git failed".to_string())
}

pub fn stage(root: &str, paths: &[String]) -> Result<(), String> {
    let root = resolve_root(root)?;
    let specs = pathspecs(&root, paths)?;
    run(&root, &["add", "-A"], &specs)
}

pub fn unstage(root: &str, paths: &[String]) -> Result<(), String> {
    let root = resolve_root(root)?;
    let specs = pathspecs(&root, paths)?;
    // A repository without commits has nothing to reset to.
    run(&root, &["reset", "-q"], &specs).or_else(|_| run(&root, &["rm", "--cached", "-r", "-q"], &specs))
}

/// Throws away working tree changes. New (untracked) files go to the Recycle Bin.
pub fn discard(root: &str, paths: &[String], untracked: &[String]) -> Result<(), String> {
    let root = resolve_root(root)?;
    if !paths.is_empty() {
        let specs = pathspecs(&root, paths)?;
        run(&root, &["checkout"], &specs)?;
    }
    for p in untracked {
        let full = resolve(&root, p)?;
        trash::delete(&full).map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Commits what's staged. The message goes in through stdin, so any text is safe.
pub fn commit(root: &str, message: &str) -> Result<String, String> {
    use std::io::Write;
    let root = resolve_root(root)?;
    if message.trim().is_empty() {
        return Err("empty message".into());
    }
    let mut cmd = Command::new("git");
    cmd.current_dir(&root)
        .args(["commit", "-q", "-F", "-"])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000);
    }
    let mut child = cmd.spawn().map_err(|e| e.to_string())?;
    child
        .stdin
        .take()
        .ok_or("no stdin")?
        .write_all(message.as_bytes())
        .map_err(|e| e.to_string())?;
    let out = child.wait_with_output().map_err(|e| e.to_string())?;
    if out.status.success() {
        Ok(String::from_utf8_lossy(&out.stdout).into_owned())
    } else {
        let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
        let msg = String::from_utf8_lossy(&out.stdout).trim().to_string();
        Err(if err.is_empty() { msg } else { err })
    }
}

/// The staged diff (or, with nothing staged, the working tree diff), cut to `max` bytes.
/// Used to write a commit message.
pub fn diff(root: &str, max: usize) -> Result<String, String> {
    let root = resolve_root(root)?;
    let staged = git(&root, &["diff", "--cached", "--no-color", "--no-ext-diff"]).unwrap_or_default();
    let nothing_staged = staged.is_empty();
    let bytes = if nothing_staged {
        git(&root, &["diff", "--no-color", "--no-ext-diff"]).unwrap_or_default()
    } else {
        staged
    };
    let mut text = String::from_utf8_lossy(&bytes).into_owned();
    // Nothing staged: new files aren't in `git diff`, so name them (with their start).
    if nothing_staged {
        let new_files = git(&root, &["ls-files", "--others", "--exclude-standard", "-z"]).unwrap_or_default();
        for rel in new_files.split(|b| *b == 0).filter(|p| !p.is_empty()).take(50) {
            let rel = String::from_utf8_lossy(rel).into_owned();
            let head: String = std::fs::read(root.join(&rel))
                .map(|b| String::from_utf8_lossy(&b[..b.len().min(1500)]).into_owned())
                .unwrap_or_default();
            text.push_str(&format!("\nNew file: {rel}\n{head}\n"));
            if text.len() > max {
                break;
            }
        }
    }
    if text.len() > max {
        let mut cut = max;
        while !text.is_char_boundary(cut) {
            cut -= 1;
        }
        text.truncate(cut);
        text.push_str("\n[diff cut short]");
    }
    Ok(text)
}

/// The staged version of a file (for the diff of a staged change).
pub fn index_text(root: &str, rel: &str) -> Result<Option<String>, String> {
    let root = resolve_root(root)?;
    resolve(&root, rel)?;
    let spec = format!(":./{rel}");
    let Some(bytes) = git(&root, &["show", &spec]) else { return Ok(None) };
    if bytes.len() > MAX_HEAD_BYTES || bytes[..bytes.len().min(8000)].contains(&0) {
        return Ok(None);
    }
    Ok(String::from_utf8(bytes).ok().map(|t| t.replace("\r\n", "\n")))
}

#[cfg(test)]
mod tests {
    use super::{parse, split};

    #[test]
    fn splits_staged_and_unstaged() {
        let out = b"MM a.ts\0A  b.ts\0 D c.ts\0?? d.ts\0UU e.ts\0R  f.ts\0old.ts\0";
        let (staged, unstaged) = split(out, "");
        let s: Vec<(&str, &str)> = staged.iter().map(|x| (x.path.as_str(), x.code)).collect();
        let u: Vec<(&str, &str)> = unstaged.iter().map(|x| (x.path.as_str(), x.code)).collect();
        assert_eq!(s, vec![("a.ts", "M"), ("b.ts", "A"), ("f.ts", "R")]);
        assert_eq!(u, vec![("a.ts", "M"), ("c.ts", "D"), ("d.ts", "U"), ("e.ts", "C")]);
    }

    #[test]
    fn parses_porcelain_output() {
        let out = b" M app/src/a.ts\0?? app/new/\0R  app/b.ts\0app/old.ts\0 D other/x.ts\0UU app/c.ts\0A  app/d.ts\0";
        let list = parse(out, "app/");
        let got: Vec<(&str, &str)> = list.iter().map(|s| (s.path.as_str(), s.code)).collect();
        assert_eq!(
            got,
            vec![("src/a.ts", "M"), ("new", "U"), ("b.ts", "R"), ("c.ts", "C"), ("d.ts", "A")]
        );
    }
}

// ── Push and pull ───────────────────────────────────────────────────────────

/// How the branch stands against its remote copy.
#[derive(Serialize)]
pub struct Sync {
    /// The branch's upstream, like "origin/main" (None before the first push).
    pub upstream: Option<String>,
    /// Commits here that the remote doesn't have yet, and the other way round.
    pub ahead: u32,
    pub behind: u32,
    /// Remote names ("origin"), empty when the repository has none.
    pub remotes: Vec<String>,
    /// False on a detached HEAD (no branch to push).
    pub on_branch: bool,
}

pub fn sync_status(root: &str) -> Result<Sync, String> {
    let root = resolve_root(root)?;
    let text = |args: &[&str]| git(&root, args).map(|b| String::from_utf8_lossy(&b).trim().to_string());
    let remotes: Vec<String> = text(&["remote"])
        .unwrap_or_default()
        .lines()
        .map(str::to_string)
        .filter(|s| !s.is_empty())
        .collect();
    let on_branch = text(&["branch", "--show-current"]).is_some_and(|b| !b.is_empty());
    let upstream = text(&["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"]).filter(|s| !s.is_empty());
    let (mut ahead, mut behind) = (0, 0);
    if upstream.is_some() {
        if let Some(counts) = text(&["rev-list", "--left-right", "--count", "HEAD...@{u}"]) {
            let mut it = counts.split_whitespace().map(|n| n.parse::<u32>().unwrap_or(0));
            ahead = it.next().unwrap_or(0);
            behind = it.next().unwrap_or(0);
        }
    }
    Ok(Sync { upstream, ahead, behind, remotes, on_branch })
}

fn read_all<R: std::io::Read + Send + 'static>(pipe: Option<R>) -> std::thread::JoinHandle<String> {
    std::thread::spawn(move || {
        let mut s = String::new();
        if let Some(mut p) = pipe {
            let _ = p.read_to_string(&mut s);
        }
        s
    })
}

/// Runs a git command that talks to the remote. Never waits for typed input (a sign-in
/// window from Git Credential Manager still works), and gives up after `limit`.
fn network(root: &Path, args: &[&str], limit: std::time::Duration) -> Result<String, String> {
    let mut cmd = Command::new("git");
    cmd.current_dir(root)
        .args(["-c", "core.quotepath=off"])
        .args(args)
        .env("GIT_TERMINAL_PROMPT", "0")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000);
    }
    let mut child = cmd.spawn().map_err(|_| "no-git".to_string())?;
    // Read the pipes on threads so a chatty command can't block on a full pipe.
    let out = read_all(child.stdout.take());
    let err = read_all(child.stderr.take());
    let deadline = std::time::Instant::now() + limit;
    let status = loop {
        if let Some(s) = child.try_wait().map_err(|e| e.to_string())? {
            break s;
        }
        if std::time::Instant::now() > deadline {
            let _ = child.kill();
            let _ = child.wait();
            return Err("timeout".into());
        }
        std::thread::sleep(std::time::Duration::from_millis(100));
    };
    let stdout = out.join().unwrap_or_default();
    let stderr = err.join().unwrap_or_default();
    if status.success() {
        Ok(format!("{stdout}{stderr}").trim().to_string())
    } else {
        Err(classify(&stderr))
    }
}

/// Turns git's error text into a short code the page can explain, or its last line.
pub(crate) fn classify(stderr: &str) -> String {
    let s = stderr.to_lowercase();
    let has = |words: &[&str]| words.iter().any(|w| s.contains(w));
    if has(&[
        "authentication failed",
        "could not read username",
        "terminal prompts disabled",
        "permission denied",
        "invalid username or password",
        "the requested url returned error: 403",
    ]) {
        "auth".into()
    } else if has(&["fetch first", "non-fast-forward", "updates were rejected"]) {
        "behind".into()
    } else if has(&["conflict", "automatic merge failed"]) {
        "conflict".into()
    } else if has(&["would be overwritten", "commit your changes or stash them", "unstaged changes"]) {
        "dirty".into()
    } else if has(&["could not resolve host", "unable to access", "could not connect", "network is unreachable", "timed out"]) {
        "offline".into()
    } else if has(&["no tracking information", "does not appear to be a git repository", "no configured push destination"]) {
        "no-remote".into()
    } else {
        stderr
            .lines()
            .map(str::trim)
            .rfind(|l| !l.is_empty() && !l.starts_with("hint:"))
            .unwrap_or("git failed")
            .trim_start_matches("fatal: ")
            .trim_start_matches("error: ")
            .to_string()
    }
}

const NET_LIMIT: std::time::Duration = std::time::Duration::from_secs(180);

/// Gets the remote's new commits (doesn't change any files).
pub fn fetch(root: &str) -> Result<(), String> {
    let root = resolve_root(root)?;
    network(&root, &["fetch", "--quiet", "--prune"], NET_LIMIT).map(|_| ())
}

/// Pushes the branch. The first push of a new branch also links it to the remote.
pub fn push(root: &str) -> Result<(), String> {
    let s = sync_status(root)?;
    let dir = resolve_root(root)?;
    if !s.on_branch {
        return Err("detached".into());
    }
    if s.upstream.is_some() {
        return network(&dir, &["push", "--quiet"], NET_LIMIT).map(|_| ());
    }
    let remote = if s.remotes.iter().any(|r| r == "origin") {
        "origin".to_string()
    } else {
        s.remotes.first().cloned().ok_or("no-remote")?
    };
    network(&dir, &["push", "--quiet", "-u", &remote, "HEAD"], NET_LIMIT).map(|_| ())
}

/// Brings in the remote's commits (a merge, unless the user set pull.rebase).
pub fn pull(root: &str) -> Result<(), String> {
    let s = sync_status(root)?;
    let dir = resolve_root(root)?;
    if !s.on_branch {
        return Err("detached".into());
    }
    if s.upstream.is_none() {
        return Err("no-upstream".into());
    }
    let configured = git(&dir, &["config", "--get", "pull.rebase"]).is_some();
    let mut args = vec!["pull", "--quiet", "--no-edit"];
    if !configured {
        args.push("--no-rebase");
    }
    network(&dir, &args, NET_LIMIT).map(|_| ())
}

#[cfg(test)]
mod sync_tests {
    use super::*;

    #[test]
    fn explains_git_errors() {
        assert_eq!(classify("fatal: Authentication failed for 'https://github.com/x/y.git/'"), "auth");
        assert_eq!(classify(" ! [rejected]        main -> main (fetch first)\nerror: failed to push some refs"), "behind");
        assert_eq!(classify("CONFLICT (content): Merge conflict in a.txt\nAutomatic merge failed"), "conflict");
        assert_eq!(classify("fatal: unable to access 'https://github.com/': Could not resolve host: github.com"), "offline");
        assert_eq!(classify("hint: something\nfatal: something odd happened"), "something odd happened");
    }

    /// A real round trip: a bare "remote", a clone, push (first push links the branch),
    /// a second clone pushes, then the first pulls.
    #[test]
    fn push_and_pull_round_trip() {
        let base = std::env::temp_dir().join(format!("noryx-sync-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(&base).unwrap();
        let sh = |dir: &Path, args: &[&str]| {
            let ok = Command::new("git").current_dir(dir).args(args).output().unwrap().status.success();
            assert!(ok, "git {args:?} failed");
        };
        let remote = base.join("remote.git");
        sh(&base, &["init", "--bare", "-q", "-b", "main", remote.to_str().unwrap()]);
        let a = base.join("a");
        sh(&base, &["clone", "-q", remote.to_str().unwrap(), a.to_str().unwrap()]);
        sh(&a, &["config", "user.email", "t@t"]);
        sh(&a, &["config", "user.name", "t"]);
        std::fs::write(a.join("one.txt"), "1").unwrap();
        sh(&a, &["checkout", "-q", "-b", "main"]);
        sh(&a, &["add", "."]);
        sh(&a, &["commit", "-q", "-m", "one"]);
        let ar = a.to_str().unwrap();
        let s = sync_status(ar).unwrap();
        assert!(s.upstream.is_none() && s.on_branch && s.remotes == ["origin"]);
        push(ar).unwrap();
        let s = sync_status(ar).unwrap();
        assert_eq!((s.upstream.as_deref(), s.ahead, s.behind), (Some("origin/main"), 0, 0));

        let b = base.join("b");
        sh(&base, &["clone", "-q", remote.to_str().unwrap(), b.to_str().unwrap()]);
        sh(&b, &["config", "user.email", "t@t"]);
        sh(&b, &["config", "user.name", "t"]);
        std::fs::write(b.join("two.txt"), "2").unwrap();
        sh(&b, &["add", "."]);
        sh(&b, &["commit", "-q", "-m", "two"]);
        push(b.to_str().unwrap()).unwrap();

        fetch(ar).unwrap();
        assert_eq!(sync_status(ar).unwrap().behind, 1);
        pull(ar).unwrap();
        assert!(a.join("two.txt").exists());
        assert_eq!(sync_status(ar).unwrap().behind, 0);
        let _ = std::fs::remove_dir_all(&base);
    }
}

// ── History, blame and branches ─────────────────────────────────────────────

/// One commit in the history list.
#[derive(Serialize)]
pub struct Commit {
    pub hash: String,
    pub short: String,
    pub subject: String,
    pub author: String,
    /// Commit time, seconds since 1970.
    pub time: i64,
    /// Branch and tag names pointing here ("HEAD -> main, origin/main").
    pub refs: String,
}

/// Checks a commit id (full or short hash) before it goes into a git command.
fn rev_ok(rev: &str) -> Result<(), String> {
    if (4..=64).contains(&rev.len()) && rev.bytes().all(|b| b.is_ascii_hexdigit()) {
        Ok(())
    } else {
        Err("bad commit".into())
    }
}

/// Commits that touched this project, newest first.
pub fn log(root: &str, skip: u32, limit: u32) -> Result<Vec<Commit>, String> {
    let root = resolve_root(root)?;
    let limit = limit.clamp(1, 200).to_string();
    let skip = skip.min(100_000).to_string();
    let mut args = vec!["log", "--format=%H%x1f%h%x1f%s%x1f%an%x1f%at%x1f%D%x1e", "-n", &limit, "--skip", &skip];
    // Limit to the project folder only when it's inside a bigger repository: a path filter
    // hides merge commits (git leaves out merges whose files match one parent).
    if prefix(&root).is_some_and(|p| !p.is_empty()) {
        args.extend(["--", "."]);
    }
    let Some(out) = git(&root, &args) else {
        return Ok(vec![]);
    };
    Ok(String::from_utf8_lossy(&out)
        .split('\x1e')
        .filter_map(|rec| {
            let f: Vec<&str> = rec.trim_start_matches('\n').split('\x1f').collect();
            (f.len() == 6).then(|| Commit {
                hash: f[0].to_string(),
                short: f[1].to_string(),
                subject: f[2].to_string(),
                author: f[3].to_string(),
                time: f[4].trim().parse().unwrap_or(0),
                refs: f[5].trim().to_string(),
            })
        })
        .collect())
}

/// A file a commit changed. `old` is the name before a rename.
#[derive(Serialize)]
pub struct CommitFile {
    pub path: String,
    pub code: &'static str,
    pub old: Option<String>,
}

/// The files a commit changed inside this project.
pub fn commit_files(root: &str, rev: &str) -> Result<Vec<CommitFile>, String> {
    rev_ok(rev)?;
    let root = resolve_root(root)?;
    let prefix = prefix(&root).unwrap_or_default();
    let out = git(&root, &["show", "--format=", "--name-status", "-z", "-M", rev, "--", "."]).ok_or("git failed")?;
    let mut parts = out.split(|b| *b == 0).filter(|p| !p.is_empty()).map(|p| String::from_utf8_lossy(p).into_owned());
    let mut files = Vec::new();
    while let Some(status) = parts.next() {
        let kind = status.chars().next().unwrap_or('M');
        let (old, path) = if kind == 'R' || kind == 'C' {
            let old = parts.next().unwrap_or_default();
            (Some(old), parts.next().unwrap_or_default())
        } else {
            (None, parts.next().unwrap_or_default())
        };
        let Some(rel) = path.strip_prefix(&prefix) else { continue };
        let code = match kind {
            'A' => "A",
            'D' => "D",
            'R' => "R",
            _ => "M",
        };
        let old = old.and_then(|o| o.strip_prefix(&prefix).map(str::to_string));
        files.push(CommitFile { path: rel.to_string(), code, old });
        if files.len() >= 2000 {
            break;
        }
    }
    Ok(files)
}

/// A file's text in a commit ("<hash>") or before it ("<hash>^"). None when it didn't exist,
/// is binary or too large.
pub fn show_at(root: &str, rev: &str, rel: &str) -> Result<Option<String>, String> {
    let base = rev.strip_suffix('^').unwrap_or(rev);
    rev_ok(base)?;
    let root = resolve_root(root)?;
    resolve(&root, rel)?;
    let spec = format!("{rev}:./{rel}");
    let Some(bytes) = git(&root, &["show", &spec]) else {
        return Ok(None);
    };
    if bytes.len() > MAX_HEAD_BYTES || bytes[..bytes.len().min(8000)].contains(&0) {
        return Ok(None);
    }
    Ok(String::from_utf8(bytes).ok().map(|t| t.replace("\r\n", "\n")))
}

/// Who last changed a line, from the saved file.
#[derive(Serialize)]
pub struct Blame {
    pub hash: String,
    pub author: String,
    pub time: i64,
    pub subject: String,
    /// The line isn't committed yet.
    pub uncommitted: bool,
}

pub fn blame(root: &str, rel: &str, line: u32) -> Result<Option<Blame>, String> {
    let root = resolve_root(root)?;
    resolve(&root, rel)?;
    if line == 0 {
        return Ok(None);
    }
    let range = format!("{line},{line}");
    let path = format!("./{rel}");
    let Some(out) = git(&root, &["blame", "--porcelain", "-L", &range, "--", &path]) else {
        return Ok(None);
    };
    let text = String::from_utf8_lossy(&out);
    let mut lines = text.lines();
    let hash = lines.next().and_then(|l| l.split(' ').next()).unwrap_or("").to_string();
    if hash.len() < 7 {
        return Ok(None);
    }
    let (mut author, mut time, mut subject) = (String::new(), 0, String::new());
    for l in lines {
        if let Some(v) = l.strip_prefix("author ") {
            author = v.to_string();
        } else if let Some(v) = l.strip_prefix("author-time ") {
            time = v.parse().unwrap_or(0);
        } else if let Some(v) = l.strip_prefix("summary ") {
            subject = v.to_string();
        }
    }
    let uncommitted = hash.bytes().all(|b| b == b'0');
    Ok(Some(Blame { hash, author, time, subject, uncommitted }))
}

#[derive(Serialize)]
pub struct Branch {
    pub name: String,
    /// A branch on the remote only ("origin/feature").
    pub remote: bool,
    pub current: bool,
    /// Last commit time, seconds since 1970.
    pub time: i64,
}

/// Local branches, then remote ones that have no local branch yet. Most recent first.
pub fn branches(root: &str) -> Result<Vec<Branch>, String> {
    let root = resolve_root(root)?;
    let out = git(
        &root,
        &["for-each-ref", "--sort=-committerdate", "--format=%(refname)%1f%(HEAD)%1f%(committerdate:unix)", "refs/heads", "refs/remotes"],
    )
    .ok_or("git failed")?;
    let text = String::from_utf8_lossy(&out);
    let mut local = Vec::new();
    let mut remote = Vec::new();
    for l in text.lines() {
        let f: Vec<&str> = l.split('\x1f').collect();
        if f.len() != 3 {
            continue;
        }
        let time = f[2].trim().parse().unwrap_or(0);
        if let Some(name) = f[0].strip_prefix("refs/heads/") {
            local.push(Branch { name: name.to_string(), remote: false, current: f[1] == "*", time });
        } else if let Some(name) = f[0].strip_prefix("refs/remotes/") {
            if !name.ends_with("/HEAD") {
                remote.push(Branch { name: name.to_string(), remote: true, current: false, time });
            }
        }
    }
    let have: std::collections::HashSet<String> = local.iter().map(|b| b.name.clone()).collect();
    remote.retain(|b| !b.name.split_once('/').is_some_and(|(_, n)| have.contains(n)));
    local.extend(remote);
    Ok(local)
}

fn branch_name_ok(root: &Path, name: &str) -> Result<(), String> {
    if name.is_empty() || name.len() > 200 || name.starts_with('-') || git(root, &["check-ref-format", "--branch", name]).is_none() {
        return Err("bad-branch".into());
    }
    Ok(())
}

const LOCAL_LIMIT: std::time::Duration = std::time::Duration::from_secs(60);

/// Switches to a branch. A remote one ("origin/feature") gets a local branch that tracks it.
pub fn switch_branch(root: &str, name: &str, remote: bool) -> Result<(), String> {
    let root = resolve_root(root)?;
    branch_name_ok(&root, name)?;
    if remote {
        let local = name.split_once('/').map(|(_, n)| n).ok_or("bad-branch")?;
        branch_name_ok(&root, local)?;
        return network(&root, &["switch", "--quiet", "--track", "-c", local, name], LOCAL_LIMIT).map(|_| ());
    }
    network(&root, &["switch", "--quiet", name], LOCAL_LIMIT).map(|_| ())
}

/// Makes a new branch from where you are and switches to it (your changes come along).
pub fn create_branch(root: &str, name: &str) -> Result<(), String> {
    let root = resolve_root(root)?;
    branch_name_ok(&root, name)?;
    network(&root, &["switch", "--quiet", "-c", name], LOCAL_LIMIT).map(|_| ())
}

#[cfg(test)]
mod history_tests {
    use super::*;

    #[test]
    fn history_blame_and_branches() {
        let base = std::env::temp_dir().join(format!("noryx-hist-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(&base).unwrap();
        let sh = |args: &[&str]| assert!(Command::new("git").current_dir(&base).args(args).output().unwrap().status.success(), "{args:?}");
        sh(&["init", "-q", "-b", "main"]);
        sh(&["config", "user.email", "t@t"]);
        sh(&["config", "user.name", "Tester"]);
        std::fs::write(base.join("a.txt"), "one\ntwo\n").unwrap();
        sh(&["add", "."]);
        sh(&["commit", "-q", "-m", "first"]);
        std::fs::write(base.join("a.txt"), "one\nTWO\n").unwrap();
        std::fs::write(base.join("b.txt"), "b").unwrap();
        sh(&["add", "."]);
        sh(&["commit", "-q", "-m", "second"]);
        let r = base.to_str().unwrap();

        let commits = log(r, 0, 50).unwrap();
        assert_eq!(commits.iter().map(|c| c.subject.as_str()).collect::<Vec<_>>(), ["second", "first"]);
        assert_eq!(commits[0].author, "Tester");
        assert!(commits[0].refs.contains("main"));

        let files = commit_files(r, &commits[0].hash).unwrap();
        let mut got: Vec<(String, &str)> = files.iter().map(|f| (f.path.clone(), f.code)).collect();
        got.sort();
        assert_eq!(got, [("a.txt".to_string(), "M"), ("b.txt".to_string(), "A")]);
        assert_eq!(show_at(r, &commits[0].hash, "a.txt").unwrap().as_deref(), Some("one\nTWO\n"));
        assert_eq!(show_at(r, &format!("{}^", commits[0].hash), "a.txt").unwrap().as_deref(), Some("one\ntwo\n"));
        assert_eq!(show_at(r, &format!("{}^", commits[0].hash), "b.txt").unwrap(), None);
        assert!(show_at(r, "HEAD; rm -rf", "a.txt").is_err());

        let b = blame(r, "a.txt", 2).unwrap().unwrap();
        assert_eq!((b.subject.as_str(), b.uncommitted), ("second", false));
        assert_eq!(blame(r, "a.txt", 1).unwrap().unwrap().subject, "first");

        create_branch(r, "feature/x").unwrap();
        let list = branches(r).unwrap();
        assert!(list.iter().any(|b| b.name == "feature/x" && b.current));
        switch_branch(r, "main", false).unwrap();
        assert!(branches(r).unwrap().iter().any(|b| b.name == "main" && b.current));
        assert_eq!(create_branch(r, "bad name").unwrap_err(), "bad-branch");
        assert_eq!(create_branch(r, "-x").unwrap_err(), "bad-branch");
        let _ = std::fs::remove_dir_all(&base);
    }
}

// ── Merge conflicts ──

#[derive(Serialize)]
pub struct MergeState {
    /// "merge", "rebase", "cherry-pick", "revert", or "" when nothing is in progress.
    pub kind: &'static str,
    /// The message git prepared for the merge commit (MERGE_MSG without comments).
    pub message: String,
}

fn git_path(root: &Path, name: &str) -> Option<std::path::PathBuf> {
    let p = git(root, &["rev-parse", "--git-path", name])?;
    let p = String::from_utf8_lossy(&p).trim().to_string();
    let path = Path::new(&p);
    Some(if path.is_absolute() { path.to_path_buf() } else { root.join(path) })
}

/// What git is in the middle of, so the page can offer Continue and Abort.
pub fn merge_state(root: &str) -> Result<MergeState, String> {
    let root = resolve_root(root)?;
    let exists = |name: &str| git_path(&root, name).is_some_and(|p| p.exists());
    let kind = if exists("rebase-merge") || exists("rebase-apply") {
        "rebase"
    } else if exists("MERGE_HEAD") {
        "merge"
    } else if exists("CHERRY_PICK_HEAD") {
        "cherry-pick"
    } else if exists("REVERT_HEAD") {
        "revert"
    } else {
        ""
    };
    let message = if kind.is_empty() {
        String::new()
    } else {
        git_path(&root, "MERGE_MSG")
            .and_then(|p| std::fs::read_to_string(p).ok())
            .map(|m| m.lines().filter(|l| !l.starts_with('#')).collect::<Vec<_>>().join("\n").trim().to_string())
            .unwrap_or_default()
    };
    Ok(MergeState { kind, message })
}

/// Stops the merge (or rebase, cherry-pick, revert) and puts everything back as before it.
pub fn merge_abort(root: &str) -> Result<(), String> {
    let s = merge_state(root)?;
    let dir = resolve_root(root)?;
    if s.kind.is_empty() {
        return Err("no-merge".into());
    }
    network(&dir, &[s.kind, "--abort"], LOCAL_LIMIT).map(|_| ())
}

/// Finishes the merge once every conflict is resolved and staged.
pub fn merge_continue(root: &str) -> Result<(), String> {
    let s = merge_state(root)?;
    let dir = resolve_root(root)?;
    match s.kind {
        "" => Err("no-merge".into()),
        "merge" => network(&dir, &["commit", "--no-edit", "--quiet"], LOCAL_LIMIT).map(|_| ()),
        // These would open an editor for the message; keep the one git prepared.
        k => network(&dir, &["-c", "core.editor=true", k, "--continue"], LOCAL_LIMIT).map(|_| ()),
    }
}

/// Resolves whole files by keeping one side ("ours" is your branch, "theirs" the incoming one).
pub fn take_side(root: &str, paths: &[String], side: &str) -> Result<(), String> {
    let root = resolve_root(root)?;
    let flag = match side {
        "ours" => "--ours",
        "theirs" => "--theirs",
        _ => return Err("bad side".into()),
    };
    let specs = pathspecs(&root, paths)?;
    run(&root, &["checkout", flag], &specs)?;
    run(&root, &["add"], &specs)
}

// ── Stash ──

#[derive(Serialize)]
pub struct Stash {
    pub index: u32,
    pub hash: String,
    pub message: String,
    pub time: i64,
}

pub fn stash_list(root: &str) -> Result<Vec<Stash>, String> {
    let root = resolve_root(root)?;
    let Some(out) = git(&root, &["stash", "list", "--format=%gd%x1f%H%x1f%gs%x1f%ct%x1e"]) else {
        return Ok(vec![]);
    };
    let text = String::from_utf8_lossy(&out);
    Ok(text
        .split('\x1e')
        .filter_map(|rec| {
            let f: Vec<&str> = rec.trim_matches(['\n', '\r']).split('\x1f').collect();
            if f.len() < 4 {
                return None;
            }
            let index = f[0].trim_start_matches("stash@{").trim_end_matches('}').parse().ok()?;
            Some(Stash { index, hash: f[1].to_string(), message: f[2].to_string(), time: f[3].parse().unwrap_or(0) })
        })
        .collect())
}

fn stash_count(root: &Path) -> usize {
    git(root, &["stash", "list"])
        .map(|o| o.split(|b| *b == b'\n').filter(|l| !l.is_empty()).count())
        .unwrap_or(0)
}

/// Puts your changes aside (new files too) so the working tree is clean.
pub fn stash_push(root: &str, message: &str) -> Result<(), String> {
    let root = resolve_root(root)?;
    let message = message.trim();
    let mut args = vec!["stash", "push", "--quiet", "--include-untracked"];
    if !message.is_empty() {
        args.extend(["-m", message]);
    }
    let before = stash_count(&root);
    network(&root, &args, LOCAL_LIMIT)?;
    // "No local changes to save" succeeds without making a stash.
    if stash_count(&root) == before {
        return Err("nothing".into());
    }
    Ok(())
}

fn stash_ref(index: u32) -> String {
    format!("stash@{{{index}}}")
}

/// Brings a stash back. With `pop` it's removed afterwards (only if it applied cleanly).
pub fn stash_apply(root: &str, index: u32, pop: bool) -> Result<(), String> {
    let root = resolve_root(root)?;
    let r = stash_ref(index);
    network(&root, &["stash", if pop { "pop" } else { "apply" }, "--quiet", &r], LOCAL_LIMIT).map(|_| ())
}

pub fn stash_drop(root: &str, index: u32) -> Result<(), String> {
    let root = resolve_root(root)?;
    let r = stash_ref(index);
    network(&root, &["stash", "drop", "--quiet", &r], LOCAL_LIMIT).map(|_| ())
}

#[cfg(test)]
mod conflict_tests {
    use super::*;

    #[test]
    fn conflicts_and_stash() {
        let base = std::env::temp_dir().join(format!("noryx-merge-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(&base).unwrap();
        let sh = |args: &[&str]| Command::new("git").current_dir(&base).args(args).output().unwrap().status.success();
        assert!(sh(&["init", "-q", "-b", "main"]));
        sh(&["config", "user.email", "t@t"]);
        sh(&["config", "user.name", "Tester"]);
        sh(&["config", "core.autocrlf", "false"]);
        std::fs::write(base.join("a.txt"), "one\n").unwrap();
        sh(&["add", "."]);
        sh(&["commit", "-q", "-m", "first"]);
        let r = base.to_str().unwrap();

        // Stash: put a change aside, see it listed, bring it back.
        assert_eq!(stash_push(r, "").unwrap_err(), "nothing");
        std::fs::write(base.join("a.txt"), "changed\n").unwrap();
        std::fs::write(base.join("new.txt"), "n").unwrap();
        stash_push(r, "wip thing").unwrap();
        assert_eq!(std::fs::read_to_string(base.join("a.txt")).unwrap(), "one\n");
        assert!(!base.join("new.txt").exists());
        let list = stash_list(r).unwrap();
        assert_eq!(list.len(), 1);
        assert!(list[0].message.contains("wip thing"));
        assert_eq!(list[0].hash.len(), 40);
        stash_apply(r, 0, true).unwrap();
        assert_eq!(std::fs::read_to_string(base.join("a.txt")).unwrap(), "changed\n");
        assert!(base.join("new.txt").exists());
        assert!(stash_list(r).unwrap().is_empty());
        stash_push(r, "again").unwrap();
        stash_drop(r, 0).unwrap();
        assert!(stash_list(r).unwrap().is_empty());

        // A conflicting merge: state, abort, take a side, continue.
        sh(&["switch", "-q", "-c", "other"]);
        std::fs::write(base.join("a.txt"), "theirs\n").unwrap();
        sh(&["commit", "-q", "-am", "theirs"]);
        sh(&["switch", "-q", "main"]);
        std::fs::write(base.join("a.txt"), "ours\n").unwrap();
        sh(&["commit", "-q", "-am", "ours"]);
        assert_eq!(merge_state(r).unwrap().kind, "");
        assert!(!sh(&["merge", "-q", "other"]));
        let st = merge_state(r).unwrap();
        assert_eq!(st.kind, "merge");
        assert!(st.message.contains("other"));
        assert!(changes(r).unwrap().unstaged.iter().any(|s| s.code == "C"));
        merge_abort(r).unwrap();
        assert_eq!(merge_state(r).unwrap().kind, "");
        assert_eq!(std::fs::read_to_string(base.join("a.txt")).unwrap(), "ours\n");

        assert!(!sh(&["merge", "-q", "other"]));
        take_side(r, &["a.txt".to_string()], "theirs").unwrap();
        assert_eq!(std::fs::read_to_string(base.join("a.txt")).unwrap().trim(), "theirs");
        merge_continue(r).unwrap();
        assert_eq!(merge_state(r).unwrap().kind, "");
        assert!(log(r, 0, 1).unwrap()[0].subject.contains("other"));
        let _ = std::fs::remove_dir_all(&base);
    }
}
