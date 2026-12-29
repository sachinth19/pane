//! File-system back end. Every command the UI calls lives here.

use serde::Serialize;
use std::collections::HashMap;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::io::{Read, Write};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Instant, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Manager, Runtime, State};

#[cfg(target_os = "macos")]
mod drag_out;
mod extras;
mod uninstall;
mod tags;
mod thumbs;
mod checks;
mod edit;
mod archive;
mod watch;
mod props;
mod rules;
mod finder;
mod actions;
mod recent;
mod windows;
mod query;
mod trash_bin;
mod tools;
mod terminal;
#[cfg(target_os = "macos")]
mod share;

// ---------- Types sent to the UI ----------

#[derive(Serialize, Clone)]
pub struct Entry {
    name: String,
    path: String,
    is_dir: bool,
    size: u64,
    modified: Option<u64>,
    created: Option<u64>,
    extension: String,
    hidden: bool,
    readonly: bool,
    /// Finder tags (coloured dots).
    tags: Vec<tags::Tag>,
}

#[derive(Serialize)]
pub struct Location {
    name: String,
    path: String,
    kind: String, // "home" | "desktop" | "downloads" | "documents" | "pictures" | "music" | "videos" | "applications" | "drive"
}

#[derive(Serialize)]
pub struct Properties {
    name: String,
    path: String,
    is_dir: bool,
    size: u64,
    files: u64,
    folders: u64,
    created: Option<u64>,
    modified: Option<u64>,
    accessed: Option<u64>,
    readonly: bool,
    hidden: bool,
}

// ---------- Helpers ----------

fn ms(t: io::Result<SystemTime>) -> Option<u64> {
    t.ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
}

fn err<E: std::fmt::Display>(e: E) -> String {
    e.to_string()
}

fn is_hidden(name: &str) -> bool {
    name.starts_with('.')
}

fn to_entry(path: &Path) -> Option<Entry> {
    let name = path.file_name()?.to_string_lossy().to_string();
    // follow symlinks so linked folders behave like folders
    let meta = fs::metadata(path).or_else(|_| fs::symlink_metadata(path)).ok()?;
    Some(Entry {
        hidden: is_hidden(&name),
        extension: path
            .extension()
            .map(|e| e.to_string_lossy().to_lowercase())
            .unwrap_or_default(),
        name,
        path: path.to_string_lossy().to_string(),
        is_dir: meta.is_dir(),
        size: if meta.is_dir() { 0 } else { meta.len() },
        modified: ms(meta.modified()),
        created: ms(meta.created()),
        readonly: meta.permissions().readonly(),
        tags: tags::read_tags(path),
    })
}

/// Windows-style free name: "a.txt" -> "a - Copy.txt" -> "a - Copy (2).txt"
fn copy_name(dest_dir: &Path, src: &Path) -> PathBuf {
    let candidate = dest_dir.join(src.file_name().unwrap_or_default());
    if !candidate.exists() {
        return candidate;
    }
    let is_dir = src.is_dir();
    let stem = if is_dir {
        src.file_name().unwrap_or_default().to_string_lossy().to_string()
    } else {
        src.file_stem().unwrap_or_default().to_string_lossy().to_string()
    };
    let ext = if is_dir {
        String::new()
    } else {
        src.extension()
            .map(|e| format!(".{}", e.to_string_lossy()))
            .unwrap_or_default()
    };
    let mut n = 1;
    loop {
        let label = if n == 1 {
            format!("{stem} - Copy{ext}")
        } else {
            format!("{stem} - Copy ({n}){ext}")
        };
        let p = dest_dir.join(label);
        if !p.exists() {
            return p;
        }
        n += 1;
    }
}

/// Windows-style free name for new items: "New folder", "New folder (2)", ...
pub(crate) fn numbered_name(dir: &Path, stem: &str, ext: &str) -> PathBuf {
    let first = dir.join(format!("{stem}{ext}"));
    if !first.exists() {
        return first;
    }
    let mut n = 2;
    loop {
        let p = dir.join(format!("{stem} ({n}){ext}"));
        if !p.exists() {
            return p;
        }
        n += 1;
    }
}

fn walk_size(path: &Path, files: &mut u64, folders: &mut u64) -> u64 {
    let mut total = 0;
    if let Ok(rd) = fs::read_dir(path) {
        for e in rd.flatten() {
            if let Ok(m) = e.metadata() {
                if m.is_dir() {
                    *folders += 1;
                    total += walk_size(&e.path(), files, folders);
                } else {
                    *files += 1;
                    total += m.len();
                }
            }
        }
    }
    total
}

// ---------- Commands ----------

#[tauri::command]
fn home_dir() -> String {
    dirs::home_dir()
        .map(|p| p.to_string_lossy().to_string())
        .unwrap_or_else(|| "/".into())
}

#[tauri::command]
fn locations() -> Vec<Location> {
    let mut out = Vec::new();
    let mut push = |name: &str, p: Option<PathBuf>, kind: &str| {
        if let Some(p) = p {
            if p.exists() {
                out.push(Location {
                    name: name.into(),
                    path: p.to_string_lossy().to_string(),
                    kind: kind.into(),
                });
            }
        }
    };
    push("Home", dirs::home_dir(), "home");
    push("Desktop", dirs::desktop_dir(), "desktop");
    push("Downloads", dirs::download_dir(), "downloads");
    push("Documents", dirs::document_dir(), "documents");
    push("Pictures", dirs::picture_dir(), "pictures");
    push("Music", dirs::audio_dir(), "music");
    push("Videos", dirs::video_dir(), "videos");
    #[cfg(target_os = "macos")]
    push("Applications", Some(PathBuf::from("/Applications")), "applications");

    // Drives ("This PC")
    #[cfg(target_os = "macos")]
    {
        if let Ok(rd) = fs::read_dir("/Volumes") {
            for e in rd.flatten() {
                out.push(Location {
                    name: e.file_name().to_string_lossy().to_string(),
                    path: e.path().to_string_lossy().to_string(),
                    kind: "drive".into(),
                });
            }
        }
    }
    #[cfg(target_os = "windows")]
    {
        for letter in b'A'..=b'Z' {
            let root = format!("{}:\\", letter as char);
            if Path::new(&root).exists() {
                out.push(Location {
                    name: format!("Local Disk ({}:)", letter as char),
                    path: root,
                    kind: "drive".into(),
                });
            }
        }
    }
    #[cfg(target_os = "linux")]
    {
        out.push(Location {
            name: "File System".into(),
            path: "/".into(),
            kind: "drive".into(),
        });
    }
    out
}

#[tauri::command]
async fn list_dir(path: String) -> Result<Vec<Entry>, String> {
    let rd = fs::read_dir(&path).map_err(err)?;
    let mut items: Vec<Entry> = rd.flatten().filter_map(|e| to_entry(&e.path())).collect();
    items.sort_by(|a, b| {
        b.is_dir
            .cmp(&a.is_dir)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });
    Ok(items)
}

#[tauri::command]
fn parent_dir(path: String) -> Option<String> {
    Path::new(&path)
        .parent()
        .map(|p| p.to_string_lossy().to_string())
}

#[tauri::command]
fn path_exists(path: String) -> bool {
    Path::new(&path).is_dir()
}

/// "folder", "file" (apps and other packages count as files, so they get selected rather than opened) or "none".
#[tauri::command]
fn path_kind(path: String) -> &'static str {
    let p = Path::new(&path);
    match std::fs::metadata(p) {
        Ok(m) if m.is_dir() && !is_package(p) => "folder",
        Ok(_) => "file",
        Err(_) => "none",
    }
}

#[tauri::command]
fn open_path(path: String) -> Result<(), String> {
    open::that_detached(&path).map_err(err)
}

// ---------- Copy / move with progress ----------

#[derive(Default)]
pub struct TransferState {
    cancel: AtomicBool,
    paused: AtomicBool,
}

/// What to do when an item with the same name is already at the destination.
#[derive(Clone, Copy, PartialEq, Debug)]
enum OnConflict {
    /// Copy under a new name ("a - Copy.txt").
    Keep,
    /// Old item to the Trash, then copy. Folders are combined instead (see `copy_merge`).
    Replace,
    Skip,
    /// Replace only if the incoming item was modified more recently.
    Newer,
}

fn parse_policy(s: &str) -> OnConflict {
    match s {
        "replace" => OnConflict::Replace,
        "skip" => OnConflict::Skip,
        "newer" => OnConflict::Newer,
        _ => OnConflict::Keep,
    }
}

fn modified_ms(p: &Path) -> u64 {
    fs::metadata(p).ok().and_then(|m| ms(m.modified())).unwrap_or(0)
}

