//! Convenience features that Finder doesn't have: folder sizes, new Office files, "Open in
//! Terminal", archives, batch rename, duplicate and big-file finders, .DS_Store control and
//! text previews.

use serde::Serialize;
use std::collections::{BinaryHeap, HashMap};
use std::fs;
use std::hash::Hasher;
use std::io::{self, Read};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, State};

use super::{err, numbered_name};

fn now_nanos() -> u128 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0)
}

fn mtime_ms(m: &fs::Metadata) -> Option<u64> {
    m.modified().ok()?.duration_since(UNIX_EPOCH).ok().map(|d| d.as_millis() as u64)
}

fn is_app_bundle(p: &Path) -> bool {
    p.extension().is_some_and(|e| e.eq_ignore_ascii_case("app"))
}

/// Splits "report.final.docx" into ("report.final", ".docx"); folders keep their whole name.
fn split_name(name: &str, is_dir: bool) -> (String, String) {
    if is_dir {
        return (name.to_string(), String::new());
    }
    match name.rfind('.') {
        Some(i) if i > 0 => (name[..i].to_string(), name[i..].to_string()),
        _ => (name.to_string(), String::new()),
    }
}

// ---------- Folder sizes (Details view) ----------

/// The newest folder-size request; older ones stop as soon as they notice.
#[derive(Default)]
pub struct SizeState {
    current: AtomicU64,
}

#[derive(Serialize, Clone)]
struct FolderSize {
    id: u64,
    path: String,
    size: u64,
}

/// Total size of everything inside `path`, or None if `stop` became true.
pub(crate) fn dir_size(path: &Path, stop: &dyn Fn() -> bool) -> Option<u64> {
    let mut total = 0u64;
    let mut stack = vec![path.to_path_buf()];
    let mut n = 0u32;
    while let Some(dir) = stack.pop() {
        let Ok(rd) = fs::read_dir(&dir) else { continue };
        for e in rd.flatten() {
            n += 1;
            if n % 256 == 0 && stop() {
                return None;
            }
            let Ok(m) = e.metadata() else { continue };
            if m.is_dir() {
                stack.push(e.path());
            } else {
                total += m.len();
            }
        }
    }
    Some(total)
}

/// Works out the sizes of `paths` one by one, sending a "folder-size" event for each.
/// A newer request (another `id`) stops this one.
#[tauri::command]
pub async fn folder_sizes(app: AppHandle, window: tauri::WebviewWindow, state: State<'_, crate::windows::PerWindow<SizeState>>, paths: Vec<String>, id: u64) -> Result<(), String> {
    let st = state.get(window.label());
    let label = window.label().to_owned();
    st.current.store(id, Ordering::Relaxed);
    tauri::async_runtime::spawn_blocking(move || {
        let stop = || st.current.load(Ordering::Relaxed) != id;
        for p in paths {
            if stop() {
                return;
            }
            if let Some(size) = dir_size(Path::new(&p), &stop) {
                crate::windows::send(&app, Some(&label), "folder-size", FolderSize { id, path: p, size });
            }
        }
    })
    .await
    .map_err(err)
}

// ---------- New files ----------

const BLANK_DOCX: &[u8] = include_bytes!("../templates/blank.docx");
const BLANK_XLSX: &[u8] = include_bytes!("../templates/blank.xlsx");
const BLANK_PPTX: &[u8] = include_bytes!("../templates/blank.pptx");

/// Makes a new empty file of the given kind with a Windows-style name, e.g.
/// "New Microsoft Word Document.docx", numbered if that name is taken.
#[tauri::command]
pub fn create_new_file(dir: String, kind: String) -> Result<String, String> {
    let (stem, ext, bytes): (&str, &str, &[u8]) = match kind.as_str() {
        "txt" => ("New Text Document", ".txt", b""),
        "md" => ("New Markdown File", ".md", b""),
        "rtf" => ("New Rich Text Document", ".rtf", b"{\\rtf1\\ansi\\deff0 }"),
        "docx" => ("New Microsoft Word Document", ".docx", BLANK_DOCX),
        "xlsx" => ("New Microsoft Excel Worksheet", ".xlsx", BLANK_XLSX),
        "pptx" => ("New Microsoft PowerPoint Presentation", ".pptx", BLANK_PPTX),
        _ => return Err(format!("Unknown file type: {kind}")),
    };
    let path = numbered_name(Path::new(&dir), stem, ext);
    fs::write(&path, bytes).map_err(err)?;
    Ok(path.to_string_lossy().to_string())
}

