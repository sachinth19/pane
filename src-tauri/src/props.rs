//! The Properties window: quick facts about an item, its size worked out in the background
//! (with live progress, using almost no memory), and the attribute switches.

use serde::Serialize;
use std::fs;
use std::os::unix::fs::{MetadataExt, PermissionsExt};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::AppHandle;

use super::err;
use crate::tags::{read_tags, Tag};

#[derive(Serialize)]
pub struct ItemInfo {
    name: String,
    path: String,
    parent: String,
    is_dir: bool,
    /// A folder macOS shows as one item, like an .app.
    is_package: bool,
    is_symlink: bool,
    link_target: Option<String>,
    /// Bytes for a file; 0 for a folder (its size comes from `props_size`).
    size: u64,
    /// Space actually used on disk (blocks), for a file.
    on_disk: u64,
    created: Option<u64>,
    modified: Option<u64>,
    accessed: Option<u64>,
    readonly: bool,
    hidden: bool,
    /// The name starts with a dot, so it's always hidden.
    dot_hidden: bool,
    locked: bool,
    owner: String,
    group: String,
    /// Like "rwxr-xr-x".
    mode: String,
    /// Web addresses a download came from, newest first.
    where_from: Vec<String>,
    tags: Vec<Tag>,
    /// An app's version, from its Info.plist.
    version: Option<String>,
}

const PACKAGES: &[&str] = &["app", "bundle", "framework", "plugin", "kext", "pkg", "photoslibrary", "rtfd", "xcodeproj", "playground"];
#[cfg(target_os = "macos")]
const UF_IMMUTABLE: u32 = 0x0000_0002;
#[cfg(target_os = "macos")]
const UF_HIDDEN: u32 = 0x0000_8000;

fn ms(t: std::io::Result<SystemTime>) -> Option<u64> {
    t.ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map(|d| d.as_millis() as u64)
}

pub(crate) fn mode_string(mode: u32) -> String {
    let mut s = String::with_capacity(9);
    for shift in [6, 3, 0] {
        let b = (mode >> shift) & 7;
        s.push(if b & 4 != 0 { 'r' } else { '-' });
        s.push(if b & 2 != 0 { 'w' } else { '-' });
        s.push(if b & 1 != 0 { 'x' } else { '-' });
    }
    s
}

fn user_name(uid: u32) -> String {
    // SAFETY: getpwuid returns null or a pointer to a static record we only read here.
    unsafe {
        let pw = libc::getpwuid(uid);
        if pw.is_null() || (*pw).pw_name.is_null() {
            return uid.to_string();
        }
        std::ffi::CStr::from_ptr((*pw).pw_name).to_string_lossy().into_owned()
    }
}

fn group_name(gid: u32) -> String {
    // SAFETY: as above, for the group record.
    unsafe {
        let gr = libc::getgrgid(gid);
        if gr.is_null() || (*gr).gr_name.is_null() {
            return gid.to_string();
        }
        std::ffi::CStr::from_ptr((*gr).gr_name).to_string_lossy().into_owned()
    }
}

#[cfg(target_os = "macos")]
fn flags(meta: &fs::Metadata) -> u32 {
    use std::os::macos::fs::MetadataExt as _;
    meta.st_flags()
}
#[cfg(not(target_os = "macos"))]
fn flags(_meta: &fs::Metadata) -> u32 {
    0
}

#[cfg(target_os = "macos")]
fn read_xattr(path: &Path, attr: &str) -> Option<Vec<u8>> {
    use std::os::unix::ffi::OsStrExt;
    let p = std::ffi::CString::new(path.as_os_str().as_bytes()).ok()?;
    let name = std::ffi::CString::new(attr).ok()?;
    // SAFETY: valid C strings; a null buffer asks for the size first.
    unsafe {
        let size = libc::getxattr(p.as_ptr(), name.as_ptr(), std::ptr::null_mut(), 0, 0, 0);
        if size <= 0 || size > 1 << 20 {
            return None;
        }
        let mut buf = vec![0u8; size as usize];
        let got = libc::getxattr(p.as_ptr(), name.as_ptr(), buf.as_mut_ptr() as *mut libc::c_void, buf.len(), 0, 0);
        if got <= 0 {
            return None;
        }
        buf.truncate(got as usize);
        Some(buf)
    }
}

fn where_from(path: &Path) -> Vec<String> {
    #[cfg(target_os = "macos")]
    if let Some(bytes) = read_xattr(path, "com.apple.metadata:kMDItemWhereFroms") {
        return parse_where_from(&bytes);
    }
    let _ = path;
    Vec::new()
}

#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub(crate) fn parse_where_from(bytes: &[u8]) -> Vec<String> {
    plist::from_bytes::<Vec<String>>(bytes)
        .unwrap_or_default()
        .into_iter()
        .filter(|s| !s.trim().is_empty())
        .take(3)
        .collect()
}