/// Mac "packages" look like folders but are single items (apps, Photos libraries, Pages
/// documents...). They're replaced as a whole, never combined.
fn is_package(p: &Path) -> bool {
    const PKG: [&str; 16] = ["app", "bundle", "framework", "plugin", "kext", "pkg", "mpkg", "photoslibrary", "musiclibrary",
        "pages", "numbers", "key", "rtfd", "xcodeproj", "xcworkspace", "playground"];
    p.extension().map(|e| e.to_string_lossy().to_lowercase()).is_some_and(|e| PKG.contains(&e.as_str()))
}

/// A real folder (not a package), so two of them with the same name can be combined.
fn is_plain_dir(p: &Path) -> bool {
    p.is_dir() && !is_package(p)
}

fn to_trash(p: &Path) -> io::Result<()> {
    trash::delete(p).map_err(|e| io::Error::other(e.to_string()))
}

#[derive(Serialize, Clone)]
struct Progress {
    op: String,
    dest: String,
    done_bytes: u64,
    total_bytes: u64,
    done_files: u64,
    total_files: u64,
    current: String,
    finished: bool,
}

struct Prog<'a, R: Runtime> {
    app: &'a AppHandle<R>,
    /// The window that started it; only that one shows the progress.
    to: Option<&'a str>,
    cancel: &'a AtomicBool,
    paused: Option<&'a AtomicBool>,
    p: Progress,
    last: Instant,
}

impl<R: Runtime> Prog<'_, R> {
    fn emit(&mut self, force: bool) {
        if force || self.last.elapsed().as_millis() >= 100 {
            self.last = Instant::now();
            windows::send(self.app, self.to, "transfer-progress", self.p.clone());
        }
    }
    /// Stops with `Interrupted` when cancelled; waits here while paused.
    fn check(&self) -> io::Result<()> {
        loop {
            if self.cancel.load(Ordering::Relaxed) {
                return Err(io::Error::new(io::ErrorKind::Interrupted, "cancelled"));
            }
            if !self.paused.is_some_and(|p| p.load(Ordering::Relaxed)) {
                return Ok(());
            }
            std::thread::sleep(std::time::Duration::from_millis(100));
        }
    }
}

fn measure(path: &Path, bytes: &mut u64, files: &mut u64) {
    match fs::symlink_metadata(path) {
        Ok(m) if m.is_dir() => {
            if let Ok(rd) = fs::read_dir(path) {
                for e in rd.flatten() {
                    measure(&e.path(), bytes, files);
                }
            }
        }
        Ok(m) => {
            *bytes += m.len();
            *files += 1;
        }
        Err(_) => {}
    }
}

#[cfg(unix)]
fn same_device(a: &Path, b: &Path) -> bool {
    use std::os::unix::fs::MetadataExt;
    match (fs::metadata(a), fs::metadata(b)) {
        (Ok(x), Ok(y)) => x.dev() == y.dev(),
        _ => false,
    }
}
#[cfg(not(unix))]
fn same_device(_: &Path, _: &Path) -> bool {
    false
}

const CHUNK: usize = 1 << 20; // 1 MB

fn copy_file<R: Runtime>(src: &Path, dst: &Path, pr: &mut Prog<R>, fast: bool) -> io::Result<()> {
    pr.check()?;
    pr.p.current = src.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
    let meta = fs::metadata(src)?;
    let len = meta.len();
    if fast || len < 4 * CHUNK as u64 {
        // Same drive (APFS clones instantly) or a small file: let the OS copy it.
        fs::copy(src, dst)?;
        pr.p.done_bytes += len;
    } else {
        let result = (|| -> io::Result<()> {
            let mut r = fs::File::open(src)?;
            let mut w = fs::File::create(dst)?;
            let mut buf = vec![0u8; CHUNK];
            loop {
                pr.check()?;
                let n = r.read(&mut buf)?;
                if n == 0 {
                    break;
                }
                w.write_all(&buf[..n])?;
                pr.p.done_bytes += n as u64;
                pr.emit(false);
            }
            if let Ok(t) = meta.modified() {
                let _ = w.set_modified(t);
            }
            let _ = fs::set_permissions(dst, meta.permissions());
            Ok(())
        })();
        if result.is_err() {
            let _ = fs::remove_file(dst);
        }
        result?;
    }
    pr.p.done_files += 1;
    pr.emit(false);
    Ok(())
}

fn copy_tree<R: Runtime>(src: &Path, dst: &Path, pr: &mut Prog<R>, fast: bool) -> io::Result<()> {
    let m = fs::symlink_metadata(src)?;
    #[cfg(unix)]
    if m.file_type().is_symlink() {
        std::os::unix::fs::symlink(fs::read_link(src)?, dst)?;
        pr.p.done_files += 1;
        return Ok(());
    }
    if m.is_dir() {
        fs::create_dir_all(dst)?;
        for e in fs::read_dir(src)? {
            let e = e?;
            copy_tree(&e.path(), &dst.join(e.file_name()), pr, fast)?;
        }
        Ok(())
    } else {
        copy_file(src, dst, pr, fast)
    }
}

type Pair = (String, String);

/// Are two files byte-for-byte the same? Files up to 256 MB are compared in full; bigger ones by
/// size plus their start, middle and end (4 MB each), which catches truncated or failed copies.
pub(crate) fn same_file(a: &Path, b: &Path) -> io::Result<bool> {
    use std::io::{Read, Seek, SeekFrom};
    let (ma, mb) = (fs::metadata(a)?, fs::metadata(b)?);
    if ma.len() != mb.len() {
        return Ok(false);
    }
    let len = ma.len();
    let (mut fa, mut fb) = (fs::File::open(a)?, fs::File::open(b)?);
    let mut ba = vec![0u8; 1 << 20];
    let mut bb = vec![0u8; 1 << 20];
    let mut compare = |fa: &mut fs::File, fb: &mut fs::File, mut n: u64| -> io::Result<bool> {
        while n > 0 {
            let k = n.min(ba.len() as u64) as usize;
            fa.read_exact(&mut ba[..k])?;
            fb.read_exact(&mut bb[..k])?;
            if ba[..k] != bb[..k] {
                return Ok(false);
            }
            n -= k as u64;
        }
        Ok(true)
    };
    const FULL: u64 = 256 << 20;
    const PART: u64 = 4 << 20;
    if len <= FULL {
        return compare(&mut fa, &mut fb, len);
    }
    for start in [0, len / 2 - PART / 2, len - PART] {
        fa.seek(SeekFrom::Start(start))?;
        fb.seek(SeekFrom::Start(start))?;
        if !compare(&mut fa, &mut fb, PART)? {
            return Ok(false);
        }
    }
    Ok(true)
}

/// After a move's copy: removes each original that has an identical copy at the same place
/// under `dst`, and folders left empty. Returns how many originals were kept (not copied,
/// skipped, or different).
fn remove_verified(src: &Path, dst: &Path) -> usize {
    let Ok(m) = fs::symlink_metadata(src) else { return 0 };
    #[cfg(unix)]
    if m.file_type().is_symlink() {
        let same = fs::read_link(src).ok().is_some_and(|t| fs::read_link(dst).ok() == Some(t));
        return if same && fs::remove_file(src).is_ok() { 0 } else { 1 };
    }
    if m.is_dir() {
        let mut kept = 0;
        if let Ok(rd) = fs::read_dir(src) {
            for e in rd.flatten() {
                kept += remove_verified(&e.path(), &dst.join(e.file_name()));
            }
        }
        // Finder's folder settings file doesn't count as content worth keeping a folder for.
        let _ = fs::remove_file(src.join(".DS_Store"));
        if fs::remove_dir(src).is_err() && kept == 0 {
            kept = 1;
        }
        return kept;
    }
    match same_file(src, dst) {
        Ok(true) if fs::remove_file(src).is_ok() => 0,
        _ => 1,
    }
}

/// Copies `src` folder's contents into the existing folder `dst`, like Windows does when two
/// folders have the same name. Files that exist in both follow `rule`.
fn copy_merge<R: Runtime>(src: &Path, dst: &Path, rule: OnConflict, pr: &mut Prog<R>, fast: bool) -> io::Result<()> {
    for e in fs::read_dir(src)? {
        pr.check()?;
        let e = e?;
        let s = e.path();
        let d = dst.join(e.file_name());
        let sm = fs::symlink_metadata(&s)?;
        if fs::symlink_metadata(&d).is_err() {
            copy_tree(&s, &d, pr, fast)?;
        } else if sm.is_dir() && is_plain_dir(&s) && is_plain_dir(&d) {
            copy_merge(&s, &d, rule, pr, fast)?;
        } else {
            let replace = match rule {
                OnConflict::Replace => true,
                OnConflict::Newer => modified_ms(&s) > modified_ms(&d),
                OnConflict::Skip => false,
                OnConflict::Keep => {
                    copy_tree(&s, &copy_name(dst, &s), pr, fast)?;
                    continue;
                }
            };
            if replace {
                to_trash(&d)?;
                copy_tree(&s, &d, pr, fast)?;
            } else {
                // Skipped: count it as done so the progress bar still reaches 100%.
                let (mut b, mut f) = (0, 0);
                measure(&s, &mut b, &mut f);
                pr.p.done_bytes += b;
                pr.p.done_files += f;
                pr.emit(false);
            }
        }
    }
    Ok(())
}

