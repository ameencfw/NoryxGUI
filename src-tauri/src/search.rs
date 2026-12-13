//! Search in files for the IDE (Ctrl+Shift+F). Walks the project like quick open does,
//! skipping heavy folders, binary files and very large files.

use crate::workspace::{relative, resolve_root, HEAVY_DIRS, MAX_FILES};
use regex::{Regex, RegexBuilder};
use serde::{Deserialize, Serialize};

const MAX_HITS: usize = 2000;
const MAX_FILE_BYTES: u64 = 1024 * 1024;
const PREVIEW_BEFORE: usize = 60;
const PREVIEW_MAX: usize = 240;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Query {
    pub text: String,
    #[serde(default)]
    pub case_sensitive: bool,
    #[serde(default)]
    pub whole_word: bool,
    #[serde(default)]
    pub regex: bool,
    /// Comma separated globs, like "src/**, *.ts". Empty = every file.
    #[serde(default)]
    pub include: String,
    #[serde(default)]
    pub exclude: String,
}

#[derive(Serialize)]
pub struct Hit {
    /// 1-based line number.
    pub line: u32,
    /// Start and length of the match in the full line, in UTF-16 units (as the editor counts).
    pub col: u32,
    pub len: u32,
    /// Part of the line around the match, and where the match is inside it (UTF-16).
    pub preview: String,
    pub start: u32,
    pub end: u32,
}

#[derive(Serialize)]
pub struct FileHits {
    pub path: String,
    pub hits: Vec<Hit>,
}

#[derive(Serialize)]
pub struct Results {
    pub files: Vec<FileHits>,
    pub total: usize,
    /// Stopped early at MAX_HITS.
    pub truncated: bool,
}

/// A glob like "*.ts", "src/**" or "**/test/*" as a regex over "/" separated paths.
/// Without a "/", it matches the file name or any folder name in the path.
fn glob(pattern: &str) -> Option<Regex> {
    let p = pattern.trim().trim_start_matches("./");
    if p.is_empty() {
        return None;
    }
    let mut re = String::new();
    let mut chars = p.chars().peekable();
    while let Some(c) = chars.next() {
        match c {
            '*' if chars.peek() == Some(&'*') => {
                chars.next();
                if chars.peek() == Some(&'/') {
                    chars.next();
                    re.push_str("(?:.*/)?");
                } else {
                    re.push_str(".*");
                }
            }
            '*' => re.push_str("[^/]*"),
            '?' => re.push_str("[^/]"),
            c => re.push_str(&regex::escape(&c.to_string())),
        }
    }
    let full = if p.contains('/') {
        format!("^{re}(?:/.*)?$")
    } else {
        format!("(?:^|/){re}(?:/.*)?$")
    };
    RegexBuilder::new(&full).case_insensitive(true).build().ok()
}

pub(crate) fn globs(list: &str) -> Vec<Regex> {
    list.split(',').filter_map(glob).collect()
}

fn utf16_len(s: &str) -> u32 {
    s.encode_utf16().count() as u32
}

/// Byte index of the char boundary at or before `i`.
fn floor_char(s: &str, mut i: usize) -> usize {
    while i > 0 && !s.is_char_boundary(i) {
        i -= 1;
    }
    i
}

pub(crate) fn hit(line_no: usize, line: &str, from: usize, to: usize) -> Hit {
    let cut_from = floor_char(line, from.saturating_sub(PREVIEW_BEFORE));
    let cut_to = floor_char(line, (cut_from + PREVIEW_MAX).max(to).min(line.len()));
    let lead = &line[cut_from..from];
    // Leading whitespace isn't useful in a result list.
    let trimmed = lead.len() - lead.trim_start().len();
    let shown_from = cut_from + trimmed;
    let preview = &line[shown_from..cut_to];
    Hit {
        line: line_no as u32 + 1,
        col: utf16_len(&line[..from]),
        len: utf16_len(&line[from..to]),
        preview: preview.trim_end().to_string(),
        start: utf16_len(&line[shown_from..from]),
        end: utf16_len(&line[shown_from..to]),
    }
}

/// The search as a regex (plain text is escaped; whole word adds word boundaries).
pub(crate) fn query_regex(q: &Query) -> Result<Regex, String> {
    let mut pattern = if q.regex { q.text.clone() } else { regex::escape(&q.text) };
    if q.whole_word {
        pattern = format!(r"\b(?:{pattern})\b");
    }
    RegexBuilder::new(&pattern)
        .case_insensitive(!q.case_sensitive)
        .size_limit(1 << 20)
        .build()
        .map_err(|e| format!("bad-regex: {e}"))
}

