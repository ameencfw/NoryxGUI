//! Finding and installing skills and plugins.
//!
//! Skills: searched on skills.sh, read from public GitHub repositories and copied into
//! OpenCode's skills folder (`~/.config/opencode/skills` or `<project>/.opencode/skills`).
//! OpenCode watches those folders, so a new skill shows up without a restart.
//!
//! Plugins: searched on the npm registry and added or removed with `opencode plugin`.

use std::path::{Component, Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;

use futures_util::future::join_all;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tokio::process::Command;

const SKILLS_SEARCH: &str = "https://skills.sh/api/search";
const GITHUB_API: &str = "https://api.github.com";
const GITHUB_RAW: &str = "https://raw.githubusercontent.com";
const NPM_SEARCH: &str = "https://registry.npmjs.org/-/v1/search";

/// Limits for one skill, so a wrong link can't fill the disk.
const MAX_FILES: usize = 300;
const MAX_BYTES: u64 = 30 * 1024 * 1024;
/// How many SKILL.md files to read for names and descriptions when scanning a repository.
const MAX_DESCRIBED: usize = 60;

fn client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .user_agent(concat!("NoryxGUI/", env!("CARGO_PKG_VERSION")))
        .https_only(true)
        .timeout(Duration::from_secs(30))
        .build()
        .map_err(|e| e.to_string())
}

fn http_error(status: reqwest::StatusCode) -> String {
    match status.as_u16() {
        404 => "not-found".into(),
        403 | 429 => "rate-limited".into(),
        s => format!("http:{s}"),
    }
}