struct Job {
    src: PathBuf,
    target: PathBuf,
    /// Combine into the existing folder `target` using this rule.
    merge: Option<OnConflict>,
}

#[derive(Serialize, Default)]
pub struct TransferResult {
    /// (original, new) for every item created, so the UI can undo.
    pairs: Vec<Pair>,
    /// (item, reason) for items that failed. The others still finish.
    failed: Vec<Pair>,
}

/// Copies (or moves) each job with progress events. An item that fails is reported and the
/// rest carry on; cancelling stops everything. A half-copied item is removed.
fn run_jobs<R: Runtime>(app: &AppHandle<R>, to: Option<&str>, cancel: &AtomicBool, paused: Option<&AtomicBool>, jobs: Vec<Job>, is_move: bool, dest_label: String) -> io::Result<TransferResult> {
    let mut out = TransferResult::default();
    if jobs.is_empty() {
        return Ok(out);
    }
    let (mut bytes, mut files) = (0, 0);
    for j in &jobs {
        measure(&j.src, &mut bytes, &mut files);
    }
    let mut pr = Prog {
        app,
        to,
        cancel,
        paused,
        last: Instant::now(),
        p: Progress {
            op: if is_move { "move".into() } else { "copy".into() },
            dest: dest_label,
            done_bytes: 0,
            total_bytes: bytes,
            done_files: 0,
            total_files: files,
            current: String::new(),
            finished: false,
        },
    };
    pr.emit(true);

    let mut result: io::Result<()> = Ok(());
    for j in &jobs {
        let fast = j.target.parent().map(|d| same_device(&j.src, d)).unwrap_or(false);
        let r = match j.merge {
            Some(rule) => copy_merge(&j.src, &j.target, rule, &mut pr, fast),
            None => copy_tree(&j.src, &j.target, &mut pr, fast),
        };
        if let Err(e) = r {
            if j.merge.is_none() {
                let _ = if j.target.is_dir() { fs::remove_dir_all(&j.target) } else { fs::remove_file(&j.target) };
            }
            if e.kind() == io::ErrorKind::Interrupted {
                result = Err(e);
                break;
            }
            out.failed.push((j.src.to_string_lossy().to_string(), e.to_string()));
            continue;
        }
        if is_move {
            // Only originals whose copy is confirmed identical are removed; anything else stays.
            let kept = remove_verified(&j.src, &j.target);
            if kept > 0 && j.merge.is_none() {
                out.failed.push((
                    j.src.to_string_lossy().to_string(),
                    format!("Copied, but {kept} item(s) couldn't be confirmed identical, so the originals were kept."),
                ));
            }
        }
        if j.merge.is_none() {
            out.pairs.push((j.src.to_string_lossy().to_string(), j.target.to_string_lossy().to_string()));
        }
    }
    pr.p.finished = true;
    pr.emit(true);
    result.map(|_| out)
}

fn io_to_string(e: io::Error) -> String {
    if e.kind() == io::ErrorKind::Interrupted { "__cancelled__".into() } else { e.to_string() }
}

/// Copies or moves items into `dest`. `policy` says, per source path, what to do when the
/// destination already has an item with that name ("replace", "skip", "newer" or "keep").
fn transfer<R: Runtime>(app: &AppHandle<R>, to: Option<&str>, state: &TransferState, paths: Vec<String>, dest: String, is_move: bool, policy: HashMap<String, String>) -> Result<TransferResult, String> {
    state.cancel.store(false, Ordering::Relaxed);
    let dest_path = PathBuf::from(&dest);
    let mut out = TransferResult::default();
    let mut jobs: Vec<Job> = Vec::new();
    for p in paths {
        let src = PathBuf::from(&p);
        let same_folder = src.parent() == Some(dest_path.as_path());
        if is_move && same_folder {
            continue; // moving into the same folder does nothing, like Windows
        }
        if dest_path.starts_with(&src) {
            return Err(format!("The destination folder is a subfolder of the source folder: {}", src.display()));
        }
        let plain = dest_path.join(src.file_name().unwrap_or_default());
        let exists = fs::symlink_metadata(&plain).is_ok();
        let mut merge = None;
        let target = if !exists {
            plain
        } else if same_folder {
            copy_name(&dest_path, &src) // copy into its own folder: "a - Copy.txt", like Windows
        } else {
            let rule = policy.get(&p).map(|s| parse_policy(s)).unwrap_or(OnConflict::Keep);
            match rule {
                OnConflict::Keep => copy_name(&dest_path, &src),
                // Two folders: combine them; the rule decides for clashing files inside.
                _ if is_plain_dir(&src) && is_plain_dir(&plain) => {
                    merge = Some(rule);
                    plain
                }
                OnConflict::Skip => continue,
                OnConflict::Newer if modified_ms(&src) <= modified_ms(&plain) => continue,
                OnConflict::Replace | OnConflict::Newer => {
                    // The old item goes to the Trash, so it can be recovered.
                    if let Err(e) = to_trash(&plain) {
                        out.failed.push((p.clone(), format!("Couldn't move the existing item to the Trash: {e}")));
                        continue;
                    }
                    plain
                }
            }
        };
        // A move on the same drive is just a rename: instant, no progress needed.
        if is_move && merge.is_none() && fs::rename(&src, &target).is_ok() {
            out.pairs.push((p, target.to_string_lossy().to_string()));
            continue;
        }
        jobs.push(Job { src, target, merge });
    }
    let done = run_jobs(app, to, &state.cancel, Some(&state.paused), jobs, is_move, dest).map_err(io_to_string)?;
    out.pairs.extend(done.pairs);
    out.failed.extend(done.failed);
    Ok(out)
}

#[tauri::command]
async fn copy_items(app: AppHandle, window: tauri::WebviewWindow, state: State<'_, windows::PerWindow<TransferState>>, paths: Vec<String>, dest: String, policy: Option<HashMap<String, String>>) -> Result<TransferResult, String> {
    transfer(&app, Some(window.label()), &state.get(window.label()), paths, dest, false, policy.unwrap_or_default())
}

#[tauri::command]
async fn move_items(app: AppHandle, window: tauri::WebviewWindow, state: State<'_, windows::PerWindow<TransferState>>, paths: Vec<String>, dest: String, policy: Option<HashMap<String, String>>) -> Result<TransferResult, String> {
    transfer(&app, Some(window.label()), &state.get(window.label()), paths, dest, true, policy.unwrap_or_default())
}

/// An item that already exists at the destination of a copy or move.
#[derive(Serialize)]
struct Conflict {
    src: String,
    name: String,
    src_is_dir: bool,
    dst_is_dir: bool,
    src_size: u64,
    dst_size: u64,
    src_modified: Option<u64>,
    dst_modified: Option<u64>,
}

/// Which items would clash with something already in `dest`, so the UI can ask what to do.
#[tauri::command]
async fn find_conflicts(paths: Vec<String>, dest: String) -> Vec<Conflict> {
    let dest_path = PathBuf::from(&dest);
    let mut out = Vec::new();
    for p in paths {
        let src = PathBuf::from(&p);
        if src.parent() == Some(dest_path.as_path()) {
            continue;
        }
        let name = src.file_name().unwrap_or_default();
        let target = dest_path.join(name);
        let (Ok(sm), Ok(dm)) = (fs::metadata(&src), fs::metadata(&target)) else { continue };
        // Packages (apps...) count as single items, with their total size.
        let size = |p: &Path, m: &fs::Metadata| -> u64 {
            if !m.is_dir() {
                m.len()
            } else if is_package(p) {
                let (mut b, mut f) = (0, 0);
                measure(p, &mut b, &mut f);
                b
            } else {
                0
            }
        };
        out.push(Conflict {
            src: p.clone(),
            name: name.to_string_lossy().to_string(),
            src_is_dir: is_plain_dir(&src),
            dst_is_dir: is_plain_dir(&target),
            src_size: size(&src, &sm),
            dst_size: size(&target, &dm),
            src_modified: ms(sm.modified()),
            dst_modified: ms(dm.modified()),
        });
    }
    out
}