fn app_version(dir: &Path) -> Option<String> {
    let v: plist::Value = plist::from_file(dir.join("Contents/Info.plist")).ok()?;
    let d = v.as_dictionary()?;
    d.get("CFBundleShortVersionString")
        .or_else(|| d.get("CFBundleVersion"))
        .and_then(|v| v.as_string())
        .map(str::to_string)
}

/// Facts about one item. Quick: it never walks a folder.
#[tauri::command]
pub async fn item_info(path: String) -> Result<ItemInfo, String> {
    let p = PathBuf::from(&path);
    let link = fs::symlink_metadata(&p).map_err(err)?;
    let is_symlink = link.file_type().is_symlink();
    let meta = if is_symlink { fs::metadata(&p).unwrap_or(link.clone()) } else { link };
    let name = p.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| path.clone());
    let ext = p.extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default();
    let is_dir = meta.is_dir();
    let is_package = is_dir && PACKAGES.contains(&ext.as_str());
    let f = flags(&meta);
    #[cfg(target_os = "macos")]
    let (flag_hidden, locked) = (f & UF_HIDDEN != 0, f & UF_IMMUTABLE != 0);
    #[cfg(not(target_os = "macos"))]
    let (flag_hidden, locked) = (f != 0, false);
    let dot_hidden = name.starts_with('.');
    Ok(ItemInfo {
        parent: p.parent().map(|x| x.to_string_lossy().into_owned()).unwrap_or_default(),
        link_target: if is_symlink { fs::read_link(&p).ok().map(|t| t.to_string_lossy().into_owned()) } else { None },
        size: if is_dir { 0 } else { meta.len() },
        on_disk: if is_dir { 0 } else { meta.blocks() * 512 },
        created: ms(meta.created()),
        modified: ms(meta.modified()),
        accessed: ms(meta.accessed()),
        readonly: meta.permissions().readonly(),
        hidden: dot_hidden || flag_hidden,
        dot_hidden,
        locked,
        owner: user_name(meta.uid()),
        group: group_name(meta.gid()),
        mode: mode_string(meta.mode()),
        where_from: if is_dir { Vec::new() } else { where_from(&p) },
        tags: read_tags(&p),
        version: if ext == "app" { app_version(&p) } else { None },
        is_dir,
        is_package,
        is_symlink,
        name,
        path,
    })
}

// ---------- size, in the background ----------

/// The newest size job of each window.
static SIZE_JOB: std::sync::LazyLock<crate::windows::PerWindow<AtomicU64>> = std::sync::LazyLock::new(Default::default);

#[derive(Serialize, Clone, Default, Debug, PartialEq)]
pub struct SizeProgress {
    id: u64,
    size: u64,
    on_disk: u64,
    files: u64,
    folders: u64,
    done: bool,
}

/// Adds up `paths` (files and everything inside folders). Keeps only a list of folders still
/// to visit, never the files, so memory stays tiny even for millions of items. Symbolic links
/// are counted as themselves, not followed. `tick` gets the running totals now and then;
/// returning false from `go` stops early.
pub(crate) fn measure(paths: &[String], go: &dyn Fn() -> bool, tick: &mut dyn FnMut(&SizeProgress)) -> Option<SizeProgress> {
    let mut t = SizeProgress::default();
    let mut stack: Vec<PathBuf> = Vec::new();
    let mut last = Instant::now();
    let mut n = 0u32;
    let add = |m: &fs::Metadata, t: &mut SizeProgress| {
        t.files += 1;
        t.size += m.len();
        t.on_disk += m.blocks() * 512;
    };
    for p in paths {
        let Ok(m) = fs::symlink_metadata(p) else { continue };
        if m.is_dir() {
            stack.push(PathBuf::from(p));
        } else {
            add(&m, &mut t);
        }
    }
    while let Some(dir) = stack.pop() {
        let Ok(rd) = fs::read_dir(&dir) else { continue };
        for e in rd.flatten() {
            n = n.wrapping_add(1);
            if n % 512 == 0 {
                if !go() {
                    return None;
                }
                if last.elapsed() > Duration::from_millis(150) {
                    last = Instant::now();
                    tick(&t);
                }
            }
            let Ok(m) = e.metadata() else { continue };
            if m.is_dir() {
                t.folders += 1;
                stack.push(e.path());
            } else {
                add(&m, &mut t);
            }
        }
    }
    t.done = true;
    Some(t)
}

/// Works out the total size of `paths`, sending "props-size" events as it goes.
/// A newer call, or `props_cancel`, stops it.
#[tauri::command]
pub async fn props_size(app: AppHandle, window: tauri::WebviewWindow, paths: Vec<String>, id: u64) -> Result<(), String> {
    let label = window.label().to_owned();
    let job = SIZE_JOB.get(&label);
    job.store(id, Ordering::Relaxed);
    tauri::async_runtime::spawn_blocking(move || {
        let go = || job.load(Ordering::Relaxed) == id;
        let mut tick = |t: &SizeProgress| {
            crate::windows::send(&app, Some(&label), "props-size", SizeProgress { id, ..t.clone() });
        };
        if let Some(t) = measure(&paths, &go, &mut tick) {
            crate::windows::send(&app, Some(&label), "props-size", SizeProgress { id, ..t });
        }
    })
    .await
    .map_err(err)
}

