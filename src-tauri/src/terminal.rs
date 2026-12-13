//! Terminals for the IDE window. Each one is a shell running in a pseudo console (ConPTY on
//! Windows) started in the project folder. Output is streamed to the page over a channel;
//! the page only chooses a shell from a fixed list, never a program path.

use portable_pty::{native_pty_system, ChildKiller, CommandBuilder, MasterPty, PtySize};
use serde::Serialize;
use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::PathBuf;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::ipc::Channel;

#[derive(Clone, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum TermEvent {
    Data { data: String },
    Exit { code: Option<u32> },
}

#[derive(Serialize)]
pub struct Shell {
    pub id: &'static str,
    pub name: &'static str,
}

struct Session {
    master: Box<dyn MasterPty + Send>,
    writer: Box<dyn Write + Send>,
    killer: Box<dyn ChildKiller + Send + Sync>,
}

#[derive(Default)]
pub struct Terminals {
    sessions: Arc<Mutex<HashMap<u32, Session>>>,
    next: AtomicU32,
}

fn exists_on_path(exe: &str) -> Option<PathBuf> {
    let path = std::env::var_os("PATH")?;
    std::env::split_paths(&path)
        .map(|dir| dir.join(exe))
        .find(|p| p.is_file())
}

/// Shell ids and the program each runs. Only programs found on this computer are listed.
fn program(id: &str) -> Option<(PathBuf, Vec<&'static str>)> {
    #[cfg(windows)]
    {
        let sys = PathBuf::from(std::env::var_os("SystemRoot").unwrap_or_else(|| "C:\\Windows".into()));
        let found = |p: PathBuf| p.is_file().then_some(p);
        match id {
            "powershell" => found(sys.join("System32\\WindowsPowerShell\\v1.0\\powershell.exe"))
                .map(|p| (p, vec!["-NoLogo"])),
            "pwsh" => exists_on_path("pwsh.exe").map(|p| (p, vec!["-NoLogo"])),
            "cmd" => found(sys.join("System32\\cmd.exe")).map(|p| (p, vec![])),
            "gitbash" => {
                let base = std::env::var_os("ProgramFiles").map(PathBuf::from).unwrap_or_else(|| "C:\\Program Files".into());
                found(base.join("Git\\bin\\bash.exe")).map(|p| (p, vec!["--login", "-i"]))
            }
            "wsl" => found(sys.join("System32\\wsl.exe")).map(|p| (p, vec![])),
            _ => None,
        }
    }
    #[cfg(not(windows))]
    {
        match id {
            "default" => {
                let sh = std::env::var("SHELL").unwrap_or_else(|_| "/bin/sh".into());
                Some((PathBuf::from(sh), vec!["-l"]))
            }
            "bash" => exists_on_path("bash").map(|p| (p, vec!["-l"])),
            "zsh" => exists_on_path("zsh").map(|p| (p, vec!["-l"])),
            "fish" => exists_on_path("fish").map(|p| (p, vec!["-l"])),
            _ => None,
        }
    }
}

#[cfg(windows)]
const SHELLS: &[(&str, &str)] = &[
    ("powershell", "PowerShell"),
    ("pwsh", "PowerShell 7"),
    ("cmd", "Command Prompt"),
    ("gitbash", "Git Bash"),
    ("wsl", "WSL"),
];
#[cfg(not(windows))]
const SHELLS: &[(&str, &str)] = &[("default", "Default shell"), ("bash", "bash"), ("zsh", "zsh"), ("fish", "fish")];

pub fn shells() -> Vec<Shell> {
    SHELLS
        .iter()
        .filter(|(id, _)| program(id).is_some())
        .map(|&(id, name)| Shell { id, name })
        .collect()
}

/// Splits `buf` at the end of the last complete UTF-8 character; the rest waits for the next read.
pub(crate) fn take_utf8(buf: &mut Vec<u8>) -> String {
    let cut = match std::str::from_utf8(buf) {
        Ok(_) => buf.len(),
        Err(e) if e.error_len().is_none() => e.valid_up_to(),
        Err(_) => buf.len(), // really invalid bytes: show them as replacement characters
    };
    let rest = buf.split_off(cut);
    let text = String::from_utf8_lossy(buf).into_owned();
    *buf = rest;
    text
}