/// Percent-encodes one URL path segment or query value.
fn encode(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

fn encode_path(p: &str) -> String {
    p.split('/').map(encode).collect::<Vec<_>>().join("/")
}

// ── Skill search ───────────────────────────────────────────────────────────

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct SkillHit {
    /// "owner/repo/skill", which `scan` accepts.
    pub id: String,
    pub name: String,
    /// "owner/repo" for skills on GitHub.
    pub source: String,
    pub installs: u64,
    /// False when the source isn't a GitHub repository (it can only be opened in the browser).
    pub installable: bool,
}

fn is_repo_slug(s: &str) -> bool {
    let mut parts = s.split('/');
    let ok = |p: Option<&str>| {
        p.is_some_and(|p| {
            !p.is_empty()
                && p != "."
                && p != ".."
                && p.chars()
                    .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
        })
    };
    ok(parts.next()) && ok(parts.next()) && parts.next().is_none()
}

pub async fn search_skills(query: String) -> Result<Vec<SkillHit>, String> {
    let q = query.trim();
    if q.len() < 2 {
        return Ok(Vec::new());
    }
    let url = format!("{SKILLS_SEARCH}?q={}&limit=30", encode(q));
    let res = client()?.get(url).send().await.map_err(|e| e.to_string())?;
    if !res.status().is_success() {
        // skills.sh, not GitHub, is the one limiting here.
        return Err(match http_error(res.status()).as_str() {
            "rate-limited" => "search-limited".into(),
            other => other.to_string(),
        });
    }
    let body: Value = res.json().await.map_err(|e| e.to_string())?;
    let hits = body["skills"]
        .as_array()
        .map(|list| {
            list.iter()
                .filter_map(|s| {
                    let source = s["source"].as_str()?.to_string();
                    let skill = s["skillId"].as_str().or(s["name"].as_str())?.to_string();
                    Some(SkillHit {
                        id: s["id"]
                            .as_str()
                            .map(str::to_string)
                            .unwrap_or_else(|| format!("{source}/{skill}")),
                        name: s["name"].as_str().unwrap_or(&skill).to_string(),
                        installable: is_repo_slug(&source),
                        source,
                        installs: s["installs"].as_u64().unwrap_or(0),
                    })
                })
                .collect()
        })
        .unwrap_or_default();
    Ok(hits)
}

// ── Reading a repository ───────────────────────────────────────────────────

#[derive(Debug, PartialEq, Eq)]
pub struct RepoRef {
    pub owner: String,
    pub repo: String,
    /// Branch, tag or commit; None means the default branch.
    pub git_ref: Option<String>,
    /// Folder (or SKILL.md file) inside the repository.
    pub path: String,
    /// A skill name to pick out of the repository (from a skills.sh id).
    pub name: Option<String>,
}

/// Accepts `owner/repo`, `owner/repo/skill`, GitHub links (repository, `tree/` or `blob/`)
/// and skills.sh links.
pub fn parse_source(input: &str) -> Result<RepoRef, String> {
    let s = input.trim().trim_end_matches('/');
    let lower = s.to_ascii_lowercase();
    let strip = |prefixes: &[&str]| -> Option<String> {
        prefixes
            .iter()
            .find(|p| lower.starts_with(*p))
            .map(|p| s[p.len()..].to_string())
    };
    let (rest, from_github) = if let Some(r) = strip(&[
        "https://github.com/",
        "http://github.com/",
        "github.com/",
        "https://www.github.com/",
        "www.github.com/",
    ]) {
        (r, true)
    } else if let Some(r) = strip(&[
        "https://skills.sh/",
        "http://skills.sh/",
        "skills.sh/",
        "https://www.skills.sh/",
    ]) {
        (r, false)
    } else if s.contains("://") || s.contains(' ') {
        return Err("bad-link".into());
    } else {
        (s.to_string(), false)
    };
    let rest = rest.split(['?', '#']).next().unwrap_or("");
    let parts: Vec<&str> = rest.split('/').filter(|p| !p.is_empty()).collect();
    if parts.len() < 2 {
        return Err("bad-link".into());
    }
    let owner = parts[0].to_string();
    let repo = parts[1].trim_end_matches(".git").to_string();
    if !is_repo_slug(&format!("{owner}/{repo}")) {
        return Err("bad-link".into());
    }
    let mut out = RepoRef {
        owner,
        repo,
        git_ref: None,
        path: String::new(),
        name: None,
    };
    if from_github && parts.len() >= 4 && (parts[2] == "tree" || parts[2] == "blob") {
        out.git_ref = Some(parts[3].to_string());
        out.path = parts[4..].join("/");
    } else if parts.len() >= 3 {
        if from_github {
            return Err("bad-link".into());
        }
        out.name = Some(parts[2..].join("/"));
    }
    if out.path.split('/').any(|p| p == "..") {
        return Err("bad-link".into());
    }
    if out.path.to_ascii_lowercase().ends_with("skill.md") {
        out.path = out
            .path
            .rsplit_once('/')
            .map(|(d, _)| d.to_string())
            .unwrap_or_default();
    }
    Ok(out)
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct RemoteSkill {
    pub name: String,
    pub description: Option<String>,
    /// Folder of the skill inside the repository ("" when the repository is the skill).
    pub dir: String,
    /// Repository paths of every file in the skill.
    pub files: Vec<String>,
    pub size: u64,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct RepoScan {
    pub owner: String,
    pub repo: String,
    pub git_ref: String,
    pub skills: Vec<RemoteSkill>,
    /// Skills skipped because they have too many or too large files.
    pub too_large: Vec<String>,
}

#[derive(Deserialize)]
struct TreeEntry {
    path: String,
    #[serde(rename = "type")]
    kind: String,
    #[serde(default)]
    size: u64,
}

#[derive(Deserialize)]
struct Tree {
    tree: Vec<TreeEntry>,
}

fn is_skill_file(path: &str) -> bool {
    path.rsplit('/')
        .next()
        .is_some_and(|f| f.eq_ignore_ascii_case("SKILL.md"))
}

fn parent_dir(path: &str) -> String {
    path.rsplit_once('/')
        .map(|(d, _)| d.to_string())
        .unwrap_or_default()
}

fn last_segment(dir: &str) -> &str {
    dir.rsplit('/').next().unwrap_or(dir)
}

fn is_inside(path: &str, dir: &str) -> bool {
    dir.is_empty() || path.starts_with(&format!("{dir}/"))
}

/// Reads `name` and `description` from a SKILL.md front matter block.
pub fn front_matter(text: &str) -> (Option<String>, Option<String>) {
    let text = text.trim_start_matches('\u{feff}');
    let mut lines = text.lines();
    if lines.next().map(str::trim) != Some("---") {
        return (None, None);
    }
    let block: Vec<&str> = lines.take_while(|l| l.trim() != "---").collect();
    let field = |key: &str| -> Option<String> {
        let i = block.iter().position(|l| {
            l.strip_prefix(key)
                .is_some_and(|r| r.trim_start().starts_with(':'))
        })?;
        let value = block[i][key.len()..].trim_start()[1..].trim();
        let value = if matches!(value, ">" | "|" | ">-" | "|-" | "") {
            block[i + 1..]
                .iter()
                .take_while(|l| l.starts_with(' ') || l.starts_with('\t'))
                .map(|l| l.trim())
                .collect::<Vec<_>>()
                .join(" ")
        } else {
            value.trim_matches(|c| c == '"' || c == '\'').to_string()
        };
        (!value.is_empty()).then_some(value)
    };
    (field("name"), field("description"))
}

/// Keeps a folder name safe on every platform.
pub fn safe_name(name: &str) -> String {
    let cleaned: String = name
        .trim()
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.') {
                c
            } else {
                '-'
            }
        })
        .collect();
    let cleaned = cleaned.trim_matches(|c| c == '-' || c == '.').to_string();
    if cleaned.is_empty() {
        "skill".into()
    } else {
        cleaned.chars().take(80).collect()
    }
}