#[tauri::command]
pub fn props_cancel(window: tauri::WebviewWindow) {
    SIZE_JOB.get(window.label()).store(0, Ordering::Relaxed);
}

// ---------- attributes ----------

/// Turns "readonly", "hidden" or "locked" on or off.
#[tauri::command]
pub fn set_attribute(path: String, attr: String, on: bool) -> Result<(), String> {
    let p = Path::new(&path);
    let meta = fs::symlink_metadata(p).map_err(err)?;
    match attr.as_str() {
        "readonly" => {
            let mut perm = meta.permissions();
            let mode = perm.mode();
            perm.set_mode(if on { mode & !0o222 } else { mode | 0o200 });
            fs::set_permissions(p, perm).map_err(|e| explain(e, &path))
        }
        "hidden" | "locked" => {
            if attr == "hidden" && !on && p.file_name().is_some_and(|n| n.to_string_lossy().starts_with('.')) {
                return Err("Names that start with a dot are always hidden. Rename it to show it.".into());
            }
            set_flag(p, &meta, &attr, on)
        }
        _ => Err(format!("Unknown attribute: {attr}")),
    }
}

#[cfg(target_os = "macos")]
fn set_flag(p: &Path, meta: &fs::Metadata, attr: &str, on: bool) -> Result<(), String> {
    use std::os::unix::ffi::OsStrExt;
    let bit = if attr == "hidden" { UF_HIDDEN } else { UF_IMMUTABLE };
    let cur = flags(meta);
    let next = if on { cur | bit } else { cur & !bit };
    let c = std::ffi::CString::new(p.as_os_str().as_bytes()).map_err(err)?;
    // SAFETY: valid C string path; chflags only changes the item's flags.
    let r = unsafe { libc::chflags(c.as_ptr(), next as _) };
    if r == 0 {
        Ok(())
    } else {
        Err(explain(std::io::Error::last_os_error(), &p.to_string_lossy()))
    }
}
#[cfg(not(target_os = "macos"))]
fn set_flag(_p: &Path, _meta: &fs::Metadata, _attr: &str, _on: bool) -> Result<(), String> {
    Err("Only available on macOS.".into())
}

fn explain(e: std::io::Error, path: &str) -> String {
    if e.kind() == std::io::ErrorKind::PermissionDenied {
        format!("You don't have permission to change {path}.")
    } else {
        e.to_string()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn modes() {
        assert_eq!(mode_string(0o755), "rwxr-xr-x");
        assert_eq!(mode_string(0o640), "rw-r-----");
    }

    #[test]
    fn where_from_plist() {
        let v = vec!["https://example.com/a.zip".to_string(), "https://example.com/".to_string(), "".to_string()];
        let mut buf = Vec::new();
        plist::to_writer_binary(&mut buf, &v).unwrap();
        assert_eq!(parse_where_from(&buf), vec!["https://example.com/a.zip", "https://example.com/"]);
    }

    #[test]
    fn measures_without_following_links() {
        let d = std::env::temp_dir().join(format!("pane-props-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(d.join("a/b")).unwrap();
        fs::write(d.join("one.txt"), b"hello").unwrap();
        fs::write(d.join("a/b/two.txt"), vec![0u8; 1000]).unwrap();
        std::os::unix::fs::symlink("/", d.join("root-link")).unwrap();
        let mut ticks = 0;
        let t = measure(&[d.to_string_lossy().into_owned()], &|| true, &mut |_| ticks += 1).unwrap();
        assert_eq!((t.folders, t.files), (2, 3));
        assert!(t.size >= 1005 && t.size < 2000, "size {}", t.size);
        assert!(t.done);
        // stopping early gives nothing
        let many: Vec<String> = (0..600).map(|i| { let f = d.join(format!("f{i}")); fs::write(&f, b"x").unwrap(); f.to_string_lossy().into_owned() }).collect();
        let _ = many;
        assert!(measure(&[d.to_string_lossy().into_owned()], &|| false, &mut |_| {}).is_none());
        fs::set_permissions(d.join("one.txt"), fs::Permissions::from_mode(0o644)).unwrap();
        set_attribute(d.join("one.txt").to_string_lossy().into_owned(), "readonly".into(), true).unwrap();
        assert!(fs::metadata(d.join("one.txt")).unwrap().permissions().readonly());
        set_attribute(d.join("one.txt").to_string_lossy().into_owned(), "readonly".into(), false).unwrap();
        assert!(!fs::metadata(d.join("one.txt")).unwrap().permissions().readonly());
        fs::remove_dir_all(&d).unwrap();
    }
}