impl Terminals {
    pub fn spawn(&self, root: &str, shell: &str, cols: u16, rows: u16, out: Channel<TermEvent>) -> Result<u32, String> {
        let cwd = crate::workspace::resolve_root(root)?;
        let (exe, args) = program(shell)
            .or_else(|| SHELLS.iter().find_map(|(id, _)| program(id)))
            .ok_or("no shell found")?;

        let pair = native_pty_system()
            .openpty(PtySize { rows: rows.max(2), cols: cols.max(10), pixel_width: 0, pixel_height: 0 })
            .map_err(|e| e.to_string())?;
        let mut cmd = CommandBuilder::new(exe);
        cmd.args(args);
        cmd.cwd(crate::workspace::plain(&cwd));
        cmd.env("TERM", "xterm-256color");
        cmd.env("COLORTERM", "truecolor");
        cmd.env("TERM_PROGRAM", "NoryxGUI");
        let mut child = pair.slave.spawn_command(cmd).map_err(|e| e.to_string())?;
        drop(pair.slave);

        let mut reader = pair.master.try_clone_reader().map_err(|e| e.to_string())?;
        let writer = pair.master.take_writer().map_err(|e| e.to_string())?;
        let killer = child.clone_killer();
        let id = self.next.fetch_add(1, Ordering::SeqCst) + 1;
        self.sessions
            .lock()
            .map_err(|e| e.to_string())?
            .insert(id, Session { master: pair.master, writer, killer });

        let code: Arc<Mutex<Option<Option<u32>>>> = Arc::default();

        // Waits for the shell to end, then closes the pseudo console so the reader stops.
        let done = code.clone();
        let sessions = self.sessions.clone();
        std::thread::spawn(move || {
            let status = child.wait().ok().map(|s| s.exit_code());
            if let Ok(mut c) = done.lock() {
                *c = Some(status);
            }
            if let Ok(mut map) = sessions.lock() {
                map.remove(&id);
            }
        });

        std::thread::spawn(move || {
            let mut buf = [0u8; 16 * 1024];
            let mut pending = Vec::new();
            loop {
                match reader.read(&mut buf) {
                    Ok(0) | Err(_) => break,
                    Ok(n) => {
                        pending.extend_from_slice(&buf[..n]);
                        let text = take_utf8(&mut pending);
                        if !text.is_empty() && out.send(TermEvent::Data { data: text }).is_err() {
                            break;
                        }
                    }
                }
            }
            if !pending.is_empty() {
                let _ = out.send(TermEvent::Data { data: String::from_utf8_lossy(&pending).into_owned() });
            }
            // The exit code is set just before the console closes; give it a moment.
            let mut exit = None;
            for _ in 0..20 {
                if let Some(c) = code.lock().ok().and_then(|c| *c) {
                    exit = c;
                    break;
                }
                std::thread::sleep(Duration::from_millis(25));
            }
            let _ = out.send(TermEvent::Exit { code: exit });
        });

        Ok(id)
    }

    pub fn write(&self, id: u32, data: &str) -> Result<(), String> {
        let mut map = self.sessions.lock().map_err(|e| e.to_string())?;
        let s = map.get_mut(&id).ok_or("terminal closed")?;
        s.writer.write_all(data.as_bytes()).map_err(|e| e.to_string())?;
        s.writer.flush().map_err(|e| e.to_string())
    }

    pub fn resize(&self, id: u32, cols: u16, rows: u16) -> Result<(), String> {
        let map = self.sessions.lock().map_err(|e| e.to_string())?;
        let s = map.get(&id).ok_or("terminal closed")?;
        s.master
            .resize(PtySize { rows: rows.max(2), cols: cols.max(10), pixel_width: 0, pixel_height: 0 })
            .map_err(|e| e.to_string())
    }

    pub fn kill(&self, id: u32) {
        let session = self.sessions.lock().ok().and_then(|mut m| m.remove(&id));
        if let Some(mut s) = session {
            let _ = s.killer.kill();
        }
    }

    pub fn kill_all(&self) {
        let all: Vec<Session> = self.sessions.lock().map(|mut m| m.drain().map(|(_, s)| s).collect()).unwrap_or_default();
        for mut s in all {
            let _ = s.killer.kill();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::take_utf8;

    #[test]
    fn keeps_split_characters_for_the_next_read() {
        let bytes = "aé✓".as_bytes();
        let mut buf = bytes[..bytes.len() - 1].to_vec();
        assert_eq!(take_utf8(&mut buf), "aé");
        assert_eq!(buf.len(), 2);
        buf.push(bytes[bytes.len() - 1]);
        assert_eq!(take_utf8(&mut buf), "✓");
        assert!(buf.is_empty());
    }

    #[test]
    fn replaces_invalid_bytes() {
        let mut buf = vec![b'a', 0xff, b'b'];
        assert_eq!(take_utf8(&mut buf), "a\u{fffd}b");
    }
}