pub fn search(root: &str, q: &Query) -> Result<Results, String> {
    let root = resolve_root(root)?;
    if q.text.is_empty() {
        return Ok(Results { files: vec![], total: 0, truncated: false });
    }
    let re = query_regex(q)?;
    let include = globs(&q.include);
    let exclude = globs(&q.exclude);

    let mut files = Vec::new();
    let mut total = 0;
    let mut seen = 0;
    let mut stack = vec![root.clone()];
    let mut paths = Vec::new();
    while let Some(dir) = stack.pop() {
        let Ok(items) = std::fs::read_dir(&dir) else { continue };
        for item in items.flatten() {
            let Ok(kind) = item.file_type() else { continue };
            if kind.is_dir() {
                if !HEAVY_DIRS.contains(&item.file_name().to_string_lossy().as_ref()) {
                    stack.push(item.path());
                }
            } else if kind.is_file() {
                paths.push(item.path());
            }
        }
    }
    paths.sort();

    for path in paths {
        seen += 1;
        if seen > MAX_FILES {
            break;
        }
        let Some(rel) = relative(&root, &path) else { continue };
        if (!include.is_empty() && !include.iter().any(|g| g.is_match(&rel))) || exclude.iter().any(|g| g.is_match(&rel)) {
            continue;
        }
        if path.metadata().map(|m| m.len() > MAX_FILE_BYTES).unwrap_or(true) {
            continue;
        }
        let Ok(bytes) = std::fs::read(&path) else { continue };
        if bytes[..bytes.len().min(8000)].contains(&0) {
            continue; // binary
        }
        let text = String::from_utf8_lossy(&bytes);
        let mut hits = Vec::new();
        for (n, line) in text.lines().enumerate() {
            for m in re.find_iter(line) {
                if m.start() == m.end() {
                    continue;
                }
                hits.push(hit(n, line, m.start(), m.end()));
                total += 1;
                if total >= MAX_HITS {
                    break;
                }
            }
            if total >= MAX_HITS {
                break;
            }
        }
        if !hits.is_empty() {
            files.push(FileHits { path: rel, hits });
        }
        if total >= MAX_HITS {
            return Ok(Results { files, total, truncated: true });
        }
    }
    Ok(Results { files, total, truncated: false })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn globs_match_like_vscode() {
        let ts = glob("*.ts").unwrap();
        assert!(ts.is_match("a.ts") && ts.is_match("src/lib/a.ts") && !ts.is_match("a.tsx"));
        let src = glob("src/**").unwrap();
        assert!(src.is_match("src/a/b.rs") && !src.is_match("lib/src/a.rs"));
        let folder = glob("tests").unwrap();
        assert!(folder.is_match("tests/a.rs") && folder.is_match("a/tests/b.rs") && !folder.is_match("mytests/a.rs"));
        let deep = glob("**/fixtures/*.json").unwrap();
        assert!(deep.is_match("fixtures/a.json") && deep.is_match("x/fixtures/a.json"));
    }

    #[test]
    fn columns_are_utf16_and_previews_trimmed() {
        let line = "    const é = \"✓ needle\";";
        let from = line.find("needle").unwrap();
        let h = hit(0, line, from, from + 6);
        assert_eq!(h.line, 1);
        assert_eq!(h.col, utf16_len(&line[..from]));
        assert!(h.preview.starts_with("const"));
        let p: Vec<u16> = h.preview.encode_utf16().collect();
        assert_eq!(String::from_utf16(&p[h.start as usize..h.end as usize]).unwrap(), "needle");
    }

    #[test]
    fn finds_matches_in_a_project() {
        let dir = std::env::temp_dir().join(format!("noryx-search-{}", std::process::id()));
        std::fs::create_dir_all(dir.join("src")).unwrap();
        std::fs::create_dir_all(dir.join("node_modules")).unwrap();
        std::fs::write(dir.join("src/a.ts"), "let Foo = 1;\nfoo();\n").unwrap();
        std::fs::write(dir.join("node_modules/b.ts"), "foo").unwrap();
        let q = |text: &str, case: bool, word: bool| Query {
            text: text.into(),
            case_sensitive: case,
            whole_word: word,
            regex: false,
            include: String::new(),
            exclude: String::new(),
        };
        let r = search(dir.to_str().unwrap(), &q("foo", false, false)).unwrap();
        assert_eq!(r.total, 2);
        assert_eq!(r.files[0].path, "src/a.ts");
        let r = search(dir.to_str().unwrap(), &q("foo", true, false)).unwrap();
        assert_eq!(r.total, 1);
        let r = search(dir.to_str().unwrap(), &q("Fo", false, true)).unwrap();
        assert_eq!(r.total, 0);
        std::fs::remove_dir_all(&dir).ok();
    }
}