fn raw_url(owner: &str, repo: &str, git_ref: &str, path: &str) -> String {
    format!(
        "{GITHUB_RAW}/{}/{}/{}/{}",
        encode(owner),
        encode(repo),
        encode_path(git_ref),
        encode_path(path)
    )
}

pub async fn scan(source: String) -> Result<RepoScan, String> {
    let r = parse_source(&source)?;
    let http = client()?;
    let git_ref = r.git_ref.clone().unwrap_or_else(|| "HEAD".into());
    let url = format!(
        "{GITHUB_API}/repos/{}/{}/git/trees/{}?recursive=1",
        encode(&r.owner),
        encode(&r.repo),
        encode_path(&git_ref)
    );
    let res = http
        .get(url)
        .header("accept", "application/vnd.github+json")
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if !res.status().is_success() {
        return Err(http_error(res.status()));
    }
    let tree: Tree = res.json().await.map_err(|e| e.to_string())?;
    let blobs: Vec<&TreeEntry> = tree.tree.iter().filter(|e| e.kind == "blob").collect();

    let mut dirs: Vec<String> = blobs
        .iter()
        .filter(|e| is_skill_file(&e.path))
        .map(|e| parent_dir(&e.path))
        .filter(|d| r.path.is_empty() || *d == r.path || is_inside(d, &r.path))
        .collect();
    dirs.sort();
    dirs.dedup();

    let mut skills = Vec::new();
    let mut too_large = Vec::new();
    for dir in &dirs {
        // A skill's files, minus those that belong to another skill nested inside it.
        let nested: Vec<&String> = dirs
            .iter()
            .filter(|d| *d != dir && is_inside(d, dir))
            .collect();
        let files: Vec<&TreeEntry> = blobs
            .iter()
            .copied()
            .filter(|e| is_inside(&e.path, dir) && !nested.iter().any(|n| is_inside(&e.path, n)))
            .collect();
        let size: u64 = files.iter().map(|e| e.size).sum();
        let fallback = if dir.is_empty() {
            r.repo.clone()
        } else {
            last_segment(dir).to_string()
        };
        if files.len() > MAX_FILES || size > MAX_BYTES {
            too_large.push(fallback);
            continue;
        }
        skills.push(RemoteSkill {
            name: fallback,
            description: None,
            dir: dir.clone(),
            files: files.iter().map(|e| e.path.clone()).collect(),
            size,
        });
    }

    // Names and descriptions come from each SKILL.md (raw files don't count against the API limit).
    let reads: Vec<_> = skills
        .iter()
        .take(MAX_DESCRIBED)
        .map(|s| {
            let file = s
                .files
                .iter()
                .find(|f| is_skill_file(f) && parent_dir(f) == s.dir)
                .cloned();
            let http = http.clone();
            let (owner, repo, git_ref) = (r.owner.clone(), r.repo.clone(), git_ref.clone());
            async move {
                let file = file?;
                let res = http
                    .get(raw_url(&owner, &repo, &git_ref, &file))
                    .send()
                    .await
                    .ok()?;
                if !res.status().is_success() {
                    return None;
                }
                Some(front_matter(&res.text().await.ok()?))
            }
        })
        .collect();
    let metas = join_all(reads).await;
    for (skill, meta) in skills.iter_mut().zip(metas) {
        if let Some((name, description)) = meta {
            if let Some(n) = name {
                skill.name = n;
            }
            skill.description = description;
        }
    }

    if let Some(want) = &r.name {
        let want = want.to_ascii_lowercase();
        let matches = |s: &RemoteSkill| {
            s.name.to_ascii_lowercase() == want || last_segment(&s.dir).to_ascii_lowercase() == want
        };
        if skills.iter().any(matches) {
            skills.retain(matches);
        }
    }

    Ok(RepoScan {
        owner: r.owner,
        repo: r.repo,
        git_ref,
        skills,
        too_large,
    })
}