/// Undo of a move: puts each item back at exactly its original path.
fn move_back<R: Runtime>(app: &AppHandle<R>, to: Option<&str>, cancel: &AtomicBool, pairs: Vec<Pair>) -> Result<(), String> {
    cancel.store(false, Ordering::Relaxed);
    let mut jobs = Vec::new();
    let mut label = String::new();
    for (orig, cur) in pairs {
        let (o, c) = (PathBuf::from(&orig), PathBuf::from(&cur));
        if !c.exists() {
            continue; // already gone or moved elsewhere
        }
        if o.exists() {
            return Err(format!("Can't undo the move because \"{}\" already exists.", o.display()));
        }
        if let Some(parent) = o.parent() {
            fs::create_dir_all(parent).map_err(err)?;
            label = parent.to_string_lossy().to_string();
        }
        if fs::rename(&c, &o).is_err() {
            jobs.push(Job { src: c, target: o, merge: None });
        }
    }
    let r = run_jobs(app, to, cancel, None, jobs, true, label).map_err(io_to_string)?;
    match r.failed.first() {
        Some((item, why)) => Err(format!("Couldn't move back {item}: {why}")),
        None => Ok(()),
    }
}

#[tauri::command]
async fn undo_move(app: AppHandle, window: tauri::WebviewWindow, state: State<'_, windows::PerWindow<TransferState>>, pairs: Vec<Pair>) -> Result<(), String> {
    move_back(&app, Some(window.label()), &state.get(window.label()).cancel, pairs)
}

#[tauri::command]
fn cancel_transfer(window: tauri::WebviewWindow, state: State<'_, windows::PerWindow<TransferState>>) {
    let state = state.get(window.label());
    state.cancel.store(true, Ordering::Relaxed);
    state.paused.store(false, Ordering::Relaxed);
}

/// Pauses or resumes the copy or move that's running.
#[tauri::command]
fn pause_transfer(window: tauri::WebviewWindow, state: State<'_, windows::PerWindow<TransferState>>, paused: bool) {
    state.get(window.label()).paused.store(paused, Ordering::Relaxed);
}

// ---------- Drives ("This PC") ----------

#[derive(Serialize, Clone)]
pub struct Volume {
    name: String,
    path: String,
    total: u64,
    free: u64,
    kind: String, // "internal" | "external" | "network"
    ejectable: bool,
    is_boot: bool,
}

/// (total bytes, available bytes, filesystem type, mount point)
#[cfg(target_os = "macos")]
fn fs_info(path: &Path) -> Option<(u64, u64, String, String)> {
    use std::ffi::{CStr, CString};
    use std::os::unix::ffi::OsStrExt;
    let c = CString::new(path.as_os_str().as_bytes()).ok()?;
    let mut st: libc::statfs = unsafe { std::mem::zeroed() };
    if unsafe { libc::statfs(c.as_ptr(), &mut st) } != 0 {
        return None;
    }
    let bs = st.f_bsize as u64;
    let fstype = unsafe { CStr::from_ptr(st.f_fstypename.as_ptr()) }.to_string_lossy().to_string();
    let mnt = unsafe { CStr::from_ptr(st.f_mntonname.as_ptr()) }.to_string_lossy().to_string();
    Some((st.f_blocks as u64 * bs, st.f_bavail as u64 * bs, fstype, mnt))
}

#[cfg(all(unix, not(target_os = "macos")))]
fn fs_info(path: &Path) -> Option<(u64, u64, String, String)> {
    use std::ffi::CString;
    use std::os::unix::ffi::OsStrExt;
    let c = CString::new(path.as_os_str().as_bytes()).ok()?;
    let mut st: libc::statvfs = unsafe { std::mem::zeroed() };
    if unsafe { libc::statvfs(c.as_ptr(), &mut st) } != 0 {
        return None;
    }
    let fr = st.f_frsize as u64;
    Some((st.f_blocks as u64 * fr, st.f_bavail as u64 * fr, String::new(), path.to_string_lossy().to_string()))
}

#[cfg(not(unix))]
fn fs_info(path: &Path) -> Option<(u64, u64, String, String)> {
    Some((0, 0, String::new(), path.to_string_lossy().to_string()))
}

/// Whether macOS says a volume is on an internal disk (asked once per mount, then remembered).
#[cfg(target_os = "macos")]
fn is_internal(path: &Path) -> bool {
    use std::sync::{Mutex, OnceLock};
    static CACHE: OnceLock<Mutex<std::collections::HashMap<String, bool>>> = OnceLock::new();
    let key = path.to_string_lossy().to_string();
    let cache = CACHE.get_or_init(Default::default);
    if let Some(v) = cache.lock().unwrap_or_else(|e| e.into_inner()).get(&key) {
        return *v;
    }
    let internal = std::process::Command::new("/usr/sbin/diskutil")
        .args(["info", "-plist"])
        .arg(path)
        .output()
        .ok()
        .map(|o| {
            let text = String::from_utf8_lossy(&o.stdout).to_string();
            text.find("<key>Internal</key>")
                .map(|i| text[i..].trim_start_matches("<key>Internal</key>").trim_start().starts_with("<true/>"))
                .unwrap_or(false)
        })
        .unwrap_or(false);
    cache.lock().unwrap_or_else(|e| e.into_inner()).insert(key, internal);
    internal
}

#[allow(dead_code)]
const NETWORK_FS: &[&str] = &["smbfs", "afpfs", "nfs", "webdav", "ftp", "cifs", "sshfs", "osxfuse", "macfuse"];

#[tauri::command]
async fn volumes() -> Vec<Volume> {
    let mut out = Vec::new();
    #[cfg(target_os = "macos")]
    {
        let mut boot_name = "Macintosh HD".to_string();
        let mut others = Vec::new();
        if let Ok(rd) = fs::read_dir("/Volumes") {
            for e in rd.flatten() {
                let name = e.file_name().to_string_lossy().to_string();
                if name.starts_with('.') || name.starts_with("com.apple") {
                    continue;
                }
                let p = e.path();
                if fs::read_link(&p).map(|t| t == Path::new("/")).unwrap_or(false) {
                    boot_name = name; // the "Macintosh HD" link to the startup disk
                    continue;
                }
                others.push((name, p));
            }
        }
        let (total, free, _, _) = fs_info(Path::new("/")).unwrap_or_default();
        out.push(Volume { name: boot_name, path: "/".into(), total, free, kind: "internal".into(), ejectable: false, is_boot: true });
        others.sort_by(|a, b| a.0.to_lowercase().cmp(&b.0.to_lowercase()));
        for (name, p) in others {
            let Some((total, free, fstype, mnt)) = fs_info(&p) else { continue };
            if Path::new(&mnt) != p.as_path() {
                continue; // a leftover empty folder, not a mounted drive
            }
            let kind = if NETWORK_FS.contains(&fstype.as_str()) {
                "network"
            } else if is_internal(&p) {
                "internal"
            } else {
                "external"
            };
            out.push(Volume { name, path: p.to_string_lossy().to_string(), total, free, kind: kind.into(), ejectable: true, is_boot: false });
        }
    }
    #[cfg(target_os = "linux")]
    {
        let (total, free, _, _) = fs_info(Path::new("/")).unwrap_or_default();
        out.push(Volume { name: "File System".into(), path: "/".into(), total, free, kind: "internal".into(), ejectable: false, is_boot: true });
        let user = std::env::var("USER").unwrap_or_default();
        for base in [format!("/media/{user}"), "/mnt".to_string()] {
            if let Ok(rd) = fs::read_dir(&base) {
                for e in rd.flatten() {
                    let p = e.path();
                    if let Some((total, free, _, _)) = fs_info(&p) {
                        out.push(Volume { name: e.file_name().to_string_lossy().to_string(), path: p.to_string_lossy().to_string(), total, free, kind: "external".into(), ejectable: true, is_boot: false });
                    }
                }
            }
        }
    }
    #[cfg(target_os = "windows")]
    {
        for letter in b'A'..=b'Z' {
            let root = format!("{}:\\", letter as char);
            if Path::new(&root).exists() {
                out.push(Volume { name: format!("Local Disk ({}:)", letter as char), path: root, total: 0, free: 0, kind: "internal".into(), ejectable: false, is_boot: letter == b'C' });
            }
        }
    }
    out
}

/// Ejects a drive like Finder does; returns a readable message if it's in use.
#[tauri::command]
async fn eject_volume(path: String) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        let run = |verb: &str| {
            std::process::Command::new("/usr/sbin/diskutil").arg(verb).arg(&path).output()
        };
        let out = run("eject").map_err(err)?;
        if out.status.success() {
            return Ok(());
        }
        let out2 = run("unmount").map_err(err)?;
        if out2.status.success() {
            return Ok(());
        }
        let msg = String::from_utf8_lossy(&out.stderr).trim().to_string();
        let name = Path::new(&path).file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or(path.clone());
        return Err(if msg.to_lowercase().contains("in use") || msg.to_lowercase().contains("busy") || msg.is_empty() {
            format!("\"{name}\" can't be ejected because it's in use. Close any files or apps using it and try again.")
        } else {
            format!("\"{name}\" couldn't be ejected: {msg}")
        });
    }
    #[allow(unreachable_code)]
    {
        let _ = path;
        Err("Eject isn't supported on this system yet.".into())
    }
}

// ---------- Search (current folder and all subfolders) ----------

