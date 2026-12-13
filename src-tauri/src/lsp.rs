//! Language servers for the IDE (errors, hover, go to definition, completions). Rust only
//! starts the server and moves messages; the page speaks the protocol. Servers come from a
//! fixed list and are found in the project's node_modules or on PATH, never from a path
//! the page sends.

use serde::Serialize;
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use tauri::ipc::Channel;

/// Largest message accepted from a server (a big workspace symbol list can be several MB).
const MAX_MESSAGE: usize = 64 * 1024 * 1024;

#[derive(Clone, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum LspEvent {
    Message { data: String },
    Exit,
}

#[derive(Serialize)]
pub struct Server {
    pub id: &'static str,
    pub name: &'static str,
    pub found: bool,
    /// Shown when the server isn't installed.
    pub install: &'static str,
}

struct Known {
    id: &'static str,
    name: &'static str,
    /// Programs to try, in order, with their arguments.
    programs: &'static [(&'static str, &'static [&'static str])],
    /// Look in the project's node_modules/.bin first.
    npm: bool,
    install: &'static str,
}

const KNOWN: &[Known] = &[
    Known {
        id: "typescript",
        name: "TypeScript",
        programs: &[("typescript-language-server", &["--stdio"])],
        npm: true,
        install: "npm i -g typescript-language-server typescript",
    },
    Known {
        id: "rust",
        name: "Rust",
        programs: &[("rust-analyzer", &[])],
        npm: false,
        install: "rustup component add rust-analyzer",
    },
    Known {
        id: "python",
        name: "Python",
        programs: &[("pyright-langserver", &["--stdio"]), ("basedpyright-langserver", &["--stdio"]), ("pylsp", &[])],
        npm: true,
        install: "npm i -g pyright",
    },
    Known {
        id: "go",
        name: "Go",
        programs: &[("gopls", &[])],
        npm: false,
        install: "go install golang.org/x/tools/gopls@latest",
    },
    Known {
        id: "c",
        name: "C/C++",
        programs: &[("clangd", &[])],
        npm: false,
        install: "Install clangd from LLVM",
    },
    Known {
        id: "css",
        name: "CSS",
        programs: &[("vscode-css-language-server", &["--stdio"])],
        npm: true,
        install: "npm i -g vscode-langservers-extracted",
    },
    Known {
        id: "html",
        name: "HTML",
        programs: &[("vscode-html-language-server", &["--stdio"])],
        npm: true,
        install: "npm i -g vscode-langservers-extracted",
    },
    Known {
        id: "json",
        name: "JSON",
        programs: &[("vscode-json-language-server", &["--stdio"])],
        npm: true,
        install: "npm i -g vscode-langservers-extracted",
    },
];

fn candidates(dir: &Path, name: &str) -> Vec<PathBuf> {
    if cfg!(windows) {
        ["exe", "cmd"].iter().map(|ext| dir.join(format!("{name}.{ext}"))).collect()
    } else {
        vec![dir.join(name)]
    }
}

fn locate(root: &Path, k: &Known) -> Option<(PathBuf, &'static [&'static str])> {
    let mut dirs = Vec::new();
    if k.npm {
        dirs.push(root.join("node_modules").join(".bin"));
    }
    if let Some(path) = std::env::var_os("PATH") {
        dirs.extend(std::env::split_paths(&path));
    }
    if let Some(home) = std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" }) {
        dirs.push(PathBuf::from(&home).join(".cargo").join("bin"));
        dirs.push(PathBuf::from(&home).join("go").join("bin"));
    }
    for (program, args) in k.programs {
        for dir in &dirs {
            if let Some(p) = candidates(dir, program).into_iter().find(|p| p.is_file()) {
                return Some((p, args));
            }
        }
    }
    None
}

pub fn servers(root: &str) -> Result<Vec<Server>, String> {
    let root = crate::workspace::resolve_root(root)?;
    Ok(KNOWN
        .iter()
        .map(|k| Server { id: k.id, name: k.name, found: locate(&root, k).is_some(), install: k.install })
        .collect())
}

struct Proc {
    stdin: ChildStdin,
    child: Child,
}