// ── Installing ─────────────────────────────────────────────────────────────

fn home() -> Option<PathBuf> {
    std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" }).map(PathBuf::from)
}

/// OpenCode's global skills folder.
pub fn global_root() -> Result<PathBuf, String> {
    let base = std::env::var_os("XDG_CONFIG_HOME")
        .map(PathBuf::from)
        .filter(|p| p.is_absolute())
        .or_else(|| home().map(|h| h.join(".config")))
        .ok_or("could not find the home folder")?;
    Ok(base.join("opencode").join("skills"))
}

// ── Light agent for local models ────────────────────────────────────────────

/// ID of the OpenCode agent NoryxGUI manages for local models.
pub const LIGHT_AGENT: &str = "noryx-light";

fn light_agent_path() -> Result<PathBuf, String> {
    let opencode = global_root()?
        .parent()
        .map(Path::to_path_buf)
        .ok_or("could not find the OpenCode config folder")?;
    Ok(opencode.join("agents").join(format!("{LIGHT_AGENT}.md")))
}

/// A skill ID that is safe to put in YAML: letters, digits and `-_.:/@`.
pub fn valid_skill_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 120
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.' | ':' | '/' | '@'))
}

/// The agent file: like Build, but every skill is hidden except the ones in `keep`.
/// An empty body keeps OpenCode's own instructions.
pub fn light_agent_markdown(keep: &[String]) -> String {
    let mut out = [
        "---",
        "description: Build with only the skills you chose, for local models. Managed by NoryxGUI; changes here are overwritten.",
        "mode: primary",
        "hidden: true",
        "permissions:",
        "  - action: skill",
        "    resource: \"*\"",
        "    effect: deny",
        "",
    ]
    .join("\n");
    for id in keep {
        out.push_str(&format!(
            "  - action: skill\n    resource: \"{id}\"\n    effect: allow\n"
        ));
    }
    out.push_str("---\n");
    out
}

/// Writes the light agent (only when its content changes, so OpenCode doesn't reload for nothing).
pub fn write_light_agent(keep: &[String]) -> Result<(), String> {
    if keep.len() > 200 || keep.iter().any(|k| !valid_skill_id(k)) {
        return Err("bad-skill".into());
    }
    let mut keep: Vec<String> = keep.to_vec();
    keep.sort();
    keep.dedup();
    let path = light_agent_path()?;
    let text = light_agent_markdown(&keep);
    if std::fs::read_to_string(&path).ok().as_deref() == Some(text.as_str()) {
        return Ok(());
    }
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    std::fs::write(&path, text).map_err(|e| e.to_string())
}

pub fn remove_light_agent() -> Result<(), String> {
    match std::fs::remove_file(light_agent_path()?) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(e.to_string()),
    }
}

pub fn project_root(project: &str) -> Result<PathBuf, String> {
    let dir = PathBuf::from(project);
    if !dir.is_absolute() || !dir.is_dir() {
        return Err("the project folder does not exist".into());
    }
    Ok(dir.join(".opencode").join("skills"))
}