#[derive(Default)]
pub struct SearchState {
    current: std::sync::atomic::AtomicU64,
}

#[derive(Serialize, Clone)]
struct SearchBatch {
    id: u64,
    items: Vec<Entry>,
    done: bool,
    truncated: bool,
    scanned_folders: u64,
    /// For searches inside files: the matching line of each file, by path.
    snippets: HashMap<String, String>,
}

/// Folders searches skip unless asked (they're huge and rarely what anyone is looking for).
const JUNK: &[&str] = &["node_modules", ".git", ".hg", ".svn", "__pycache__", ".venv", "venv", ".cache", ".npm", ".gradle", ".Trash", "DerivedData", ".pnpm-store", ".yarn"];

fn is_junk(dir: &Path) -> bool {
    let name = dir.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
    JUNK.contains(&name.as_str())
        || (name == "Caches" && dir.parent().and_then(|p| p.file_name()).is_some_and(|p| p == "Library"))
}

/// The first line of a text file containing `needle` (any case), shortened around it.
pub(crate) fn line_with(path: &Path, needle: &str) -> Option<String> {
    let meta = fs::metadata(path).ok()?;
    if !meta.is_file() || meta.len() > 8 * 1024 * 1024 {
        return None;
    }
    let bytes = fs::read(path).ok()?;
    if bytes.iter().take(4096).any(|b| *b == 0) {
        return None; // not text
    }
    let text = String::from_utf8_lossy(&bytes);
    let n = needle.to_lowercase();
    let line = text.lines().find(|l| l.to_lowercase().contains(&n))?.trim();
    let chars: Vec<char> = line.chars().collect();
    if chars.len() <= 140 {
        return Some(line.to_string());
    }
    let at = line.to_lowercase().find(&n).map(|b| line[..b.min(line.len())].chars().count()).unwrap_or(0);
    let start = at.saturating_sub(50);
    let end = (start + 140).min(chars.len());
    Some(format!("{}{}{}", if start > 0 { "…" } else { "" }, chars[start..end].iter().collect::<String>(), if end < chars.len() { "…" } else { "" }))
}

/// Folders macOS shows as a single file: don't search inside them.
const BUNDLES: &[&str] = &[
    "app", "bundle", "framework", "plugin", "kext", "photoslibrary", "musiclibrary", "tvlibrary",
    "imovielibrary", "fcpbundle", "xcarchive", "xcodeproj", "xcworkspace", "pkg", "mpkg", "rtfd", "pages", "numbers", "key",
];
const MAX_RESULTS: usize = 10_000;

/// Case-insensitive match. "*" and "?" work as wildcards (like "*.dta");
/// otherwise any name containing the text matches (".dta", "report").
#[cfg(test)]
fn name_matches(name: &str, query: &str) -> bool {
    let name = name.to_lowercase();
    if !query.contains('*') && !query.contains('?') {
        return name.contains(query);
    }
    fn glob(p: &[char], n: &[char]) -> bool {
        let (mut pi, mut ni, mut star, mut mark) = (0, 0, None::<usize>, 0);
        while ni < n.len() {
            if pi < p.len() && (p[pi] == '?' || p[pi] == n[ni]) {
                pi += 1;
                ni += 1;
            } else if pi < p.len() && p[pi] == '*' {
                star = Some(pi);
                mark = ni;
                pi += 1;
            } else if let Some(s) = star {
                pi = s + 1;
                mark += 1;
                ni = mark;
            } else {
                return false;
            }
        }
        while pi < p.len() && p[pi] == '*' {
            pi += 1;
        }
        pi == p.len()
    }
    let p: Vec<char> = query.chars().collect();
    let n: Vec<char> = name.chars().collect();
    glob(&p, &n)
}

fn run_search<R: Runtime>(app: &AppHandle<R>, to: Option<&str>, current: &std::sync::atomic::AtomicU64, id: u64, root: &Path, query: &str, show_hidden: bool, skip_junk: bool) {
    let send = |items: Vec<Entry>, done: bool, truncated: bool, scanned: u64, snippets: HashMap<String, String>| {
        windows::send(app, to, "search-results", SearchBatch { id, items, done, truncated, scanned_folders: scanned, snippets });
    };
    // Flat view: every file in the folder and its subfolders (folders themselves aren't listed).
    let flat = query.trim() == "::flat::";
    let q = query::parse(query);
    if !flat && q.is_empty() {
        send(Vec::new(), true, false, 0, HashMap::new());
        return;
    }

    // Inside files: Spotlight finds them, then the rest of the search narrows them down.
    if let (false, Some(text)) = (flat, q.content()) {
        let out = std::process::Command::new("/usr/bin/mdfind").arg("-onlyin").arg(root).arg(&text).output();
        let mut items = Vec::new();
        let mut snippets = HashMap::new();
        if let Ok(o) = out {
            for line in String::from_utf8_lossy(&o.stdout).lines().take(5000) {
                if current.load(Ordering::Relaxed) != id {
                    return;
                }
                let p = Path::new(line);
                let name = p.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
                if (!show_hidden && is_hidden(&name)) || (skip_junk && p.ancestors().any(is_junk)) {
                    continue;
                }
                let is_dir = p.is_dir();
                if !q.matches(&query::Item::new(&name, p, is_dir)) {
                    continue;
                }
                if let Some(e) = to_entry(p) {
                    if let Some(l) = line_with(p, &text) {
                        snippets.insert(e.path.clone(), l);
                    }
                    items.push(e);
                }
            }
        }
        send(items, true, false, 0, snippets);
        return;
    }

    let mut stack = vec![root.to_path_buf()];
    let mut batch: Vec<Entry> = Vec::new();
    let (mut found, mut scanned) = (0usize, 0u64);
    let mut last = Instant::now();
    let mut truncated = false;

    'walk: while let Some(dir) = stack.pop() {
        if current.load(Ordering::Relaxed) != id {
            return; // a newer search replaced this one
        }
        scanned += 1;
        let Ok(rd) = fs::read_dir(&dir) else { continue };
        let mut subdirs = Vec::new();
        for e in rd.flatten() {
            let name = e.file_name().to_string_lossy().to_string();
            if !show_hidden && is_hidden(&name) {
                continue;
            }
            let path = e.path();
            let ft = e.file_type().ok();
            let is_real_dir = ft.map(|t| t.is_dir()).unwrap_or(false); // don't follow symlinks (avoids loops)
            let bundle = is_real_dir && BUNDLES.contains(&path.extension().map(|x| x.to_string_lossy().to_lowercase()).unwrap_or_default().as_str());
            let hit = if flat { !is_real_dir || bundle } else { q.matches(&query::Item::new(&name, &path, is_real_dir)) };
            if hit {
                if let Some(entry) = to_entry(&path) {
                    batch.push(entry);
                    found += 1;
                    if found >= MAX_RESULTS {
                        truncated = true;
                        break 'walk;
                    }
                }
            }
            if is_real_dir && !bundle && !(skip_junk && is_junk(&path)) {
                subdirs.push(path);
            }
        }
        // visit subfolders in name order
        subdirs.sort_by(|a, b| b.cmp(a));
        stack.extend(subdirs);
        if !batch.is_empty() && (batch.len() >= 200 || last.elapsed().as_millis() >= 150) {
            send(std::mem::take(&mut batch), false, false, scanned, HashMap::new());
            last = Instant::now();
        }
    }
    if current.load(Ordering::Relaxed) == id {
        send(batch, true, truncated, scanned, HashMap::new());
    }
}

/// Starts a search; results arrive as "search-results" events tagged with `id`.
#[tauri::command]
async fn search_start(app: AppHandle, window: tauri::WebviewWindow, state: State<'_, windows::PerWindow<SearchState>>, root: String, query: String, show_hidden: bool, id: u64, skip_junk: Option<bool>) -> Result<(), String> {
    let state = state.get(window.label());
    state.current.store(id, Ordering::Relaxed);
    run_search(&app, Some(window.label()), &state.current, id, Path::new(&root), &query, show_hidden, skip_junk.unwrap_or(true));
    Ok(())
}

#[tauri::command]
fn search_cancel(window: tauri::WebviewWindow, state: State<'_, windows::PerWindow<SearchState>>) {
    state.get(window.label()).current.store(0, Ordering::Relaxed);
}

#[tauri::command]
async fn trash_items(paths: Vec<String>) -> Result<(), String> {
    trash::delete_all(&paths).map_err(err)
}

#[tauri::command]
fn rename_item(path: String, new_name: String) -> Result<String, String> {
    let name = new_name.trim();
    if name.is_empty() {
        return Err("You must type a file name.".into());
    }
    if name.contains('/') || (cfg!(windows) && name.contains(['\\', ':', '*', '?', '"', '<', '>', '|'])) {
        return Err("A file name can't contain any of the following characters: \\ / : * ? \" < > |".into());
    }
    let src = PathBuf::from(&path);
    let target = src.with_file_name(name);
    if target == src {
        return Ok(path);
    }
    // allow case-only renames
    let same_ignoring_case = target.to_string_lossy().to_lowercase() == path.to_lowercase();
    if target.exists() && !same_ignoring_case {
        return Err(format!("There is already a file with the name \"{name}\"."));
    }
    fs::rename(&src, &target).map_err(err)?;
    Ok(target.to_string_lossy().to_string())
}