// ---------- Open in Terminal / VS Code ----------

#[derive(Serialize)]
pub struct DevApps {
    vscode: bool,
    iterm: bool,
}

fn app_installed(name: &str) -> bool {
    let home = dirs::home_dir().unwrap_or_default();
    [PathBuf::from("/Applications"), home.join("Applications")]
        .iter()
        .any(|d| d.join(format!("{name}.app")).exists())
}

/// Which optional developer apps are installed, so the menus only offer those.
#[tauri::command]
pub fn dev_apps() -> DevApps {
    DevApps { vscode: app_installed("Visual Studio Code"), iterm: app_installed("iTerm") }
}

/// Opens Terminal, iTerm or VS Code at `path` (a file opens its folder in the terminal).
#[tauri::command]
pub fn open_in(path: String, app: String) -> Result<(), String> {
    let p = Path::new(&path);
    let folder = if p.is_dir() && !is_app_bundle(p) { p.to_path_buf() } else { p.parent().unwrap_or(p).to_path_buf() };
    let (args, label): (Vec<String>, &str) = match app.as_str() {
        "terminal" => (vec!["-a".into(), "Terminal".into(), folder.to_string_lossy().into()], "Terminal"),
        "iterm" => (vec!["-a".into(), "iTerm".into(), folder.to_string_lossy().into()], "iTerm"),
        "vscode" => (vec!["-b".into(), "com.microsoft.VSCode".into(), path.clone()], "Visual Studio Code"),
        // the default text editor (TextEdit unless changed)
        "editor" => (vec!["-t".into(), path.clone()], "the text editor"),
        _ => return Err(format!("Unknown app: {app}")),
    };
    let ok = Command::new("/usr/bin/open").args(&args).status().map(|s| s.success()).unwrap_or(false);
    if ok { Ok(()) } else { Err(format!("Couldn't open {label}. Is it installed?")) }
}

// ---------- Archives ----------

const ARCHIVE_EXTS: &[&str] = &[
    ".tar.gz", ".tar.bz2", ".tar.xz", ".tar.zst", ".tar.lz4", ".tar.lzma", ".tar.z", ".tgz", ".tbz", ".tbz2", ".txz", ".tzst",
    ".zip", ".zipx", ".rar", ".7z", ".tar", ".cpio", ".xar", ".pkg", ".jar", ".war", ".apk", ".ipa", ".cbz", ".cbr", ".cb7",
    ".deb", ".rpm", ".cab", ".lzh", ".lha", ".iso",
];

/// A single compressed file (not a tar inside): "notes.txt.gz" -> Some("gz").
fn single_compressed(name: &str) -> Option<&'static str> {
    let l = name.to_lowercase();
    if l.contains(".tar.") {
        return None;
    }
    ["gz", "bz2", "xz", "zst", "lz4", "lzma", "z"].into_iter().find(|e| l.ends_with(&format!(".{e}")) && l.len() > e.len() + 1)
}

/// Decompresses one .gz/.bz2/.xz/.zst/.lz4 file next to itself, with the macOS tools.
fn decompress_single(src: &Path, ext: &str) -> Result<PathBuf, String> {
    let parent = src.parent().ok_or("No folder to extract into")?;
    let name = src.file_name().unwrap_or_default().to_string_lossy().to_string();
    let plain = &name[..name.len() - ext.len() - 1];
    let (stem, e) = split_name(plain, false);
    let target = numbered_name(parent, &stem, &e);
    let candidates: Vec<(String, Vec<&str>)> = {
        let mut v = vec![(tool("/usr/bin/bsdcat", "bsdcat"), vec![])];
        let t = match ext {
            "gz" | "z" => Some(("/usr/bin/gzip", "gzip")),
            "bz2" => Some(("/usr/bin/bzip2", "bzip2")),
            "xz" | "lzma" => Some(("/usr/bin/xz", "xz")),
            "zst" => Some(("/opt/homebrew/bin/zstd", "zstd")),
            "lz4" => Some(("/opt/homebrew/bin/lz4", "lz4")),
            _ => None,
        };
        if let Some((mac, fb)) = t {
            v.push((tool(mac, fb), vec!["-dc"]));
        }
        v
    };
    let mut last = String::from("No tool to decompress it was found.");
    for (prog, args) in candidates {
        let file = fs::File::create(&target).map_err(err)?;
        match Command::new(&prog).args(&args).arg(src).stdin(Stdio::null()).stdout(file).stderr(Stdio::piped()).output() {
            Ok(o) if o.status.success() => return Ok(target),
            Ok(o) => last = String::from_utf8_lossy(&o.stderr).trim().to_string(),
            Err(e) => last = e.to_string(),
        }
    }
    let _ = fs::remove_file(&target);
    Err(format!("Couldn't decompress \"{name}\". {last}"))
}