#[derive(Default)]
pub struct Servers {
    procs: Arc<Mutex<HashMap<u32, Proc>>>,
    next: AtomicU32,
}

/// Reads one "Content-Length" framed message. None at the end of the stream.
fn read_message(r: &mut impl BufRead) -> Option<String> {
    let mut len = None;
    loop {
        let mut line = String::new();
        if r.read_line(&mut line).ok()? == 0 {
            return None;
        }
        let line = line.trim_end();
        if line.is_empty() {
            break;
        }
        if let Some(v) = line.strip_prefix("Content-Length:") {
            len = v.trim().parse::<usize>().ok();
        }
    }
    let len = len.filter(|n| *n <= MAX_MESSAGE)?;
    let mut buf = vec![0u8; len];
    r.read_exact(&mut buf).ok()?;
    Some(String::from_utf8_lossy(&buf).into_owned())
}

impl Servers {
    pub fn start(&self, root: &str, server: &str, out: Channel<LspEvent>) -> Result<u32, String> {
        let root = crate::workspace::plain(&crate::workspace::resolve_root(root)?);
        let known = KNOWN.iter().find(|k| k.id == server).ok_or("unknown server")?;
        let (program, args) = locate(&root, known).ok_or("not-installed")?;
        let mut cmd = Command::new(program);
        cmd.args(args)
            .current_dir(&root)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x0800_0000); // no console window
        }
        let mut child = cmd.spawn().map_err(|e| e.to_string())?;
        let stdin = child.stdin.take().ok_or("no stdin")?;
        let stdout = child.stdout.take().ok_or("no stdout")?;
        let stderr = child.stderr.take();
        let id = self.next.fetch_add(1, Ordering::SeqCst) + 1;
        self.procs.lock().map_err(|e| e.to_string())?.insert(id, Proc { stdin, child });

        // Servers log to stderr; it must be read or the server blocks when the pipe fills.
        if let Some(mut err) = stderr {
            std::thread::spawn(move || {
                let mut sink = [0u8; 4096];
                while matches!(err.read(&mut sink), Ok(n) if n > 0) {}
            });
        }
        let procs = self.procs.clone();
        std::thread::spawn(move || {
            let mut reader = BufReader::new(stdout);
            while let Some(data) = read_message(&mut reader) {
                if out.send(LspEvent::Message { data }).is_err() {
                    break;
                }
            }
            if let Ok(mut map) = procs.lock() {
                if let Some(mut p) = map.remove(&id) {
                    let _ = p.child.kill();
                    let _ = p.child.wait();
                }
            }
            let _ = out.send(LspEvent::Exit);
        });
        Ok(id)
    }

    pub fn send(&self, id: u32, json: &str) -> Result<(), String> {
        let mut map = self.procs.lock().map_err(|e| e.to_string())?;
        let p = map.get_mut(&id).ok_or("server stopped")?;
        write!(p.stdin, "Content-Length: {}\r\n\r\n{json}", json.len()).map_err(|e| e.to_string())?;
        p.stdin.flush().map_err(|e| e.to_string())
    }

    pub fn stop(&self, id: u32) {
        let proc = self.procs.lock().ok().and_then(|mut m| m.remove(&id));
        if let Some(mut p) = proc {
            let _ = p.child.kill();
            std::thread::spawn(move || {
                let _ = p.child.wait();
            });
        }
    }

    pub fn stop_all(&self) {
        let ids: Vec<u32> = self.procs.lock().map(|m| m.keys().copied().collect()).unwrap_or_default();
        for id in ids {
            self.stop(id);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::read_message;
    use std::io::Cursor;

    #[test]
    fn reads_framed_messages() {
        let body = r#"{"jsonrpc":"2.0","id":1,"result":"é"}"#;
        let raw = format!("Content-Length: {}\r\nContent-Type: x\r\n\r\n{body}Content-Length: 2\r\n\r\n{{}}", body.len());
        let mut r = Cursor::new(raw.into_bytes());
        assert_eq!(read_message(&mut r).as_deref(), Some(body));
        assert_eq!(read_message(&mut r).as_deref(), Some("{}"));
        assert_eq!(read_message(&mut r), None);
    }
}
