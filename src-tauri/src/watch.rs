//! Live auto-refresh: watches the folders on screen and tells the window when something in them
//! changes, so the list stays current without waiting for a click or a focus change.

use notify::{Event, RecommendedWatcher, RecursiveMode, Watcher};
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::mpsc;
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Runtime};

pub struct Watch {
    inner: Mutex<Option<Inner>>,
}

struct Inner {
    watcher: RecommendedWatcher,
    watched: HashSet<PathBuf>,
    /// What each window has on screen; the watcher covers all of them.
    wanted: std::collections::HashMap<String, HashSet<PathBuf>>,
}

impl Default for Watch {
    fn default() -> Self {
        Watch { inner: Mutex::new(None) }
    }
}

const VOLUMES: &str = "/Volumes";

/// The folder an event is "in": a file's parent, or the folder itself if a watched folder changed.
fn affected(path: &Path, watched: &HashSet<PathBuf>) -> Option<PathBuf> {
    if watched.contains(path) {
        return Some(path.to_path_buf());
    }
    path.parent().filter(|p| watched.contains(*p)).map(Path::to_path_buf)
}

fn start<R: Runtime>(app: AppHandle<R>) -> notify::Result<(RecommendedWatcher, mpsc::Sender<HashSet<PathBuf>>)> {
    let (tx, rx) = mpsc::channel::<Event>();
    let (set_tx, set_rx) = mpsc::channel::<HashSet<PathBuf>>();
    let watcher = notify::recommended_watcher(move |res: notify::Result<Event>| {
        if let Ok(ev) = res {
            let _ = tx.send(ev);
        }
    })?;
    // Gathers events for a moment and sends one "changed" per folder, at most every 400 ms,
    // so a big copy doesn't make the window redraw constantly.
    std::thread::spawn(move || {
        let mut watched: HashSet<PathBuf> = HashSet::new();
        let mut pending: HashSet<PathBuf> = HashSet::new();
        let mut last_emit = Instant::now() - Duration::from_secs(1);
        loop {
            while let Ok(w) = set_rx.try_recv() {
                watched = w;
            }
            match rx.recv_timeout(Duration::from_millis(150)) {
                Ok(ev) => {
                    if matches!(ev.kind, notify::EventKind::Access(_)) {
                        continue;
                    }
                    for p in &ev.paths {
                        if let Some(dir) = affected(p, &watched) {
                            pending.insert(dir);
                        }
                    }
                }
                Err(mpsc::RecvTimeoutError::Timeout) => {}
                Err(mpsc::RecvTimeoutError::Disconnected) => return,
            }
            if !pending.is_empty() && last_emit.elapsed() >= Duration::from_millis(400) {
                for dir in pending.drain() {
                    let event = if dir == Path::new(VOLUMES) { "volumes-changed" } else { "dir-changed" };
                    let _ = app.emit(event, dir.to_string_lossy().to_string());
                }
                last_emit = Instant::now();
            }
        }
    });
    Ok((watcher, set_tx))
}

static SET_TX: Mutex<Option<mpsc::Sender<HashSet<PathBuf>>>> = Mutex::new(None);

/// Watch exactly these folders (and /Volumes, for drives coming and going).
#[tauri::command]
pub fn watch_dirs<R: Runtime>(app: AppHandle<R>, window: tauri::WebviewWindow<R>, state: tauri::State<'_, Watch>, paths: Vec<String>) -> Result<(), String> {
    let mine: HashSet<PathBuf> = paths.into_iter().map(PathBuf::from).filter(|p| p.is_dir()).collect();
    set_wanted(&app, &state, window.label(), Some(mine))
}

/// A window closed: stop watching what only it had open.
pub fn forget<R: Runtime>(app: &AppHandle<R>, label: &str) {
    use tauri::Manager;
    let _ = set_wanted(app, &app.state::<Watch>(), label, None);
}

fn set_wanted<R: Runtime>(app: &AppHandle<R>, state: &Watch, label: &str, mine: Option<HashSet<PathBuf>>) -> Result<(), String> {
    let mut guard = state.inner.lock().map_err(|e| e.to_string())?;
    if guard.is_none() {
        if mine.is_none() {
            return Ok(());
        }
        let (watcher, set_tx) = start(app.clone()).map_err(|e| e.to_string())?;
        *SET_TX.lock().map_err(|e| e.to_string())? = Some(set_tx);
        *guard = Some(Inner { watcher, watched: HashSet::new(), wanted: Default::default() });
    }
    let inner = guard.as_mut().expect("watcher started above");
    match mine {
        Some(m) => { inner.wanted.insert(label.to_owned(), m); }
        None => { inner.wanted.remove(label); }
    }
    let mut want: HashSet<PathBuf> = inner.wanted.values().flatten().cloned().collect();
    if Path::new(VOLUMES).is_dir() {
        want.insert(PathBuf::from(VOLUMES));
    }
    for old in inner.watched.difference(&want).cloned().collect::<Vec<_>>() {
        let _ = inner.watcher.unwatch(&old);
        inner.watched.remove(&old);
    }
    for new in want.difference(&inner.watched.clone()).cloned().collect::<Vec<_>>() {
        // A folder that can't be watched (a network share, say) just doesn't auto-refresh.
        if inner.watcher.watch(&new, RecursiveMode::NonRecursive).is_ok() {
            inner.watched.insert(new);
        }
    }
    if let Some(tx) = SET_TX.lock().map_err(|e| e.to_string())?.as_ref() {
        let _ = tx.send(inner.watched.clone());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_the_folder_an_event_belongs_to() {
        let w: HashSet<PathBuf> = [PathBuf::from("/a/b"), PathBuf::from("/Volumes")].into_iter().collect();
        assert_eq!(affected(Path::new("/a/b/file.txt"), &w), Some(PathBuf::from("/a/b")));
        assert_eq!(affected(Path::new("/a/b"), &w), Some(PathBuf::from("/a/b")));
        assert_eq!(affected(Path::new("/a/b/c/deep.txt"), &w), None);
        assert_eq!(affected(Path::new("/Volumes/USB"), &w), Some(PathBuf::from("/Volumes")));
    }
}