fn archive_stem(name: &str) -> String {
    let lower = name.to_lowercase();
    for e in ARCHIVE_EXTS {
        if lower.ends_with(e) && lower.len() > e.len() {
            return name[..name.len() - e.len()].to_string();
        }
    }
    split_name(name, false).0
}

fn tool(mac: &str, fallback: &str) -> String {
    if Path::new(mac).exists() { mac.into() } else { fallback.into() }
}

/// Extracts a .zip, .rar, .7z or .tar archive next to itself. One item inside comes out
/// as-is; several go into a folder named after the archive. Errors with "__password__"
/// when the archive needs a password (or "__wrong_password__" if the one given was wrong).
#[tauri::command]
pub async fn extract_archive(path: String, password: Option<String>) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || extract_archive_now(path, password)).await.map_err(err)?
}

fn extract_archive_now(path: String, password: Option<String>) -> Result<String, String> {
    let src = PathBuf::from(&path);
    let parent = src.parent().ok_or("No folder to extract into")?.to_path_buf();
    let mut name = src.file_name().unwrap_or_default().to_string_lossy().to_string();
    if let Some(ext) = single_compressed(&name) {
        return decompress_single(&src, ext).map(|t| t.to_string_lossy().to_string());
    }
    // split archives ("x.zip.001", "x.zip" + "x.z01") are joined first
    let real = crate::archive::prepare(&src)?;
    if crate::archive::split_parts(&src).is_some() {
        name.truncate(name.len() - 4);
    }
    let encrypted_zip = crate::archive::read_zip_info(&real).encrypted;
    let tmp = parent.join(format!(".pane-extract-{}", now_nanos()));
    fs::create_dir_all(&tmp).map_err(err)?;
    let mut cmd = Command::new(tool("/usr/bin/bsdtar", "bsdtar"));
    cmd.arg("-x").arg("-f").arg(&real).arg("-C").arg(&tmp);
    if let Some(pw) = password.as_deref().filter(|p| !p.is_empty()) {
        cmd.arg("--passphrase").arg(pw);
    }
    let out = cmd.stdin(Stdio::null()).output().map_err(err)?;
    if !out.status.success() {
        let _ = fs::remove_dir_all(&tmp);
        let msg = String::from_utf8_lossy(&out.stderr).to_string();
        let l = msg.to_lowercase();
        if l.contains("passphrase") || l.contains("encrypt") || l.contains("password") || l.contains("decrypt") {
            return Err(if password.is_some() { "__wrong_password__".into() } else { "__password__".into() });
        }
        return Err(format!("Couldn't extract \"{name}\". {}", msg.trim()));
    }
    // Leave out Mac resource-fork clutter that some zips carry, and the readable password hint.
    let _ = fs::remove_dir_all(tmp.join("__MACOSX"));
    if encrypted_zip {
        let _ = fs::remove_file(tmp.join(crate::archive::HINT_FILE));
    }
    let _ = fs::remove_file(tmp.join(".DS_Store"));
    let items: Vec<PathBuf> = fs::read_dir(&tmp).map_err(err)?.flatten().map(|e| e.path()).collect();
    let target = if items.len() == 1 {
        let only = &items[0];
        let n = only.file_name().unwrap_or_default().to_string_lossy().to_string();
        let (stem, ext) = split_name(&n, only.is_dir());
        let t = numbered_name(&parent, &stem, &ext);
        fs::rename(only, &t).map_err(err)?;
        let _ = fs::remove_dir(&tmp);
        t
    } else {
        let t = numbered_name(&parent, &archive_stem(&name), "");
        fs::rename(&tmp, &t).map_err(err)?;
        t
    };
    Ok(target.to_string_lossy().to_string())
}

