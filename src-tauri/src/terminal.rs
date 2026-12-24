//! The terminal panel at the bottom of Pane: a real shell (your login shell) in a
//! pseudo-terminal. Output is sent to the page as "term-data" events.

use base64::Engine;
use portable_pty::{native_pty_system, Child, CommandBuilder, MasterPty, PtySize};
use serde::Serialize;
use std::collections::HashMap;
use std::io::{Read, Write};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, State};

use super::err;

struct Session {
    master: Box<dyn MasterPty + Send>,
    writer: Box<dyn Write + Send>,
    child: Box<dyn Child + Send + Sync>,
}

#[derive(Default)]
pub struct Terminals {
    next: AtomicU32,
    sessions: Mutex<HashMap<u32, Session>>,
}

#[derive(Serialize, Clone)]
struct TermData {
    id: u32,
    /// Raw output bytes, base64-encoded (a read can end in the middle of a character).
    data: String,
}

/// Starts a shell in `cwd`. Returns the session's number.
#[tauri::command]
pub fn term_open(app: AppHandle, state: State<'_, Terminals>, cwd: String, cols: u16, rows: u16) -> Result<u32, String> {
    let pty = native_pty_system();
    let pair = pty.openpty(PtySize { rows, cols, pixel_width: 0, pixel_height: 0 }).map_err(err)?;
    let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/zsh".into());
    let mut cmd = CommandBuilder::new(&shell);
    cmd.arg("-l");
    cmd.cwd(&cwd);
    cmd.env("TERM", "xterm-256color");
    cmd.env("COLORTERM", "truecolor");
    cmd.env("TERM_PROGRAM", "Pane");
    let child = pair.slave.spawn_command(cmd).map_err(err)?;
    drop(pair.slave);
    let mut reader = pair.master.try_clone_reader().map_err(err)?;
    let writer = pair.master.take_writer().map_err(err)?;
    let id = state.next.fetch_add(1, Ordering::Relaxed) + 1;
    std::thread::spawn(move || {
        let mut buf = [0u8; 16384];
        loop {
            match reader.read(&mut buf) {
                Ok(0) | Err(_) => break,
                Ok(n) => {
                    let data = base64::engine::general_purpose::STANDARD.encode(&buf[..n]);
                    let _ = app.emit("term-data", TermData { id, data });
                }
            }
        }
        let _ = app.emit("term-exit", id);
    });
    state.sessions.lock().map_err(err)?.insert(id, Session { master: pair.master, writer, child });
    Ok(id)
}

/// Keys typed in the panel.
#[tauri::command]
pub fn term_write(state: State<'_, Terminals>, id: u32, data: String) -> Result<(), String> {
    let mut s = state.sessions.lock().map_err(err)?;
    let sess = s.get_mut(&id).ok_or("No such terminal")?;
    sess.writer.write_all(data.as_bytes()).map_err(err)?;
    sess.writer.flush().map_err(err)
}

#[tauri::command]
pub fn term_resize(state: State<'_, Terminals>, id: u32, cols: u16, rows: u16) -> Result<(), String> {
    let s = state.sessions.lock().map_err(err)?;
    let sess = s.get(&id).ok_or("No such terminal")?;
    sess.master.resize(PtySize { rows, cols, pixel_width: 0, pixel_height: 0 }).map_err(err)
}

/// Follows the folder open in Pane: types `cd` into the shell, but only while it's waiting at
/// its prompt, so a running program never gets keys it didn't ask for. Returns whether it did.
#[tauri::command]
pub fn term_cd(state: State<'_, Terminals>, id: u32, path: String) -> Result<bool, String> {
    let mut s = state.sessions.lock().map_err(err)?;
    let sess = s.get_mut(&id).ok_or("No such terminal")?;
    let shell_pid = sess.child.process_id();
    #[cfg(unix)]
    let idle = match (sess.master.process_group_leader(), shell_pid) {
        (Some(fg), Some(pid)) => fg as u32 == pid,
        _ => false,
    };
    #[cfg(not(unix))]
    let idle = { let _ = shell_pid; false };
    if !idle {
        return Ok(false);
    }
    let quoted = format!("'{}'", path.replace('\'', "'\\''"));
    // Ctrl+U clears anything half-typed; the leading space keeps it out of the shell's history.
    sess.writer.write_all(format!("\x15 cd -- {quoted}\r").as_bytes()).map_err(err)?;
    sess.writer.flush().map_err(err)?;
    Ok(true)
}

#[tauri::command]
pub fn term_close(state: State<'_, Terminals>, id: u32) -> Result<(), String> {
    if let Some(mut sess) = state.sessions.lock().map_err(err)?.remove(&id) {
        let _ = sess.child.kill();
    }
    Ok(())
}
