//! A small SSH + SFTP server for tests only: files live in memory, the password is
//! "secret", and the host key comes from a fixed seed so tests can change it on purpose.

use russh::server::{Auth, Msg, Session};
use russh::{Channel, ChannelId};
use russh_sftp::protocol::{
    Attrs, Data, File, FileAttributes, Handle, Name, OpenFlags, SftpHandle, SftpString, Status, StatusCode, Version,
};
use std::collections::{BTreeMap, HashMap};
use std::sync::Arc;
use tokio::net::TcpListener;
use tokio::sync::Mutex;

#[derive(Default)]
pub struct Fs {
    pub files: BTreeMap<String, Vec<u8>>,
    pub dirs: Vec<String>,
    pub mtime: u32,
}

type SharedFs = Arc<Mutex<Fs>>;

pub async fn start(seed: u8, fs: SharedFs) -> u16 {
    let key = russh::keys::PrivateKey::from(russh::keys::ssh_key::private::Ed25519Keypair::from_seed(&[seed; 32]));
    let config = Arc::new(russh::server::Config { keys: vec![key], ..Default::default() });
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    tokio::spawn(async move {
        while let Ok((stream, _)) = listener.accept().await {
            let handler = Ssh { fs: fs.clone(), channels: Arc::default() };
            let config = config.clone();
            tokio::spawn(async move {
                if let Ok(session) = russh::server::run_stream(config, stream, handler).await {
                    let _ = session.await;
                }
            });
        }
    });
    port
}

struct Ssh {
    fs: SharedFs,
    channels: Arc<Mutex<HashMap<ChannelId, Channel<Msg>>>>,
}

impl russh::server::Handler for Ssh {
    type Error = russh::Error;

    async fn auth_password(&mut self, user: &str, password: &str) -> Result<Auth, Self::Error> {
        Ok(if user == "me" && password == "secret" { Auth::Accept } else { Auth::reject() })
    }

    async fn channel_open_session(
        &mut self,
        channel: Channel<Msg>,
        reply: russh::server::ChannelOpenHandle,
        _session: &mut Session,
    ) -> Result<(), Self::Error> {
        self.channels.lock().await.insert(channel.id(), channel);
        reply.accept().await;
        Ok(())
    }

    async fn subsystem_request(&mut self, id: ChannelId, name: &str, session: &mut Session) -> Result<(), Self::Error> {
        let channel = self.channels.lock().await.remove(&id);
        match channel {
            Some(channel) if name == "sftp" => {
                session.channel_success(id)?;
                let sftp = Sftp { fs: self.fs.clone(), handles: HashMap::new(), next: 0, listed: Vec::new() };
                russh_sftp::server::run(channel.into_stream(), sftp).await;
            }
            _ => session.channel_failure(id)?,
        }
        Ok(())
    }
}

struct Sftp {
    fs: SharedFs,
    /// Open handles: a file path, or "dir:" + a folder path.
    handles: HashMap<String, String>,
    next: u32,
    listed: Vec<String>,
}

fn ok(id: u32) -> Status {
    Status { id, status_code: StatusCode::Ok, error_message: "Ok".into(), language_tag: "en".into() }
}

fn text(s: &SftpString) -> String {
    String::from_utf8_lossy(s.as_ref()).into_owned()
}

fn handle_text(h: &SftpHandle) -> String {
    String::from_utf8_lossy(h.as_ref()).into_owned()
}

fn attrs(fs: &Fs, path: &str) -> Option<FileAttributes> {
    let mut a = FileAttributes::empty();
    if let Some(data) = fs.files.get(path) {
        a.size = Some(data.len() as u64);
        a.permissions = Some(0o100644);
    } else if fs.dirs.iter().any(|d| d == path) || path == "/" {
        a.permissions = Some(0o040755);
    } else {
        return None;
    }
    a.mtime = Some(fs.mtime);
    Some(a)
}

impl russh_sftp::server::Handler for Sftp {
    type Error = StatusCode;

    fn unimplemented(&self) -> Self::Error {
        StatusCode::OpUnsupported
    }

    async fn init(&mut self, _version: u32, _ext: HashMap<String, String>) -> Result<Version, Self::Error> {
        Ok(Version::new())
    }

    async fn realpath(&mut self, id: u32, path: SftpString) -> Result<Name, Self::Error> {
        let p = text(&path);
        let full = if p == "." || p.is_empty() { "/home/me".to_string() } else { p };
        Ok(Name { id, files: vec![File::dummy(full)] })
    }

    async fn stat(&mut self, id: u32, path: SftpString) -> Result<Attrs, Self::Error> {
        let fs = self.fs.lock().await;
        attrs(&fs, &text(&path)).map(|attrs| Attrs { id, attrs }).ok_or(StatusCode::NoSuchFile)
    }