#[derive(Serialize)]
pub struct Compressed {
    path: String,
    /// The password uses AES-256 (false: the older, weaker zip password).
    aes: bool,
}

/// Compresses the items (all in one folder) into a .zip next to them. With a password the
/// zip uses AES-256 when `strong` (the default), otherwise the older zip password that every
/// unzip tool opens. A hint is saved as a readable "Password hint.txt" inside. `name` sets
/// the zip's name (without .zip).
#[tauri::command]
pub async fn compress_zip(paths: Vec<String>, password: Option<String>, hint: Option<String>, name: Option<String>, strong: Option<bool>) -> Result<Compressed, String> {
    tauri::async_runtime::spawn_blocking(move || compress_now(paths, password, hint, name, strong.unwrap_or(true))).await.map_err(err)?
}

#[cfg(test)]
pub(crate) fn compress_for_test(paths: Vec<String>, password: Option<String>, hint: Option<String>, name: Option<String>, strong: bool) -> Result<bool, String> {
    compress_now(paths, password, hint, name, strong).map(|c| c.aes)
}

fn compress_now(paths: Vec<String>, password: Option<String>, hint: Option<String>, name: Option<String>, strong: bool) -> Result<Compressed, String> {
    let first = PathBuf::from(paths.first().ok_or("Nothing to compress")?);
    let parent = first.parent().ok_or("No folder")?.to_path_buf();
    if paths.iter().any(|p| Path::new(p).parent() != Some(parent.as_path())) {
        return Err("Select items from one folder to compress them together.".into());
    }
    let stem = match name.as_deref().map(str::trim).filter(|n| !n.is_empty()) {
        Some(n) => n.to_string(),
        None if paths.len() == 1 => {
            let n = first.file_name().unwrap_or_default().to_string_lossy().to_string();
            split_name(&n, first.is_dir()).0
        }
        None => "Archive".to_string(),
    };
    let out_path = numbered_name(&parent, &stem, ".zip");
    let names: Vec<std::ffi::OsString> = paths.iter().map(|p| Path::new(p).file_name().unwrap_or_default().to_os_string()).collect();
    let pw = password.as_deref().filter(|p| !p.is_empty());
    let mut aes = false;
    let mut done = false;
    if let (Some(pw), true) = (pw, strong) {
        let out = Command::new(tool("/usr/bin/bsdtar", "bsdtar"))
            .current_dir(&parent)
            .args(["-c", "--format", "zip", "--options", "zip:encryption=aes256", "--passphrase"])
            .arg(pw)
            .args(["--exclude", ".DS_Store", "--exclude", "__MACOSX", "-f"])
            .arg(&out_path)
            .arg("--")
            .args(&names)
            .stdin(Stdio::null())
            .output()
            .map_err(err)?;
        if out.status.success() {
            aes = true;
            done = true;
        } else {
            // a bsdtar without AES support: fall back to the standard zip password below
            let _ = fs::remove_file(&out_path);
        }
    }
    if !done {
        let mut cmd = Command::new(tool("/usr/bin/zip", "zip"));
        cmd.current_dir(&parent).args(["-q", "-r", "-y", "-X"]);
        if let Some(pw) = pw {
            cmd.arg("-P").arg(pw);
        }
        cmd.arg(&out_path);
        for n in &names {
            // "./name" so a file whose name starts with "-" is never taken as a zip option
            cmd.arg(Path::new(".").join(n));
        }
        cmd.args(["-x", "*.DS_Store", "__MACOSX/*"]);
        let out = cmd.stdin(Stdio::null()).output().map_err(err)?;
        if !out.status.success() {
            let _ = fs::remove_file(&out_path);
            return Err(format!("Couldn't create the zip file. {}", String::from_utf8_lossy(&out.stderr).trim()));
        }
    }
    if let (Some(_), Some(h)) = (pw, hint.as_deref().map(str::trim).filter(|h| !h.is_empty())) {
        let dir = std::env::temp_dir().join(format!("pane-hint-{}", now_nanos()));
        fs::create_dir_all(&dir).map_err(err)?;
        let f = dir.join(crate::archive::HINT_FILE);
        fs::write(&f, format!("{h}\n")).map_err(err)?;
        // stored (-0), not encrypted: anyone can read the hint, nothing else
        let out = Command::new(tool("/usr/bin/zip", "zip")).args(["-q", "-j", "-0"]).arg(&out_path).arg(&f).stdin(Stdio::null()).output();
        let _ = fs::remove_dir_all(&dir);
        if !out.map(|o| o.status.success()).unwrap_or(false) {
            return Err("The zip was made, but its password hint couldn't be added.".into());
        }
    }
    Ok(Compressed { path: out_path.to_string_lossy().to_string(), aes })
}