#[tauri::command]
fn create_folder(dir: String) -> Result<String, String> {
    let p = numbered_name(Path::new(&dir), "New folder", "");
    fs::create_dir(&p).map_err(err)?;
    Ok(p.to_string_lossy().to_string())
}

#[tauri::command]
fn create_text_file(dir: String) -> Result<String, String> {
    let p = numbered_name(Path::new(&dir), "New Text Document", ".txt");
    fs::write(&p, b"").map_err(err)?;
    Ok(p.to_string_lossy().to_string())
}

#[tauri::command]
async fn properties(path: String) -> Result<Properties, String> {
    let p = PathBuf::from(&path);
    let meta = fs::metadata(&p).map_err(err)?;
    let (mut files, mut folders) = (0, 0);
    let size = if meta.is_dir() {
        walk_size(&p, &mut files, &mut folders)
    } else {
        meta.len()
    };
    let name = p
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| path.clone());
    Ok(Properties {
        hidden: is_hidden(&name),
        name,
        path,
        is_dir: meta.is_dir(),
        size,
        files,
        folders,
        created: ms(meta.created()),
        modified: ms(meta.modified()),
        accessed: ms(meta.accessed()),
        readonly: meta.permissions().readonly(),
    })
}

// ---------- Open with ----------

#[derive(Serialize, Clone)]
pub struct AppInfo {
    name: String,
    path: String,
    is_default: bool,
}

fn app_name(path: &Path) -> String {
    path.file_stem()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| path.to_string_lossy().to_string())
}

/// Every installed app, for the "Choose another app" window.
#[tauri::command]
async fn all_apps() -> Vec<AppInfo> {
    let mut dirs_to_scan: Vec<PathBuf> = vec![
        "/Applications".into(),
        "/Applications/Utilities".into(),
        "/System/Applications".into(),
        "/System/Applications/Utilities".into(),
    ];
    if let Some(home) = dirs::home_dir() {
        dirs_to_scan.push(home.join("Applications"));
    }
    let mut apps: Vec<AppInfo> = Vec::new();
    for dir in dirs_to_scan {
        if let Ok(rd) = fs::read_dir(&dir) {
            for e in rd.flatten() {
                let p = e.path();
                if p.extension().map(|x| x == "app").unwrap_or(false) {
                    apps.push(AppInfo { name: app_name(&p), path: p.to_string_lossy().to_string(), is_default: false });
                }
            }
        }
    }
    apps.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    apps.dedup_by(|a, b| a.name == b.name);
    apps
}

/// JavaScript for Automation run through macOS's built-in `osascript`.
/// It uses NSWorkspace to find the apps that can open a file.
#[cfg(target_os = "macos")]
const JXA_APPS_FOR: &str = r#"
ObjC.import('AppKit');
function run(argv) {
  var ws = $.NSWorkspace.sharedWorkspace;
  var url = $.NSURL.fileURLWithPath(argv[0]);
  var def = ws.URLForApplicationToOpenURL(url);
  var defPath = (def && !def.isNil()) ? def.path.js : '';
  var list = ws.URLsForApplicationsToOpenURL(url);
  var out = [];
  for (var i = 0; i < list.count; i++) {
    var p = list.objectAtIndex(i).path.js;
    if (out.indexOf(p) < 0) out.push(p);
  }
  if (defPath && out.indexOf(defPath) < 0) out.unshift(defPath);
  return JSON.stringify({ def: defPath, apps: out });
}
"#;

/// Draws each file's macOS icon into a 64x64 PNG and returns them as base64.
#[cfg(target_os = "macos")]
const JXA_ICONS: &str = r#"
ObjC.import('AppKit');
function pngFromRep(rep) {
  var png = rep.representationUsingTypeProperties(4, $.NSDictionary.dictionary);
  return (png && !png.isNil()) ? png.base64EncodedStringWithOptions(0).js : null;
}
// Method 1: draw into an exact 64x64 bitmap.
function drawBitmap(img, S) {
  var rep = $.NSBitmapImageRep.alloc.initWithBitmapDataPlanesPixelsWidePixelsHighBitsPerSampleSamplesPerPixelHasAlphaIsPlanarColorSpaceNameBytesPerRowBitsPerPixel(
    null, S, S, 8, 4, true, false, 'NSDeviceRGBColorSpace', 0, 0);
  var ctx = $.NSGraphicsContext.graphicsContextWithBitmapImageRep(rep);
  $.NSGraphicsContext.saveGraphicsState;
  $.NSGraphicsContext.setCurrentContext(ctx);
  img.drawInRectFromRectOperationFraction($.NSMakeRect(0, 0, S, S), $.NSMakeRect(0, 0, 0, 0), 2, 1.0);
  ctx.flushGraphics;
  $.NSGraphicsContext.restoreGraphicsState;
  return pngFromRep(rep);
}
// Method 2: draw into a small NSImage and convert it.
function drawImage(img, S) {
  var small = $.NSImage.alloc.initWithSize($.NSMakeSize(S, S));
  small.lockFocus;
  img.drawInRectFromRectOperationFraction($.NSMakeRect(0, 0, S, S), $.NSMakeRect(0, 0, 0, 0), 2, 1.0);
  small.unlockFocus;
  return pngFromRep($.NSBitmapImageRep.imageRepWithData(small.TIFFRepresentation));
}
function run(argv) {
  var ws = $.NSWorkspace.sharedWorkspace;
  var out = {};
  for (var i = 0; i < argv.length; i++) {
    var p = argv[i];
    // For documents, only use the system icon when an app opens them; otherwise Pane keeps its own icon.
    if (!/\.app\/?$/i.test(p)) {
      var app = ws.URLForApplicationToOpenURL($.NSURL.fileURLWithPath(p));
      if (!app || app.isNil()) continue;
    }
    var img = ws.iconForFile(p);
    var b64 = null;
    try { b64 = drawBitmap(img, 128); } catch (e) {}
    if (!b64) { try { b64 = drawImage(img, 32); } catch (e) {} }
    if (b64) out[argv[i]] = b64;
  }
  return JSON.stringify(out);
}
"#;

#[cfg(target_os = "macos")]
fn run_jxa(script: &str, args: &[String]) -> Option<serde_json::Value> {
    let out = std::process::Command::new("/usr/bin/osascript")
        .args(["-l", "JavaScript", "-e", script])
        .args(args)
        .output()
        .ok()?;
    if !out.status.success() {
        eprintln!("osascript failed: {}", String::from_utf8_lossy(&out.stderr));
        return None;
    }
    serde_json::from_slice(&out.stdout).ok()
}

/// Apps macOS recommends for this file; the default app comes first.
#[tauri::command]
async fn apps_for_file(path: String) -> Vec<AppInfo> {
    #[cfg(target_os = "macos")]
    {
        if let Some(v) = run_jxa(JXA_APPS_FOR, &[path]) {
            let def = v["def"].as_str().unwrap_or("").to_string();
            let mut apps: Vec<AppInfo> = v["apps"]
                .as_array()
                .map(|a| {
                    a.iter()
                        .filter_map(|p| p.as_str())
                        .map(|p| AppInfo { name: app_name(Path::new(p)), path: p.to_string(), is_default: p == def })
                        .collect()
                })
                .unwrap_or_default();
            // default first, then alphabetical; skip duplicate copies of the same app
            apps.sort_by(|a, b| b.is_default.cmp(&a.is_default).then(a.name.to_lowercase().cmp(&b.name.to_lowercase())));
            apps.dedup_by(|a, b| a.name == b.name);
            return apps;
        }
    }
    let _ = path;
    Vec::new()
}

/// App icons as PNG data URLs, keyed by path. Empty on other systems.
#[tauri::command]
async fn file_icons(paths: Vec<String>) -> std::collections::HashMap<String, String> {
    #[allow(unused_mut)]
    let mut map = std::collections::HashMap::new();
    #[cfg(target_os = "macos")]
    {
        if let Some(serde_json::Value::Object(obj)) = run_jxa(JXA_ICONS, &paths) {
            for (k, v) in obj {
                if let Some(b64) = v.as_str() {
                    map.insert(k, format!("data:image/png;base64,{b64}"));
                }
            }
        }
    }
    let _ = paths;
    map
}

#[tauri::command]
fn open_with(paths: Vec<String>, app: String) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("/usr/bin/open")
            .arg("-a")
            .arg(&app)
            .args(&paths)
            .spawn()
            .map_err(err)?;
    }
    #[cfg(not(target_os = "macos"))]
    {
        std::process::Command::new(&app).args(&paths).spawn().map_err(err)?;
    }
    Ok(())
}

