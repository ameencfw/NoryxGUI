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
    let bytes = if staged.is_empty() {
        git(&root, &["diff", "--no-color", "--no-ext-diff"]).unwrap_or_default()
    } else {
        staged
    };
    let mut text = String::from_utf8_lossy(&bytes).into_owned();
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