// ---------- Batch rename ----------

/// Renames many items at once. `pairs` are (current path, new name). Names can be swapped
/// (a->b, b->a) because everything is moved to a temporary name first. Returns
/// (old path, new path) pairs for undo.
#[tauri::command]
pub fn batch_rename(pairs: Vec<(String, String)>) -> Result<Vec<(String, String)>, String> {
    let mut plan: Vec<(PathBuf, PathBuf)> = Vec::new();
    let mut seen: HashMap<String, ()> = HashMap::new();
    let sources: Vec<String> = pairs.iter().map(|(p, _)| p.to_lowercase()).collect();
    for (from, name) in &pairs {
        let name = name.trim();
        if name.is_empty() || name.contains('/') || name.contains(':') || name == "." || name == ".." {
            return Err(format!("\"{name}\" isn't a valid name."));
        }
        let src = PathBuf::from(from);
        let dst = src.parent().ok_or("No folder")?.join(name);
        let key = dst.to_string_lossy().to_lowercase();
        if seen.insert(key.clone(), ()).is_some() {
            return Err(format!("Two items would both be called \"{name}\"."));
        }
        // Taken by something that isn't being renamed itself (macOS names ignore case).
        if dst != src && fs::symlink_metadata(&dst).is_ok() && !sources.contains(&key) {
            return Err(format!("There's already an item called \"{name}\" in this folder."));
        }
        if dst != src {
            plan.push((src, dst));
        }
    }
    let stamp = now_nanos();
    let mut temps: Vec<(PathBuf, PathBuf, PathBuf)> = Vec::new();
    for (i, (src, dst)) in plan.iter().enumerate() {
        let tmp = src.with_file_name(format!(".pane-rename-{stamp}-{i}"));
        if let Err(e) = fs::rename(src, &tmp) {
            for (s, t, _) in temps.iter().rev() {
                let _ = fs::rename(t, s);
            }
            return Err(format!("Couldn't rename \"{}\": {e}", src.display()));
        }
        temps.push((src.clone(), tmp, dst.clone()));
    }
    let mut done = Vec::new();
    for (src, tmp, dst) in &temps {
        if let Err(e) = fs::rename(tmp, dst) {
            let _ = fs::rename(tmp, src);
            return Err(format!("Couldn't rename \"{}\": {e}", src.display()));
        }
        done.push((src.to_string_lossy().to_string(), dst.to_string_lossy().to_string()));
    }
    Ok(done)
}

// ---------- Duplicate and big-file finders ----------

#[derive(Default)]
pub struct ScanState {
    current: AtomicU64,
}

impl ScanState {
    /// The newest scan's number; older scans stop when it changes.
    pub(crate) fn current(&self) -> &AtomicU64 {
        &self.current
    }
}

#[derive(Serialize, Clone, PartialEq, Eq, PartialOrd, Ord)]
pub struct FileInfo {
    size: u64,
    path: String,
    modified: Option<u64>,
}

const SCAN_LIMIT: usize = 500_000;

/// Every regular file under `root`, skipping hidden items and the insides of apps.
fn walk_files(root: &Path, stop: &dyn Fn() -> bool, mut each: impl FnMut(&Path, &fs::Metadata)) -> Result<(), String> {
    let mut stack = vec![root.to_path_buf()];
    let mut n = 0usize;
    while let Some(dir) = stack.pop() {
        let Ok(rd) = fs::read_dir(&dir) else { continue };
        for e in rd.flatten() {
            n += 1;
            if n % 512 == 0 && stop() {
                return Err("__cancelled__".into());
            }
            if n > SCAN_LIMIT {
                return Ok(());
            }
            if e.file_name().to_string_lossy().starts_with('.') {
                continue;
            }
            let Ok(m) = fs::symlink_metadata(e.path()) else { continue };
            let p = e.path();
            if m.is_dir() {
                if !is_app_bundle(&p) {
                    stack.push(p);
                }
            } else if m.is_file() {
                each(&p, &m);
            }
        }
    }
    Ok(())
}