/// Hands dragged files to the system so they can be dropped into Finder or other apps.
/// Emits "drag-out-ended" with `true` if something accepted the drop.
#[tauri::command]
async fn start_drag_out(app: AppHandle, window: tauri::WebviewWindow, paths: Vec<String>, icon: String, move_files: bool) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        let ns_window = window.ns_window().map_err(err)? as usize;
        let handle = app.clone();
        let label = window.label().to_owned();
        let (tx, rx) = std::sync::mpsc::channel();
        app.run_on_main_thread(move || {
            let on_end = Box::new(move |dropped: bool| {
                windows::send(&handle, Some(&label), "drag-out-ended", dropped);
            });
            // SAFETY: the pointer comes from Tauri's live main window, used on the main thread.
            let r = unsafe { drag_out::start(ns_window as *mut std::ffi::c_void, &paths, &icon, move_files, on_end) };
            let _ = tx.send(r);
        })
        .map_err(err)?;
        rx.recv().map_err(err)?
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (app, window, paths, icon, move_files);
        Err("Dragging files out of Pane only works on macOS for now.".into())
    }
}

/// Started at login by "Open Pane when you log in": start with the window hidden.
#[tauri::command]
fn launched_in_background() -> bool {
    std::env::args().any(|a| a == "--background")
}