/// A repository path inside `dir`, as a relative path with only normal components.
fn relative_inside(path: &str, dir: &str) -> Option<PathBuf> {
    if !is_inside(path, dir) || path.contains('\\') || path.contains(':') {
        return None;
    }
    let rel = if dir.is_empty() {
        path
    } else {
        &path[dir.len() + 1..]
    };
    let p = PathBuf::from(rel);
    p.components()
        .all(|c| matches!(c, Component::Normal(_)))
        .then_some(p)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InstallSkill {
    pub owner: String,
    pub repo: String,
    pub git_ref: String,
    pub skills: Vec<RemoteSkill>,
    /// "global" or a project folder.
    pub target: String,
}

/// What an install will do, checked before anything is downloaded. Shown in the native
/// confirmation, so it is built from the request here and not from page text.
pub struct InstallPlan {
    pub root: PathBuf,
    pub names: Vec<String>,
    /// Names that are already installed and will be replaced.
    pub replaces: Vec<String>,
}

pub fn plan(req: &InstallSkill) -> Result<InstallPlan, String> {
    if !is_repo_slug(&format!("{}/{}", req.owner, req.repo))
        || req.git_ref.split('/').any(|p| p == ".." || p.is_empty())
    {
        return Err("bad-link".into());
    }
    if req.skills.is_empty() || req.skills.len() > 200 {
        return Err("not-a-skill".into());
    }
    for s in &req.skills {
        if s.files.is_empty()
            || s.files.len() > MAX_FILES
            || !s.files.iter().any(|f| is_skill_file(f))
        {
            return Err("not-a-skill".into());
        }
        if s.files.iter().any(|f| relative_inside(f, &s.dir).is_none()) {
            return Err("not-a-skill".into());
        }
    }
    let root = if req.target == "global" {
        global_root()?
    } else {
        project_root(&req.target)?
    };
    let names: Vec<String> = req.skills.iter().map(|s| safe_name(&s.name)).collect();
    let replaces = names
        .iter()
        .filter(|n| root.join(n).exists())
        .cloned()
        .collect();
    Ok(InstallPlan {
        root,
        names,
        replaces,
    })
}

/// Downloads every skill in the request. Call `plan` (and confirm) first.
pub async fn install(req: InstallSkill) -> Result<Vec<String>, String> {
    let InstallPlan { root, .. } = plan(&req)?;
    let mut done = Vec::new();
    for skill in &req.skills {
        done.push(install_one(&req, skill, &root).await?);
    }
    Ok(done)
}

async fn install_one(req: &InstallSkill, s: &RemoteSkill, root: &Path) -> Result<String, String> {
    let files: Vec<(String, PathBuf)> = s
        .files
        .iter()
        .map(|f| relative_inside(f, &s.dir).map(|rel| (f.clone(), rel)))
        .collect::<Option<_>>()
        .ok_or("not-a-skill")?;
    let name = safe_name(&s.name);
    let dest = root.join(&name);
    std::fs::create_dir_all(root).map_err(|e| e.to_string())?;
    let staging = root.join(format!(".{name}.installing"));
    let _ = std::fs::remove_dir_all(&staging);

    let result = async {
        let http = client()?;
        let mut total = 0u64;
        for (path, rel) in &files {
            let res = http
                .get(raw_url(&req.owner, &req.repo, &req.git_ref, path))
                .send()
                .await
                .map_err(|e| e.to_string())?;
            if !res.status().is_success() {
                return Err(http_error(res.status()));
            }
            let bytes = res.bytes().await.map_err(|e| e.to_string())?;
            total += bytes.len() as u64;
            if total > MAX_BYTES {
                return Err("too-large".into());
            }
            let out = staging.join(rel);
            if let Some(parent) = out.parent() {
                std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
            }
            std::fs::write(&out, &bytes).map_err(|e| e.to_string())?;
        }
        if dest.exists() {
            std::fs::remove_dir_all(&dest).map_err(|e| e.to_string())?;
        }
        std::fs::rename(&staging, &dest).map_err(|e| e.to_string())
    }
    .await;
    if result.is_err() {
        let _ = std::fs::remove_dir_all(&staging);
    }
    result.map(|_| dest.to_string_lossy().into_owned())
}

/// True when `dir` is a skill folder NoryxGUI may delete: inside the global skills folder
/// or a project's `.opencode/skills` folder.
fn removable(dir: &Path) -> Result<bool, String> {
    let dir = dunce(dir.canonicalize().map_err(|e| e.to_string())?);
    if !dir.join("SKILL.md").is_file() && !dir.join("skill.md").is_file() {
        return Ok(false);
    }
    if let Ok(global) = global_root().and_then(|g| g.canonicalize().map_err(|e| e.to_string())) {
        let global = dunce(global);
        if dir != global && dir.starts_with(&global) {
            return Ok(true);
        }
    }
    let parts: Vec<String> = dir
        .components()
        .map(|c| c.as_os_str().to_string_lossy().to_lowercase())
        .collect();
    Ok(parts
        .windows(2)
        .take(parts.len().saturating_sub(2))
        .any(|w| w[0] == ".opencode" && w[1] == "skills"))
}

/// Strips the `\\?\` prefix Windows adds to canonical paths.
fn dunce(p: PathBuf) -> PathBuf {
    let s = p.to_string_lossy();
    match s.strip_prefix(r"\\?\") {
        Some(rest) if !rest.starts_with("UNC") => PathBuf::from(rest),
        _ => p,
    }
}

/// Whether a skill (given by its SKILL.md path) can be removed by NoryxGUI.
pub fn can_remove(skill_file: &str) -> bool {
    Path::new(skill_file)
        .parent()
        .is_some_and(|d| removable(d).unwrap_or(false))
}

/// Deletes an installed skill, given the path of its SKILL.md.
pub fn remove(skill_file: &str) -> Result<(), String> {
    let dir = Path::new(skill_file).parent().ok_or("not-removable")?;
    if !removable(dir)? {
        return Err("not-removable".into());
    }
    std::fs::remove_dir_all(dir).map_err(|e| e.to_string())
}

// ── Plugins ────────────────────────────────────────────────────────────────

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct PluginHit {
    pub name: String,
    pub version: String,
    pub description: Option<String>,
    pub weekly_downloads: u64,
    pub homepage: Option<String>,
}

pub async fn search_plugins(query: String) -> Result<Vec<PluginHit>, String> {
    let text = format!("keywords:opencode-plugin {}", query.trim());
    let url = format!("{NPM_SEARCH}?text={}&size=25", encode(text.trim()));
    let res = client()?.get(url).send().await.map_err(|e| e.to_string())?;
    if !res.status().is_success() {
        return Err(match http_error(res.status()).as_str() {
            "rate-limited" => "search-limited".into(),
            other => other.to_string(),
        });
    }
    let body: Value = res.json().await.map_err(|e| e.to_string())?;
    Ok(body["objects"]
        .as_array()
        .map(|list| {
            list.iter()
                .filter_map(|o| {
                    let p = &o["package"];
                    Some(PluginHit {
                        name: p["name"].as_str()?.to_string(),
                        version: p["version"].as_str().unwrap_or_default().to_string(),
                        description: p["description"].as_str().map(str::to_string),
                        weekly_downloads: o["downloads"]["weekly"].as_u64().unwrap_or(0),
                        homepage: p["links"]["npm"]
                            .as_str()
                            .or(p["links"]["homepage"].as_str())
                            .map(str::to_string),
                    })
                })
                .collect()
        })
        .unwrap_or_default())
}

/// An npm or Git package specifier: no spaces, no flags, nothing a shell could read.
pub fn valid_package(spec: &str) -> bool {
    let s = spec.trim();
    !s.is_empty()
        && s.len() <= 300
        && !s.starts_with('-')
        && s.chars().all(|c| {
            c.is_ascii_graphic()
                && !matches!(
                    c,
                    '"' | '\'' | '`' | '$' | ';' | '&' | '|' | '<' | '>' | '\\'
                )
        })
}

/// Runs `opencode plugin <add|remove> <package>`.
pub async fn plugin_command(executable: &str, action: &str, package: &str) -> Result<(), String> {
    if !matches!(action, "add" | "remove") || !valid_package(package) {
        return Err("bad-package".into());
    }
    let exe = Path::new(executable);
    if !exe.is_file() || !crate::detect::has_valid_name(exe) {
        return Err("OpenCode was not found".into());
    }
    let mut cmd = Command::new(exe);
    cmd.args(["plugin", action, package.trim()])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    crate::detect::hide_window(&mut cmd);
    let out = tokio::time::timeout(Duration::from_secs(240), cmd.output())
        .await
        .map_err(|_| "timed out".to_string())?
        .map_err(|e| e.to_string())?;
    if out.status.success() {
        return Ok(());
    }
    let text = format!(
        "{}\n{}",
        String::from_utf8_lossy(&out.stderr),
        String::from_utf8_lossy(&out.stdout)
    );
    let line = text
        .lines()
        .map(str::trim)
        .find(|l| !l.is_empty() && !l.starts_with("at "))
        .unwrap_or("failed")
        .to_string();
    Err(line)
}

// ── Project stack (for suggestions) ────────────────────────────────────────

fn read_small(path: &Path) -> String {
    match std::fs::metadata(path) {
        Ok(m) if m.is_file() && m.len() <= 2 * 1024 * 1024 => {
            std::fs::read_to_string(path).unwrap_or_default()
        }
        _ => String::new(),
    }
}

/// Tags for what a project is built with, read from well-known files at its root
/// (and one level down, for repositories like `app/` + `server/`).
pub fn project_stack(project: &str) -> Vec<String> {
    let root = PathBuf::from(project);
    if !root.is_absolute() || !root.is_dir() {
        return Vec::new();
    }
    let mut dirs = vec![root.clone()];
    if let Ok(entries) = std::fs::read_dir(&root) {
        for e in entries.flatten().take(200) {
            let name = e.file_name().to_string_lossy().to_string();
            if e.path().is_dir()
                && !name.starts_with('.')
                && !matches!(
                    name.as_str(),
                    "node_modules" | "target" | "dist" | "build" | "vendor"
                )
            {
                dirs.push(e.path());
            }
        }
    }
    let mut tags: Vec<&str> = Vec::new();
    let add = |t: &'static str, tags: &mut Vec<&str>| {
        if !tags.contains(&t) {
            tags.push(t);
        }
    };
    for dir in dirs.iter().take(40) {
        let pkg = read_small(&dir.join("package.json"));
        if !pkg.is_empty() {
            let v: Value = serde_json::from_str(&pkg).unwrap_or(Value::Null);
            let mut deps: Vec<String> = Vec::new();
            for key in ["dependencies", "devDependencies", "peerDependencies"] {
                if let Some(o) = v[key].as_object() {
                    deps.extend(o.keys().cloned());
                }
            }
            let has = |n: &str| {
                deps.iter()
                    .any(|d| d == n || d.starts_with(&format!("{n}/")))
            };
            add("node", &mut tags);
            if has("typescript") {
                add("typescript", &mut tags);
            }
            for (dep, tag) in [
                ("next", "nextjs"),
                ("react-native", "react-native"),
                ("expo", "react-native"),
                ("react", "react"),
                ("vue", "vue"),
                ("nuxt", "vue"),
                ("svelte", "svelte"),
                ("@angular/core", "angular"),
                ("tailwindcss", "tailwind"),
                ("@tauri-apps/api", "tauri"),
                ("electron", "electron"),
                ("express", "node-api"),
                ("@nestjs/core", "node-api"),
                ("prisma", "database"),
                ("drizzle-orm", "database"),
                ("vitest", "testing"),
                ("jest", "testing"),
                ("@playwright/test", "testing"),
            ] {
                if has(dep) {
                    add(tag, &mut tags);
                }
            }
        }
        if dir.join("Cargo.toml").is_file() {
            add("rust", &mut tags);
        }
        if dir.join("tauri.conf.json").is_file() {
            add("tauri", &mut tags);
        }
        let py = format!(
            "{}{}",
            read_small(&dir.join("pyproject.toml")),
            read_small(&dir.join("requirements.txt"))
        )
        .to_lowercase();
        if !py.is_empty() || dir.join("setup.py").is_file() {
            add("python", &mut tags);
            for (dep, tag) in [
                ("django", "django"),
                ("fastapi", "fastapi"),
                ("flask", "flask"),
            ] {
                if py.contains(dep) {
                    add(tag, &mut tags);
                }
            }
        }
        for (file, tag) in [
            ("go.mod", "go"),
            ("pubspec.yaml", "flutter"),
            ("Gemfile", "ruby"),
            ("composer.json", "php"),
            ("pom.xml", "java"),
            ("build.gradle", "java"),
            ("build.gradle.kts", "kotlin"),
            ("Package.swift", "swift"),
            ("Dockerfile", "docker"),
            ("docker-compose.yml", "docker"),
            ("compose.yaml", "docker"),
        ] {
            if dir.join(file).is_file() {
                add(tag, &mut tags);
            }
        }
        if let Ok(entries) = std::fs::read_dir(dir) {
            if entries.flatten().take(300).any(|e| {
                let n = e.file_name().to_string_lossy().to_lowercase();
                n.ends_with(".csproj") || n.ends_with(".sln")
            }) {
                add("dotnet", &mut tags);
            }
        }
    }
    tags.into_iter().map(str::to_string).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_sources() {
        let r = parse_source("vercel-labs/agent-skills").unwrap();
        assert_eq!(
            (
                r.owner.as_str(),
                r.repo.as_str(),
                r.git_ref,
                r.path.as_str(),
                r.name
            ),
            ("vercel-labs", "agent-skills", None, "", None)
        );

        let r = parse_source("vercel-labs/agent-skills/react-best-practices").unwrap();
        assert_eq!(r.name.as_deref(), Some("react-best-practices"));

        let r = parse_source("https://github.com/anthropics/skills/tree/main/skills/pdf/").unwrap();
        assert_eq!(
            (r.git_ref.as_deref(), r.path.as_str()),
            (Some("main"), "skills/pdf")
        );

        let r = parse_source("github.com/a/b/blob/dev/x/SKILL.md").unwrap();
        assert_eq!((r.git_ref.as_deref(), r.path.as_str()), (Some("dev"), "x"));

        let r = parse_source("https://github.com/a/b.git").unwrap();
        assert_eq!(r.repo, "b");

        let r = parse_source("https://skills.sh/a/b/c").unwrap();
        assert_eq!(r.name.as_deref(), Some("c"));

        for bad in [
            "react",
            "https://example.com/a/b",
            "a/b c",
            "../x/y",
            "https://github.com/a/b/tree/main/../../x",
            "https://github.com/a/b/issues",
        ] {
            assert!(parse_source(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn reads_front_matter() {
        let (n, d) = front_matter("---\nname: pdf\ndescription: \"Read PDFs\"\n---\n# x");
        assert_eq!(
            (n.as_deref(), d.as_deref()),
            (Some("pdf"), Some("Read PDFs"))
        );
        let (n, d) =
            front_matter("---\nname: a\ndescription: >\n  line one\n  line two\nlicense: MIT\n---");
        assert_eq!(
            (n.as_deref(), d.as_deref()),
            (Some("a"), Some("line one line two"))
        );
        assert_eq!(front_matter("# no front matter"), (None, None));
    }

    #[test]
    fn keeps_paths_inside_the_skill() {
        assert_eq!(
            relative_inside("skills/pdf/SKILL.md", "skills/pdf"),
            Some(PathBuf::from("SKILL.md"))
        );
        assert_eq!(
            relative_inside("README.md", ""),
            Some(PathBuf::from("README.md"))
        );
        assert_eq!(relative_inside("skills/pdfx/a", "skills/pdf"), None);
        assert_eq!(relative_inside("skills/pdf/../../evil", "skills/pdf"), None);
        assert_eq!(relative_inside("skills/pdf/C:/x", "skills/pdf"), None);
        assert_eq!(safe_name("My Skill!"), "My-Skill");
        assert_eq!(safe_name(".."), "skill");
    }

    #[test]
    fn writes_a_light_agent_that_hides_skills() {
        let md = light_agent_markdown(&["caveman".into(), "code-review".into()]);
        assert!(md.starts_with("---\n") && md.ends_with("---\n"));
        assert!(md.contains("mode: primary") && md.contains("hidden: true"));
        let deny = md.find("resource: \"*\"\n    effect: deny").unwrap();
        let allow = md.find("resource: \"caveman\"\n    effect: allow").unwrap();
        // The deny-all rule comes first; the last matching rule wins.
        assert!(deny < allow);
        assert!(valid_skill_id("ecc/accessibility"));
        assert!(!valid_skill_id("bad\"id"));
        assert!(!valid_skill_id("a\nb"));
        assert!(!valid_skill_id(""));
    }

    #[test]
    fn checks_package_names() {
        assert!(valid_package("opencode-wakatime"));
        assert!(valid_package("@scope/pkg@1.2.3"));
        assert!(valid_package("github:user/repo"));
        assert!(!valid_package("--global"));
        assert!(!valid_package("a b"));
        assert!(!valid_package("a;rm"));
        assert!(!valid_package(""));
    }

    #[test]
    fn detects_the_project_stack() {
        let dir = std::env::temp_dir().join(format!("noryx-stack-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("src-tauri")).unwrap();
        std::fs::write(
            dir.join("package.json"),
            r#"{"dependencies":{"react":"19","@tauri-apps/api":"2"},"devDependencies":{"typescript":"5","tailwindcss":"4"}}"#,
        )
        .unwrap();
        std::fs::write(dir.join("src-tauri").join("Cargo.toml"), "[package]").unwrap();
        let tags = project_stack(dir.to_str().unwrap());
        for t in ["node", "typescript", "react", "tailwind", "tauri", "rust"] {
            assert!(tags.contains(&t.to_string()), "{t} in {tags:?}");
        }
        assert!(!tags.contains(&"python".to_string()));
        let _ = std::fs::remove_dir_all(&dir);
        assert!(project_stack("relative/path").is_empty());
    }
}