fn hash_file(p: &Path, limit: Option<u64>) -> io::Result<u64> {
    let mut f = fs::File::open(p)?;
    let mut h = std::hash::DefaultHasher::new();
    let mut buf = vec![0u8; 1 << 16];
    let mut left = limit.unwrap_or(u64::MAX);
    while left > 0 {
        let want = buf.len().min(left.min(usize::MAX as u64) as usize);
        let n = f.read(&mut buf[..want])?;
        if n == 0 {
            break;
        }
        h.write(&buf[..n]);
        left -= n as u64;
    }
    Ok(h.finish())
}

/// Splits each group into smaller groups whose files give the same key; drops singletons.
fn regroup(groups: Vec<Vec<FileInfo>>, stop: &dyn Fn() -> bool, key: impl Fn(&FileInfo) -> Option<u64>) -> Result<Vec<Vec<FileInfo>>, String> {
    let mut out = Vec::new();
    for g in groups {
        if stop() {
            return Err("__cancelled__".into());
        }
        let mut by: HashMap<u64, Vec<FileInfo>> = HashMap::new();
        for f in g {
            if let Some(k) = key(&f) {
                by.entry(k).or_default().push(f);
            }
        }
        out.extend(by.into_values().filter(|v| v.len() > 1));
    }
    Ok(out)
}

/// Groups of identical files under `root` (same size, then same content), biggest waste first.
#[tauri::command]
pub async fn find_duplicates(window: tauri::WebviewWindow, state: State<'_, crate::windows::PerWindow<ScanState>>, root: String, id: u64) -> Result<Vec<Vec<FileInfo>>, String> {
    let st = state.get(window.label());
    st.current.store(id, Ordering::Relaxed);
    tauri::async_runtime::spawn_blocking(move || {
        let stop = || st.current.load(Ordering::Relaxed) != id;
        let mut by_size: HashMap<u64, Vec<FileInfo>> = HashMap::new();
        walk_files(Path::new(&root), &stop, |p, m| {
            if m.len() > 0 {
                by_size.entry(m.len()).or_default().push(FileInfo { size: m.len(), path: p.to_string_lossy().to_string(), modified: mtime_ms(m) });
            }
        })?;
        let groups: Vec<Vec<FileInfo>> = by_size.into_values().filter(|v| v.len() > 1).collect();
        // Cheap check on the first 64 KB, then the whole file.
        let groups = regroup(groups, &stop, |f| hash_file(Path::new(&f.path), Some(1 << 16)).ok())?;
        let mut groups = regroup(groups, &stop, |f| hash_file(Path::new(&f.path), None).ok())?;
        for g in &mut groups {
            g.sort_by(|a, b| a.path.cmp(&b.path));
        }
        groups.sort_by_key(|g| std::cmp::Reverse(g[0].size * (g.len() as u64 - 1)));
        groups.truncate(1000);
        Ok(groups)
    })
    .await
    .map_err(err)?
}

#[derive(Serialize)]
pub struct BigResult {
    /// The biggest files anywhere inside.
    files: Vec<FileInfo>,
    /// Each item directly inside the folder, with its total size.
    children: Vec<FileInfo>,
}

/// What's using the space under `root`: the 200 biggest files, and the size of each item in it.
#[tauri::command]
pub async fn biggest_files(window: tauri::WebviewWindow, state: State<'_, crate::windows::PerWindow<ScanState>>, root: String, id: u64) -> Result<BigResult, String> {
    let st = state.get(window.label());
    st.current.store(id, Ordering::Relaxed);
    tauri::async_runtime::spawn_blocking(move || {
        let stop = || st.current.load(Ordering::Relaxed) != id;
        let root = PathBuf::from(&root);
        let mut heap: BinaryHeap<std::cmp::Reverse<FileInfo>> = BinaryHeap::new();
        let mut children = Vec::new();
        for e in fs::read_dir(&root).map_err(err)?.flatten() {
            let p = e.path();
            if e.file_name().to_string_lossy().starts_with('.') {
                continue;
            }
            let Ok(m) = fs::symlink_metadata(&p) else { continue };
            let mut total = 0u64;
            let mut add = |fp: &Path, fm: &fs::Metadata| {
                total += fm.len();
                heap.push(std::cmp::Reverse(FileInfo { size: fm.len(), path: fp.to_string_lossy().to_string(), modified: mtime_ms(fm) }));
                if heap.len() > 200 {
                    heap.pop();
                }
            };
            if m.is_dir() {
                if is_app_bundle(&p) {
                    total = dir_size(&p, &stop).ok_or("__cancelled__")?;
                } else {
                    walk_files(&p, &stop, &mut add)?;
                }
            } else if m.is_file() {
                add(&p, &m);
            }
            children.push(FileInfo { size: total, path: p.to_string_lossy().to_string(), modified: mtime_ms(&m) });
        }
        let mut files: Vec<FileInfo> = heap.into_iter().map(|r| r.0).collect();
        files.sort_by(|a, b| b.size.cmp(&a.size));
        children.sort_by(|a, b| b.size.cmp(&a.size));
        Ok(BigResult { files, children })
    })
    .await
    .map_err(err)?
}