/// Shares files with AirDrop, Mail or Messages (`service`), or shows the macOS Share menu
/// at the pointer when `service` is empty.
#[tauri::command]
async fn share_files(app: AppHandle, window: tauri::WebviewWindow, paths: Vec<String>, service: Option<String>) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        let ns_window = window.ns_window().map_err(err)? as usize;
        let (tx, rx) = std::sync::mpsc::channel();
        app.run_on_main_thread(move || {
            let r = match service.as_deref().filter(|s| !s.is_empty()) {
                Some(s) => share::share_with(s, &paths),
                // SAFETY: the pointer comes from Tauri's live main window, used on the main thread.
                None => unsafe { share::share_menu(ns_window as *mut std::ffi::c_void, &paths) },
            };
            let _ = tx.send(r);
        })
        .map_err(err)?;
        rx.recv().map_err(err)?
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (app, window, paths, service);
        Err("Sharing only works on macOS.".into())
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_autostart::init(tauri_plugin_autostart::MacosLauncher::LaunchAgent, Some(vec!["--background"])))
        .manage(terminal::Terminals::default())
        .manage(watch::Watch::default())
        .manage(windows::PerWindow::<TransferState>::default())
        .manage(windows::PerWindow::<extras::SizeState>::default())
        .manage(windows::PerWindow::<extras::ScanState>::default())
        .manage(windows::PerWindow::<SearchState>::default())
        .manage(windows::StartAt::default())
        .setup(|app| {
            // requests from Pane's Quick Actions in Finder's right-click menu
            finder::start(app.handle().clone());
            if let Some(main) = app.get_webview_window("main") {
                windows::hide_traffic_lights(&main);
            }
            #[cfg(target_os = "macos")]
            windows::add_dock_menu(app.handle());
            Ok(())
        })
        .on_window_event(|window, event| {
            // macOS can bring its buttons back after full screen; hide them again.
            if let tauri::WindowEvent::Resized(_) | tauri::WindowEvent::Focused(true) = event {
                if let Some(w) = window.app_handle().get_webview_window(window.label()) {
                    windows::hide_traffic_lights(&w);
                }
            }
            if let tauri::WindowEvent::Destroyed = event {
                let app = window.app_handle();
                let label = window.label();
                watch::forget(app, label);
                app.state::<windows::PerWindow<TransferState>>().forget(label);
                app.state::<windows::PerWindow<SearchState>>().forget(label);
                app.state::<windows::PerWindow<extras::SizeState>>().forget(label);
                app.state::<windows::PerWindow<extras::ScanState>>().forget(label);
                if label != "main" {
                    windows::send(app, Some("main"), "pane-window-closed", ());
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            props::item_info,
            rules::rule_preview,
            finder::take_finder_requests,
            actions::run_custom_action,
            recent::recent_files,
            finder::finder_actions_installed,
            finder::set_finder_actions,
            rules::rules_run,
            archive::archive_test,
            archive::zip_info,
            archive::sniff_archive,
            archive::archive_add,
            archive::archive_delete,
            props::props_size,
            props::props_cancel,
            props::set_attribute,
            home_dir,
            locations,
            list_dir,
            parent_dir,
            path_exists,
            path_kind,
            open_path,
            copy_items,
            move_items,
            trash_items,
            rename_item,
            create_folder,
            create_text_file,
            properties,
            all_apps,
            apps_for_file,
            file_icons,
            open_with,
            cancel_transfer,
            undo_move,
            search_start,
            volumes,
            eject_volume,
            search_cancel,
            thumbs::thumbnail,
            thumbs::folder_peek,
            watch::watch_dirs,
            tools::cloud_places,
            checks::checksums,
            checks::verify_checksums,
            checks::save_checksums,
            checks::split_file,
            checks::join_parts,
            edit::read_for_edit,
            edit::write_text,
            edit::read_bytes,
            edit::files_identical,
            archive::archive_list,
            archive::archive_extract,
            archive::archive_open,
            start_drag_out,
            pause_transfer,
            find_conflicts,
            extras::folder_sizes,
            extras::create_new_file,
            extras::dev_apps,
            extras::open_in,
            extras::extract_archive,
            extras::compress_zip,
            extras::batch_rename,
            extras::find_duplicates,
            extras::biggest_files,
            extras::cancel_scan,
            extras::ds_store_settings,
            extras::set_ds_store,
            extras::clean_mac_clutter,
            extras::read_text,
            uninstall::scan_app,
            uninstall::uninstall_app,
            uninstall::find_orphans,
            tags::set_tag,
            tags::tagged_files,
            trash_bin::trash_info,
            trash_bin::put_back,
            trash_bin::empty_trash,
            tools::quick_look,
            tools::alias_on_desktop,
            tools::image_tool,
            tools::pdf_combine,
            tools::pdf_split,
            tools::spotlight_search,
            tools::media_info,
            tools::compare_folders,
            tools::ensure_dir,
            tools::connect_server,
            tools::disk_map,
            terminal::term_open,
            terminal::term_write,
            terminal::term_resize,
            terminal::term_cd,
            terminal::term_close,
            share_files,
            launched_in_background,
            windows::new_window,
            windows::window_start
        ])
        .build(tauri::generate_context!())
        .expect("error while running Pane")
        .run(|_app, _event| {
            // Clicking Pane in the Dock while its window is hidden (it keeps running in the
            // background for the global shortcut) brings the window back.
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Reopen { has_visible_windows: false, .. } = _event {
                if let Some(w) = tauri::Manager::get_webview_window(_app, "main") {
                    let _ = w.show();
                    let _ = w.unminimize();
                    let _ = w.set_focus();
                }
            }
        });
}

#[cfg(test)]
mod move_tests {
    use super::*;

    #[test]
    fn removes_only_verified_originals() {
        let base = std::env::temp_dir().join(format!("pane-verify-{}", std::process::id()));
        let _ = fs::remove_dir_all(&base);
        let (src, dst) = (base.join("src"), base.join("dst"));
        fs::create_dir_all(src.join("sub")).unwrap();
        fs::create_dir_all(dst.join("sub")).unwrap();
        fs::write(src.join("same.txt"), "hello").unwrap();
        fs::write(dst.join("same.txt"), "hello").unwrap();
        fs::write(src.join("differs.txt"), "new").unwrap();
        fs::write(dst.join("differs.txt"), "old").unwrap();
        fs::write(src.join("sub/skipped.txt"), "never copied").unwrap();
        fs::write(src.join("sub/ok.bin"), vec![7u8; 3000]).unwrap();
        fs::write(dst.join("sub/ok.bin"), vec![7u8; 3000]).unwrap();
        let kept = remove_verified(&src, &dst);
        assert_eq!(kept, 2);
        assert!(!src.join("same.txt").exists());
        assert!(!src.join("sub/ok.bin").exists());
        assert!(src.join("differs.txt").exists());
        assert!(src.join("sub/skipped.txt").exists());
        // everything verified: the folder goes too
        let (s2, d2) = (base.join("s2"), base.join("d2"));
        fs::create_dir_all(&s2).unwrap();
        fs::create_dir_all(&d2).unwrap();
        fs::write(s2.join("a"), "x").unwrap();
        fs::write(d2.join("a"), "x").unwrap();
        assert_eq!(remove_verified(&s2, &d2), 0);
        assert!(!s2.exists());
        let _ = fs::remove_dir_all(&base);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("pane-test-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn copy_move_and_cancel() {
        let app = tauri::test::mock_app();
        let handle = app.handle().clone();
        let state = TransferState::default();
        let cancel = &state.cancel;
        let no = HashMap::new;
        let root = tmp("t");
        let src = root.join("src");
        let dst = root.join("dst");
        fs::create_dir_all(src.join("sub")).unwrap();
        fs::create_dir_all(&dst).unwrap();
        let big: Vec<u8> = (0..(9 << 20)).map(|i| (i % 251) as u8).collect();
        fs::write(src.join("big.bin"), &big).unwrap();
        fs::write(src.join("sub/a.txt"), b"hello").unwrap();

        // chunked copy path (as across drives)
        let mut pr = Prog { app: &handle, to: None, cancel, paused: None, last: Instant::now(), p: Progress {
            op: "copy".into(), dest: String::new(), done_bytes: 0, total_bytes: 0, done_files: 0,
            total_files: 0, current: String::new(), finished: false } };
        copy_file(&src.join("big.bin"), &dst.join("big-chunked.bin"), &mut pr, false).unwrap();
        assert_eq!(fs::read(dst.join("big-chunked.bin")).unwrap(), big);
        assert_eq!(pr.p.done_bytes, big.len() as u64);

        // cancelled chunked copy leaves nothing behind
        cancel.store(true, Ordering::Relaxed);
        let e = copy_file(&src.join("big.bin"), &dst.join("cancelled.bin"), &mut pr, false).unwrap_err();
        assert_eq!(e.kind(), io::ErrorKind::Interrupted);
        assert!(!dst.join("cancelled.bin").exists());

        // copying a folder, twice -> "src - Copy"
        let s = src.to_string_lossy().to_string();
        let d = dst.to_string_lossy().to_string();
        cancel.store(false, Ordering::Relaxed);
        transfer(&handle, None, &state, vec![s.clone()], d.clone(), false, no()).unwrap();
        let second = transfer(&handle, None, &state, vec![s.clone()], d.clone(), false, no()).unwrap().pairs;
        assert_eq!(second[0].1, dst.join("src - Copy").to_string_lossy());
        assert_eq!(fs::read(dst.join("src/sub/a.txt")).unwrap(), b"hello");
        assert!(dst.join("src - Copy/big.bin").exists());

        // moving into own subfolder is refused; moving elsewhere works
        assert!(transfer(&handle, None, &state, vec![s.clone()], src.join("sub").to_string_lossy().to_string(), true, no()).is_err());
        let moved = transfer(&handle, None, &state, vec![src.join("sub/a.txt").to_string_lossy().to_string()], d.clone(), true, no()).unwrap().pairs;
        assert!(!src.join("sub/a.txt").exists());
        assert!(dst.join("a.txt").exists());
        assert_eq!(moved[0].1, dst.join("a.txt").to_string_lossy());

        // undo puts it back exactly where it was
        move_back(&handle, None, cancel, moved).unwrap();
        assert!(src.join("sub/a.txt").exists());
        assert!(!dst.join("a.txt").exists());

        // a copy reports where each copy went
        let copied = transfer(&handle, None, &state, vec![src.join("sub/a.txt").to_string_lossy().to_string()], d.clone(), false, no()).unwrap().pairs;
        assert_eq!(copied[0].1, dst.join("a.txt").to_string_lossy());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn conflicts_skip_newer_and_merge() {
        let app = tauri::test::mock_app();
        let handle = app.handle().clone();
        let state = TransferState::default();
        let root = tmp("c");
        let (a, b) = (root.join("a"), root.join("b"));
        fs::create_dir_all(a.join("docs")).unwrap();
        fs::create_dir_all(b.join("docs")).unwrap();
        fs::write(a.join("x.txt"), b"new").unwrap();
        fs::write(b.join("x.txt"), b"old").unwrap();
        fs::write(a.join("docs/one.txt"), b"1").unwrap();
        fs::write(a.join("docs/same.txt"), b"incoming").unwrap();
        fs::write(b.join("docs/same.txt"), b"kept").unwrap();
        fs::write(b.join("docs/two.txt"), b"2").unwrap();
        let s = |p: &Path| p.to_string_lossy().to_string();
        let found = tauri::async_runtime::block_on(find_conflicts(vec![s(&a.join("x.txt")), s(&a.join("docs"))], s(&b)));
        assert_eq!(found.len(), 2);

        // skip leaves the old file alone
        let pol = HashMap::from([(s(&a.join("x.txt")), "skip".to_string())]);
        let r = transfer(&handle, None, &state, vec![s(&a.join("x.txt"))], s(&b), false, pol).unwrap();
        assert!(r.pairs.is_empty());
        assert_eq!(fs::read(b.join("x.txt")).unwrap(), b"old");

        // "replace if newer" skips when the incoming file is older
        let old = SystemTime::now() - std::time::Duration::from_secs(3600);
        fs::File::options().write(true).open(a.join("x.txt")).unwrap().set_modified(old).unwrap();
        let pol = HashMap::from([(s(&a.join("x.txt")), "newer".to_string())]);
        transfer(&handle, None, &state, vec![s(&a.join("x.txt"))], s(&b), false, pol).unwrap();
        assert_eq!(fs::read(b.join("x.txt")).unwrap(), b"old");

        // folders with the same name are combined; with "skip", clashing files inside stay as they were
        let pol = HashMap::from([(s(&a.join("docs")), "skip".to_string())]);
        let r = transfer(&handle, None, &state, vec![s(&a.join("docs"))], s(&b), false, pol).unwrap();
        assert!(r.failed.is_empty());
        assert_eq!(fs::read(b.join("docs/one.txt")).unwrap(), b"1");
        assert_eq!(fs::read(b.join("docs/two.txt")).unwrap(), b"2");
        assert_eq!(fs::read(b.join("docs/same.txt")).unwrap(), b"kept");
        assert!(!b.join("docs/docs").exists());
        assert!(is_package(Path::new("/Applications/Safari.app")));
        assert!(!is_plain_dir(&root.join("missing.app")));
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn matching() {
        assert!(name_matches("data1.DTA", ".dta"));
        assert!(name_matches("data1.dta", "*.dta"));
        assert!(!name_matches("data1.dta.bak", "*.dta"));
        assert!(name_matches("x1_report.dta", "x?_*"));
        assert!(!name_matches("notes.txt", ".dta"));
    }

    #[test]
    fn search_walks_subfolders() {
        use std::sync::{Arc, Mutex};
        use tauri::Listener;
        let app = tauri::test::mock_app();
        let handle = app.handle().clone();
        let root = tmp("s");
        for d in ["x1", "x2/deep", "x3", ".hidden", "Thing.app", "proj/node_modules/pkg"] {
            fs::create_dir_all(root.join(d)).unwrap();
        }
        for f in ["a.dta", "x1/b.dta", "x2/deep/c.dta", "x3/notes.txt", ".hidden/d.dta", "Thing.app/e.dta", "proj/node_modules/pkg/z.dta"] {
            fs::write(root.join(f), b"1").unwrap();
        }
        let got = Arc::new(Mutex::new(Vec::<String>::new()));
        let done = Arc::new(Mutex::new(false));
        let (g, d) = (got.clone(), done.clone());
        handle.listen("search-results", move |ev| {
            let v: serde_json::Value = serde_json::from_str(ev.payload()).unwrap();
            for it in v["items"].as_array().unwrap() {
                g.lock().unwrap().push(it["name"].as_str().unwrap().to_string());
            }
            if v["done"].as_bool().unwrap() {
                *d.lock().unwrap() = true;
            }
        });
        let current = std::sync::atomic::AtomicU64::new(7);
        run_search(&handle, None, &current, 7, &root, "*.dta", false, true);
        assert!(*done.lock().unwrap());
        let mut names = got.lock().unwrap().clone();
        names.sort();
        assert_eq!(names, vec!["a.dta", "b.dta", "c.dta"]); // not hidden, not inside the .app or node_modules
        // the search language: either word, without one, only folders
        let run = |q: &str, junk: bool| {
            got.lock().unwrap().clear();
            *done.lock().unwrap() = false;
            run_search(&handle, None, &current, 7, &root, q, false, junk);
            assert!(*done.lock().unwrap());
            let mut n = got.lock().unwrap().clone();
            n.sort();
            n
        };
        assert_eq!(run("*.dta", false), vec!["a.dta", "b.dta", "c.dta", "z.dta"], "node_modules searched when asked");
        assert_eq!(run("a.dta | notes", true), vec!["a.dta", "notes.txt"]);
        assert_eq!(run("ext:dta -b -c", true), vec!["a.dta"]);
        assert_eq!(run("kind:folder x", true), vec!["x1", "x2", "x3"]);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn volumes_have_sizes() {
        let v = tauri::async_runtime::block_on(volumes());
        assert!(v[0].is_boot && v[0].path == "/");
        assert!(v[0].total > 0 && v[0].free <= v[0].total);
    }
}