    async fn lstat(&mut self, id: u32, path: SftpString) -> Result<Attrs, Self::Error> {
        self.stat(id, path).await
    }

    async fn opendir(&mut self, id: u32, path: SftpString) -> Result<Handle, Self::Error> {
        let p = text(&path);
        let fs = self.fs.lock().await;
        if attrs(&fs, &p).is_none() {
            return Err(StatusCode::NoSuchFile);
        }
        let prefix = format!("{}/", p.trim_end_matches('/'));
        let mut names: Vec<String> = fs
            .files
            .keys()
            .chain(fs.dirs.iter())
            .filter_map(|k| k.strip_prefix(&prefix))
            .filter(|rest| !rest.is_empty() && !rest.contains('/'))
            .map(str::to_string)
            .collect();
        names.sort();
        names.dedup();
        self.listed = names.into_iter().map(|n| format!("{prefix}{n}")).collect();
        self.next += 1;
        let h = format!("dir:{p}#{}", self.next);
        self.handles.insert(h.clone(), p);
        Ok(Handle { id, handle: h.into() })
    }

    async fn readdir(&mut self, id: u32, _handle: SftpHandle) -> Result<Name, Self::Error> {
        if self.listed.is_empty() {
            return Err(StatusCode::Eof);
        }
        let fs = self.fs.lock().await;
        let files = self
            .listed
            .drain(..)
            .map(|full| {
                let name = full.rsplit('/').next().unwrap_or("").to_string();
                File::new(name, attrs(&fs, &full).unwrap_or_else(FileAttributes::empty))
            })
            .collect();
        Ok(Name { id, files })
    }

    async fn open(&mut self, id: u32, filename: SftpString, flags: OpenFlags, _a: FileAttributes) -> Result<Handle, Self::Error> {
        let p = text(&filename);
        let mut fs = self.fs.lock().await;
        let exists = fs.files.contains_key(&p);
        if !exists && !flags.contains(OpenFlags::CREATE) {
            return Err(StatusCode::NoSuchFile);
        }
        if !exists || flags.contains(OpenFlags::TRUNCATE) {
            fs.files.insert(p.clone(), Vec::new());
            fs.mtime += 1;
        }
        self.next += 1;
        let h = format!("file:{p}#{}", self.next);
        self.handles.insert(h.clone(), p);
        Ok(Handle { id, handle: h.into() })
    }

    async fn read(&mut self, id: u32, handle: SftpHandle, offset: u64, len: u32) -> Result<Data, Self::Error> {
        let path = self.handles.get(&handle_text(&handle)).cloned().ok_or(StatusCode::Failure)?;
        let fs = self.fs.lock().await;
        let data = fs.files.get(&path).ok_or(StatusCode::NoSuchFile)?;
        let start = offset as usize;
        if start >= data.len() {
            return Err(StatusCode::Eof);
        }
        let end = (start + len as usize).min(data.len());
        Ok(Data { id, data: data[start..end].to_vec() })
    }

    async fn write(&mut self, id: u32, handle: SftpHandle, offset: u64, data: Vec<u8>) -> Result<Status, Self::Error> {
        let path = self.handles.get(&handle_text(&handle)).cloned().ok_or(StatusCode::Failure)?;
        let mut fs = self.fs.lock().await;
        let file = fs.files.get_mut(&path).ok_or(StatusCode::NoSuchFile)?;
        let start = offset as usize;
        if file.len() < start + data.len() {
            file.resize(start + data.len(), 0);
        }
        file[start..start + data.len()].copy_from_slice(&data);
        fs.mtime += 1;
        Ok(ok(id))
    }

    async fn close(&mut self, id: u32, handle: SftpHandle) -> Result<Status, Self::Error> {
        self.handles.remove(&handle_text(&handle));
        Ok(ok(id))
    }

    async fn setstat(&mut self, id: u32, _path: SftpString, _a: FileAttributes) -> Result<Status, Self::Error> {
        Ok(ok(id))
    }

    async fn remove(&mut self, id: u32, filename: SftpString) -> Result<Status, Self::Error> {
        let mut fs = self.fs.lock().await;
        fs.files.remove(&text(&filename)).map(|_| ok(id)).ok_or(StatusCode::NoSuchFile)
    }

    async fn mkdir(&mut self, id: u32, path: SftpString, _a: FileAttributes) -> Result<Status, Self::Error> {
        self.fs.lock().await.dirs.push(text(&path));
        Ok(ok(id))
    }

    async fn rename(&mut self, id: u32, old: SftpString, new: SftpString) -> Result<Status, Self::Error> {
        let mut fs = self.fs.lock().await;
        let data = fs.files.remove(&text(&old)).ok_or(StatusCode::NoSuchFile)?;
        fs.files.insert(text(&new), data);
        Ok(ok(id))
    }
}