/// Stops a running duplicate or big-file scan.
#[tauri::command]
pub fn cancel_scan(window: tauri::WebviewWindow, state: State<'_, crate::windows::PerWindow<ScanState>>) {
    state.get(window.label()).current.store(0, Ordering::Relaxed);
}

// ---------- .DS_Store files ----------

#[derive(Serialize)]
pub struct DsStore {
    network: bool,
    usb: bool,
}

fn read_flag(key: &str) -> bool {
    Command::new("/usr/bin/defaults")
        .args(["read", "com.apple.desktopservices", key])
        .output()
        .map(|o| String::from_utf8_lossy(&o.stdout).trim() == "1")
        .unwrap_or(false)
}

/// Whether macOS is set to stop making .DS_Store files on network and USB drives.
#[tauri::command]
pub fn ds_store_settings() -> DsStore {
    DsStore { network: read_flag("DSDontWriteNetworkStores"), usb: read_flag("DSDontWriteUSBStores") }
}

/// Turns the system's "don't make .DS_Store files" settings on or off. Finder picks them up
/// after the user logs out and in again.
#[tauri::command]
pub fn set_ds_store(network: bool, usb: bool) -> Result<(), String> {
    for (key, on) in [("DSDontWriteNetworkStores", network), ("DSDontWriteUSBStores", usb)] {
        let ok = Command::new("/usr/bin/defaults")
            .args(["write", "com.apple.desktopservices", key, "-bool", if on { "true" } else { "false" }])
            .status()
            .map(|s| s.success())
            .unwrap_or(false);
        if !ok {
            return Err("Couldn't change the setting.".into());
        }
    }
    Ok(())
}

/// Permanently deletes Mac-only clutter (.DS_Store and "._" files) under `root`, e.g. on a
/// USB drive shared with Windows. Returns how many files were removed.
#[tauri::command]
pub async fn clean_mac_clutter(root: String) -> Result<u64, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut removed = 0u64;
        let mut stack = vec![PathBuf::from(&root)];
        while let Some(dir) = stack.pop() {
            let Ok(rd) = fs::read_dir(&dir) else { continue };
            for e in rd.flatten() {
                let name = e.file_name().to_string_lossy().to_string();
                let Ok(m) = fs::symlink_metadata(e.path()) else { continue };
                if m.is_dir() {
                    // System folders that macOS manages itself.
                    if !matches!(name.as_str(), ".Spotlight-V100" | ".fseventsd" | ".Trashes" | ".DocumentRevisions-V100" | ".TemporaryItems") {
                        stack.push(e.path());
                    }
                } else if m.is_file() && (name == ".DS_Store" || name.starts_with("._")) && fs::remove_file(e.path()).is_ok() {
                    removed += 1;
                }
            }
        }
        removed
    })
    .await
    .map_err(err)
}

// ---------- Text preview ----------

#[derive(Serialize)]
pub struct TextPreview {
    text: String,
    truncated: bool,
    binary: bool,
}

/// The start of a text file, for the Details pane. Binary files are flagged instead.
#[tauri::command]
pub async fn read_text(path: String, max: usize) -> Result<TextPreview, String> {
    let mut f = fs::File::open(&path).map_err(err)?;
    let len = f.metadata().map(|m| m.len()).unwrap_or(0);
    let mut buf = vec![0u8; max.min(len as usize)];
    f.read_exact(&mut buf).map_err(err)?;
    if buf.iter().take(8000).any(|&b| b == 0) {
        return Ok(TextPreview { text: String::new(), truncated: false, binary: true });
    }
    Ok(TextPreview { text: String::from_utf8_lossy(&buf).to_string(), truncated: (len as usize) > max, binary: false })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names() {
        assert_eq!(archive_stem("photos.tar.gz"), "photos");
        assert_eq!(archive_stem("Data.ZIP"), "Data");
        assert_eq!(archive_stem("x.7z"), "x");
        assert_eq!(split_name("a.b.txt", false), ("a.b".into(), ".txt".into()));
        assert_eq!(split_name(".hidden", false), (".hidden".into(), String::new()));
    }

    #[test]
    fn rename_swap_and_new_files() {
        let d = std::env::temp_dir().join(format!("pane-extras-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        fs::write(d.join("a.txt"), b"A").unwrap();
        fs::write(d.join("b.txt"), b"B").unwrap();
        let s = |n: &str| d.join(n).to_string_lossy().to_string();
        let done = batch_rename(vec![(s("a.txt"), "b.txt".into()), (s("b.txt"), "a.txt".into())]).unwrap();
        assert_eq!(done.len(), 2);
        assert_eq!(fs::read(d.join("a.txt")).unwrap(), b"B");
        assert_eq!(fs::read(d.join("b.txt")).unwrap(), b"A");
        assert!(batch_rename(vec![(s("a.txt"), "same".into()), (s("b.txt"), "same".into())]).is_err());

        let w = create_new_file(d.to_string_lossy().to_string(), "docx".into()).unwrap();
        assert!(w.ends_with("New Microsoft Word Document.docx"));
        let w2 = create_new_file(d.to_string_lossy().to_string(), "docx".into()).unwrap();
        assert!(w2.ends_with("New Microsoft Word Document (2).docx"));
        assert_eq!(fs::read(&w).unwrap(), BLANK_DOCX);

        fs::write(d.join("dup1.bin"), b"same content").unwrap();
        fs::write(d.join("dup2.bin"), b"same content").unwrap();
        let mut by_size: HashMap<u64, Vec<FileInfo>> = HashMap::new();
        walk_files(&d, &|| false, |p, m| by_size.entry(m.len()).or_default().push(FileInfo { size: m.len(), path: p.to_string_lossy().to_string(), modified: None })).unwrap();
        let groups: Vec<_> = by_size.into_values().filter(|v| v.len() > 1).collect();
        let groups = regroup(groups, &|| false, |f| hash_file(Path::new(&f.path), None).ok()).unwrap();
        // the two blank Word files above are duplicates too
        assert_eq!(groups.len(), 2);
        assert!(groups.iter().any(|g| g.len() == 2 && g.iter().all(|f| f.path.contains("dup"))));
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn extracts_single_files_and_split_archives() {
        let dir = std::env::temp_dir().join(format!("pane-x-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(dir.join("src")).unwrap();
        fs::write(dir.join("notes.txt"), "hello notes").unwrap();
        if Command::new("gzip").arg("-k").arg(dir.join("notes.txt")).status().map(|s| s.success()).unwrap_or(false) {
            fs::remove_file(dir.join("notes.txt")).unwrap();
            let out = extract_archive_now(dir.join("notes.txt.gz").to_string_lossy().to_string(), None).unwrap();
            assert!(out.ends_with("notes.txt"), "{out}");
            assert_eq!(fs::read_to_string(&out).unwrap(), "hello notes");
        }
        fs::write(dir.join("src/a.txt"), "a").unwrap();
        fs::write(dir.join("src/b.txt"), "b").unwrap();
        let ok = Command::new(tool("/usr/bin/bsdtar", "bsdtar")).arg("-czf").arg(dir.join("pair.tar.gz")).arg("-C").arg(dir.join("src")).args(["a.txt", "b.txt"]).status();
        if ok.map(|s| s.success()).unwrap_or(false) {
            let bytes = fs::read(dir.join("pair.tar.gz")).unwrap();
            fs::write(dir.join("pair.tar.gz.001"), &bytes[..10]).unwrap();
            fs::write(dir.join("pair.tar.gz.002"), &bytes[10..]).unwrap();
            let out = extract_archive_now(dir.join("pair.tar.gz.001").to_string_lossy().to_string(), None).unwrap();
            assert!(out.ends_with("/pair"), "two items go into a folder named after the archive: {out}");
            assert_eq!(fs::read_to_string(Path::new(&out).join("b.txt")).unwrap(), "b");
        }
        let _ = fs::remove_dir_all(&dir);
    }
}
