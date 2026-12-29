//! Quick Look, Send to, image and PDF tools, Spotlight search, media details, folder
//! comparison, connecting to servers and the disk usage map.

use serde::Serialize;
use std::collections::{BTreeMap, HashMap};
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::Ordering;
use std::sync::Mutex;
use tauri::State;

use super::extras::{dir_size, ScanState};
use super::{err, numbered_name, to_entry, Entry};

fn split_name(name: &str) -> (String, String) {
    match name.rfind('.') {
        Some(i) if i > 0 => (name[..i].to_string(), name[i..].to_string()),
        _ => (name.to_string(), String::new()),
    }
}

fn ok_or_stderr(out: std::process::Output, what: &str) -> Result<String, String> {
    if out.status.success() {
        Ok(String::from_utf8_lossy(&out.stdout).trim().to_string())
    } else {
        Err(format!("Couldn't {what}. {}", String::from_utf8_lossy(&out.stderr).trim()))
    }
}

// ---------- Quick Look (Space) ----------

static QUICK_LOOK: Mutex<Option<Child>> = Mutex::new(None);

/// Opens macOS's Quick Look preview of the items, or closes it if it's already open.
/// Returns whether a preview is now showing.
#[tauri::command]
pub fn quick_look(paths: Vec<String>) -> Result<bool, String> {
    let mut slot = QUICK_LOOK.lock().map_err(err)?;
    if let Some(mut c) = slot.take() {
        if matches!(c.try_wait(), Ok(None)) {
            let _ = c.kill();
            let _ = c.wait();
            return Ok(false);
        }
    }
    if paths.is_empty() {
        return Ok(false);
    }
    let child = Command::new("/usr/bin/qlmanage")
        .arg("-p")
        .args(&paths)
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(err)?;
    #[cfg(target_os = "macos")]
    bring_forward(child.id() as i32);
    *slot = Some(child);
    Ok(true)
}

/// Quick Look opens as its own little app; bring its window in front of Pane once it's up.
#[cfg(target_os = "macos")]
fn bring_forward(pid: i32) {
    use objc2_app_kit::{NSApplicationActivationOptions, NSRunningApplication};
    std::thread::spawn(move || {
        for _ in 0..40 {
            std::thread::sleep(std::time::Duration::from_millis(75));
            if let Some(app) = NSRunningApplication::runningApplicationWithProcessIdentifier(pid) {
                if app.isFinishedLaunching() && app.activateWithOptions(NSApplicationActivationOptions::ActivateAllWindows) {
                    return;
                }
            }
        }
    });
}

// ---------- Send to ----------

/// Makes a Finder alias of each item on the Desktop, like Windows' "Send to > Desktop
/// (create shortcut)". Falls back to a symbolic link if Finder can't be asked.
#[tauri::command]
pub fn alias_on_desktop(paths: Vec<String>) -> Result<(), String> {
    let desktop = dirs::desktop_dir().ok_or("No Desktop folder")?;
    for p in paths {
        let ok = Command::new("/usr/bin/osascript")
            .args([
                "-e",
                "on run argv\ntell application \"Finder\" to make new alias file at (path to desktop folder) to (POSIX file (item 1 of argv) as alias)\nend run",
                &p,
            ])
            .output()
            .map(|o| o.status.success())
            .unwrap_or(false);
        if !ok {
            let name = Path::new(&p).file_name().unwrap_or_default().to_string_lossy().to_string();
            let (stem, ext) = split_name(&name);
            let link = numbered_name(&desktop, &format!("{stem} alias"), &ext);
            #[cfg(unix)]
            std::os::unix::fs::symlink(&p, &link).map_err(err)?;
        }
    }
    Ok(())
}

// ---------- Image tools (sips, built into macOS) ----------

/// Rotates, resizes or converts images, or removes their location. Rotating and removing the
/// location change the image itself (like Photos does); resizing and converting make copies.
/// Returns the new files.
#[tauri::command]
pub async fn image_tool(paths: Vec<String>, op: String, size: Option<u32>, format: Option<String>) -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut made = Vec::new();
        for p in &paths {
            let src = Path::new(p);
            let dir = src.parent().ok_or("No folder")?;
            let (stem, ext) = split_name(&src.file_name().unwrap_or_default().to_string_lossy());
            let sips = |args: Vec<String>| -> Result<(), String> {
                let out = Command::new("/usr/bin/sips").args(args).output().map_err(err)?;
                ok_or_stderr(out, "change the image").map(|_| ())
            };
            match op.as_str() {
                "rotate-left" | "rotate-right" => {
                    let deg = if op == "rotate-left" { "-90" } else { "90" };
                    sips(vec!["-r".into(), deg.into(), p.clone()])?;
                }
                "flip" => sips(vec!["-f".into(), "horizontal".into(), p.clone()])?,
                "resize" => {
                    let px = size.ok_or("No size")?;
                    let out = numbered_name(dir, &format!("{stem} ({px}px)"), &ext);
                    sips(vec!["-Z".into(), px.to_string(), p.clone(), "--out".into(), out.to_string_lossy().into()])?;
                    made.push(out.to_string_lossy().to_string());
                }
                "convert" => {
                    let f = format.clone().ok_or("No format")?;
                    let (sips_fmt, new_ext) = match f.as_str() {
                        "jpeg" | "jpg" => ("jpeg", ".jpg"),
                        "png" => ("png", ".png"),
                        "heic" => ("heic", ".heic"),
                        "tiff" => ("tiff", ".tiff"),
                        _ => return Err(format!("Unknown format {f}")),
                    };
                    let out = numbered_name(dir, &stem, new_ext);
                    sips(vec!["-s".into(), "format".into(), sips_fmt.into(), p.clone(), "--out".into(), out.to_string_lossy().into()])?;
                    made.push(out.to_string_lossy().to_string());
                }
                "strip-location" => {
                    let lower = ext.to_lowercase();
                    let target = if lower == ".jpg" || lower == ".jpeg" {
                        src.to_path_buf()
                    } else {
                        // Other formats: make a JPEG copy, then clean that.
                        let out = numbered_name(dir, &format!("{stem} (no location)"), ".jpg");
                        sips(vec!["-s".into(), "format".into(), "jpeg".into(), p.clone(), "--out".into(), out.to_string_lossy().into()])?;
                        made.push(out.to_string_lossy().to_string());
                        out
                    };
                    let mut bytes = fs::read(&target).map_err(err)?;
                    if strip_jpeg_location(&mut bytes)? {
                        fs::write(&target, &bytes).map_err(err)?;
                    }
                }
                _ => return Err(format!("Unknown image action {op}")),
            }
        }
        Ok(made)
    })
    .await
    .map_err(err)?
}

/// Removes where-the-photo-was-taken data from a JPEG: empties the EXIF GPS section (keeping
/// orientation, date and camera) and drops XMP metadata, which can repeat the location.
/// Returns whether anything changed.
pub(crate) fn strip_jpeg_location(b: &mut Vec<u8>) -> Result<bool, String> {
    if b.len() < 4 || b[0] != 0xFF || b[1] != 0xD8 {
        return Err("Not a JPEG file".into());
    }
    let mut changed = false;
    let mut i = 2;
    while i + 4 <= b.len() {
        if b[i] != 0xFF {
            break;
        }
        let marker = b[i + 1];
        if marker == 0xDA || marker == 0xD9 {
            break; // image data starts: no more metadata
        }
        if (0xD0..=0xD7).contains(&marker) || marker == 0x01 {
            i += 2;
            continue;
        }
        let len = u16::from_be_bytes([b[i + 2], b[i + 3]]) as usize;
        let (start, end) = (i + 4, i + 2 + len);
        if end > b.len() || len < 2 {
            break;
        }
        if marker == 0xE1 && b[start..end].starts_with(b"http://ns.adobe.com/xap/1.0/\0") {
            b.drain(i..end);
            changed = true;
            continue;
        }
        if marker == 0xE1 && b[start..end].starts_with(b"Exif\0\0") {
            changed |= empty_gps(&mut b[start + 6..end]);
        }
        i = end;
    }
    Ok(changed)
}

/// Empties the GPS section of a TIFF/EXIF block in place.
fn empty_gps(t: &mut [u8]) -> bool {
    if t.len() < 8 {
        return false;
    }
    let le = &t[0..2] == b"II";
    let u16_at = |t: &[u8], o: usize| -> Option<usize> {
        let s = t.get(o..o + 2)?;
        Some(if le { u16::from_le_bytes([s[0], s[1]]) } else { u16::from_be_bytes([s[0], s[1]]) } as usize)
    };
    let u32_at = |t: &[u8], o: usize| -> Option<usize> {
        let s = t.get(o..o + 4)?;
        Some(if le { u32::from_le_bytes([s[0], s[1], s[2], s[3]]) } else { u32::from_be_bytes([s[0], s[1], s[2], s[3]]) } as usize)
    };
    let Some(ifd0) = u32_at(t, 4) else { return false };
    let Some(n) = u16_at(t, ifd0) else { return false };
    let mut gps = None;
    for k in 0..n {
        let e = ifd0 + 2 + k * 12;
        if u16_at(t, e) == Some(0x8825) {
            gps = u32_at(t, e + 8);
        }
    }
    let Some(g) = gps else { return false };
    let Some(count) = u16_at(t, g) else { return false };
    let width = |ty: usize| -> usize { match ty {
        1 | 2 | 6 | 7 => 1,
        3 | 8 => 2,
        4 | 9 | 11 => 4,
        5 | 10 | 12 => 8,
        _ => 1,
    } };
    for k in 0..count {
        let e = g + 2 + k * 12;
        let (Some(ty), Some(cnt)) = (u16_at(t, e + 2), u32_at(t, e + 4)) else { break };
        let size = width(ty).saturating_mul(cnt);
        if size > 4 {
            if let Some(off) = u32_at(t, e + 8) {
                if off + size <= t.len() {
                    t[off..off + size].fill(0);
                }
            }
        }
        if e + 12 <= t.len() {
            t[e..e + 12].fill(0);
        }
    }
    // An empty GPS section: no entries left.
    if g + 2 <= t.len() {
        t[g..g + 2].fill(0);
    }
    true
}

// ---------- PDF tools (PDFKit, through JavaScript for Automation) ----------

const JXA_PDF_COMBINE: &str = r#"
ObjC.import('PDFKit'); ObjC.import('AppKit');
function run(argv) {
  var out = argv[0];
  var doc = $.PDFDocument.alloc.init;
  var keep = [];
  for (var i = 1; i < argv.length; i++) {
    var url = $.NSURL.fileURLWithPath(argv[i]);
    var d = $.PDFDocument.alloc.initWithURL(url);
    if (d && !d.isNil() && d.pageCount > 0) {
      keep.push(d);
      for (var k = 0; k < d.pageCount; k++) doc.insertPageAtIndex(d.pageAtIndex(k).copy, doc.pageCount);
    } else {
      var img = $.NSImage.alloc.initWithContentsOfURL(url);
      if (!img || img.isNil()) throw new Error('Not a PDF or an image: ' + argv[i]);
      var page = $.PDFPage.alloc.initWithImage(img);
      doc.insertPageAtIndex(page, doc.pageCount);
    }
  }
  if (!doc.writeToFile(out)) throw new Error('Could not save ' + out);
  return String(doc.pageCount);
}
"#;

const JXA_PDF_SPLIT: &str = r#"
ObjC.import('PDFKit');
function run(argv) {
  var src = $.PDFDocument.alloc.initWithURL($.NSURL.fileURLWithPath(argv[0]));
  if (!src || src.isNil()) throw new Error('Not a PDF: ' + argv[0]);
  var prefix = argv[1];
  var made = [];
  for (var k = 0; k < src.pageCount; k++) {
    var d = $.PDFDocument.alloc.init;
    d.insertPageAtIndex(src.pageAtIndex(k).copy, 0);
    var name = prefix + ' - page ' + (k + 1) + '.pdf';
    if (!d.writeToFile(name)) throw new Error('Could not save ' + name);
    made.push(name);
  }
  return JSON.stringify(made);
}
"#;

fn jxa(script: &str, args: &[String]) -> Result<String, String> {
    let out = Command::new("/usr/bin/osascript").args(["-l", "JavaScript", "-e", script]).args(args).output().map_err(err)?;
    ok_or_stderr(out, "make the PDF")
}

/// Combines PDFs and images, in the order given, into one PDF next to the first item.
#[tauri::command]
pub async fn pdf_combine(paths: Vec<String>) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let first = PathBuf::from(paths.first().ok_or("Nothing selected")?);
        let dir = first.parent().ok_or("No folder")?;
        let stem = if paths.len() == 1 { split_name(&first.file_name().unwrap_or_default().to_string_lossy()).0 } else { "Combined".into() };
        let out = numbered_name(dir, &stem, ".pdf");
        let mut args = vec![out.to_string_lossy().to_string()];
        args.extend(paths);
        jxa(JXA_PDF_COMBINE, &args)?;
        Ok(out.to_string_lossy().to_string())
    })
    .await
    .map_err(err)?
}

/// Saves each page of a PDF as its own file ("Report - page 1.pdf", ...). Returns the new files.
#[tauri::command]
pub async fn pdf_split(path: String) -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let src = PathBuf::from(&path);
        let dir = src.parent().ok_or("No folder")?;
        let stem = split_name(&src.file_name().unwrap_or_default().to_string_lossy()).0;
        let prefix = dir.join(&stem).to_string_lossy().to_string();
        let json = jxa(JXA_PDF_SPLIT, &[path.clone(), prefix])?;
        serde_json::from_str(&json).map_err(err)
    })
    .await
    .map_err(err)?
}

// ---------- Spotlight search (inside files) ----------

/// Files under `root` whose name or contents match, using Spotlight (like Finder's search).
#[tauri::command]
pub async fn spotlight_search(root: String, query: String) -> Result<Vec<Entry>, String> {
    let out = Command::new("/usr/bin/mdfind").args(["-onlyin", &root, &query]).output().map_err(err)?;
    let text = ok_or_stderr(out, "search with Spotlight")?;
    Ok(text.lines().take(5000).filter_map(|l| to_entry(Path::new(l))).collect())
}

// ---------- Media details (Details view columns) ----------

#[derive(Serialize, Default)]
pub struct MediaInfo {
    width: Option<u32>,
    height: Option<u32>,
    /// Seconds, for videos and music.
    duration: Option<f64>,
}

/// Picture size and running time of media files, from Spotlight's index.
#[tauri::command]
pub async fn media_info(paths: Vec<String>) -> HashMap<String, MediaInfo> {
    let mut map = HashMap::new();
    for chunk in paths.chunks(200) {
        let Ok(out) = Command::new("/usr/bin/mdls")
            .args(["-raw", "-nullMarker", "", "-name", "kMDItemPixelWidth", "-name", "kMDItemPixelHeight", "-name", "kMDItemDurationSeconds"])
            .args(chunk)
            .output()
        else {
            break;
        };
        let text = String::from_utf8_lossy(&out.stdout);
        let vals: Vec<&str> = text.split('\0').collect();
        for (k, p) in chunk.iter().enumerate() {
            let get = |i: usize| vals.get(k * 3 + i).map(|v| v.trim()).filter(|v| !v.is_empty());
            let info = MediaInfo {
                width: get(0).and_then(|v| v.parse::<f64>().ok()).map(|v| v as u32),
                height: get(1).and_then(|v| v.parse::<f64>().ok()).map(|v| v as u32),
                duration: get(2).and_then(|v| v.parse().ok()),
            };
            if info.width.is_some() || info.duration.is_some() {
                map.insert(p.clone(), info);
            }
        }
    }
    map
}

// ---------- Compare folders (split view) ----------

#[derive(Serialize, Debug, PartialEq)]
pub struct Diff {
    /// Path inside both folders, e.g. "Photos/IMG_1.jpg".
    rel: String,
    is_dir: bool,
    /// "left" (only on the left), "right", "newer-left", "newer-right", "differs" or "same".
    status: String,
    left_size: Option<u64>,
    right_size: Option<u64>,
    left_modified: Option<u64>,
    right_modified: Option<u64>,
}

struct Item {
    is_dir: bool,
    size: u64,
    modified: u64,
}

fn list_items(dir: &Path) -> BTreeMap<String, Item> {
    let mut m = BTreeMap::new();
    let Ok(rd) = fs::read_dir(dir) else { return m };
    for e in rd.flatten() {
        let name = e.file_name().to_string_lossy().to_string();
        if name == ".DS_Store" || name.starts_with("._") {
            continue;
        }
        let Ok(md) = fs::metadata(e.path()) else { continue };
        let modified = md.modified().ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_millis() as u64).unwrap_or(0);
        m.insert(name, Item { is_dir: md.is_dir(), size: if md.is_dir() { 0 } else { md.len() }, modified });
    }
    m
}

/// With `content`, files of the same size are compared byte by byte: identical files count as
/// the same whatever their dates, and changed files are caught even when the date didn't change.
pub(crate) fn compare(left: &Path, right: &Path, rel: &str, deep: bool, content: bool, out: &mut Vec<Diff>) {
    let (a, b) = (list_items(left), list_items(right));
    let mut names: Vec<&String> = a.keys().chain(b.keys()).collect();
    names.sort();
    names.dedup();
    for name in names {
        if out.len() >= 50_000 {
            return;
        }
        let r = if rel.is_empty() { name.clone() } else { format!("{rel}/{name}") };
        let diff = |status: &str, x: Option<&Item>, y: Option<&Item>| Diff {
            rel: r.clone(),
            is_dir: x.or(y).map(|i| i.is_dir).unwrap_or(false),
            status: status.into(),
            left_size: x.map(|i| i.size),
            right_size: y.map(|i| i.size),
            left_modified: x.map(|i| i.modified),
            right_modified: y.map(|i| i.modified),
        };
        match (a.get(name), b.get(name)) {
            (Some(x), None) => out.push(diff("left", Some(x), None)),
            (None, Some(y)) => out.push(diff("right", None, Some(y))),
            (Some(x), Some(y)) if x.is_dir && y.is_dir => {
                if deep {
                    compare(&left.join(name), &right.join(name), &r, deep, content, out);
                }
            }
            (Some(x), Some(y)) => {
                // Copies keep modified times to the second on most drives; allow 2 s for FAT.
                let close = x.modified.abs_diff(y.modified) <= 2000;
                let identical = content && !x.is_dir && !y.is_dir && x.size == y.size
                    && crate::same_file(&left.join(name), &right.join(name)).unwrap_or(false);
                let status = if x.is_dir != y.is_dir {
                    "differs"
                } else if identical {
                    "same"
                } else if x.size == y.size && close && !content {
                    "same"
                } else if close {
                    "differs"
                } else if x.modified > y.modified {
                    "newer-left"
                } else {
                    "newer-right"
                };
                out.push(diff(status, Some(x), Some(y)));
            }
            (None, None) => {}
        }
    }
}

/// What's different between two folders (and, with `deep`, their subfolders).
#[tauri::command]
pub async fn compare_folders(left: String, right: String, deep: bool, content: Option<bool>) -> Result<Vec<Diff>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut out = Vec::new();
        compare(Path::new(&left), Path::new(&right), "", deep, content.unwrap_or(false), &mut out);
        out
    })
    .await
    .map_err(err)
}

/// Makes a folder (and any missing parents), used before copying into subfolders.
#[tauri::command]
pub fn ensure_dir(path: String) -> Result<(), String> {
    fs::create_dir_all(path).map_err(err)
}

// ---------- Connect to server ----------

fn find_tool(name: &str) -> Option<PathBuf> {
    ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/opt/local/bin"].iter().map(|d| Path::new(d).join(name)).find(|p| p.exists())
}

/// Connects to a server. SMB, AFP, NFS, FTP and WebDAV (http/https) are mounted by macOS,
/// which asks for the name and password itself. SFTP needs sshfs (macFUSE); without it this
/// errors with "__no_sshfs__". Returns the folder to open, when known.
#[tauri::command]
pub async fn connect_server(url: String, password: Option<String>) -> Result<Option<String>, String> {
    let lower = url.to_lowercase();
    if lower.starts_with("sftp://") || lower.starts_with("ssh://") {
        let sshfs = find_tool("sshfs").ok_or("__no_sshfs__")?;
        // sftp://user@host:port/path
        let rest = url.split_once("://").map(|x| x.1).unwrap_or(&url);
        let (authority, path) = match rest.find('/') {
            Some(i) => (&rest[..i], &rest[i..]),
            None => (rest, ""),
        };
        let (userhost, port) = match authority.rsplit_once(':') {
            Some((h, p)) if p.chars().all(|c| c.is_ascii_digit()) => (h, Some(p)),
            _ => (authority, None),
        };
        let host = userhost.rsplit('@').next().unwrap_or(userhost);
        let mount = dirs::home_dir().ok_or("No home folder")?.join("Pane Servers").join(host);
        fs::create_dir_all(&mount).map_err(err)?;
        let mut cmd = Command::new(sshfs);
        cmd.arg(format!("{userhost}:{}", if path.is_empty() { "" } else { path }))
            .arg(&mount)
            .args(["-o", &format!("volname={host},reconnect,defer_permissions,ConnectTimeout=15")]);
        if let Some(p) = port {
            cmd.args(["-p", p]);
        }
        let pw = password.filter(|p| !p.is_empty());
        if pw.is_some() {
            cmd.args(["-o", "password_stdin"]);
        } else {
            cmd.args(["-o", "BatchMode=yes"]);
        }
        let mut child = cmd.stdin(Stdio::piped()).stdout(Stdio::null()).stderr(Stdio::piped()).spawn().map_err(err)?;
        if let (Some(pw), Some(mut stdin)) = (pw, child.stdin.take()) {
            let _ = writeln!(stdin, "{pw}");
        }
        let out = child.wait_with_output().map_err(err)?;
        if !out.status.success() {
            let msg = String::from_utf8_lossy(&out.stderr).to_string();
            let _ = fs::remove_dir(&mount);
            if msg.contains("Permission denied") || msg.contains("password") {
                return Err("__auth__".into());
            }
            return Err(format!("Couldn't connect to {host}. {}", msg.trim()));
        }
        return Ok(Some(mount.to_string_lossy().to_string()));
    }
    let allowed = ["smb://", "afp://", "nfs://", "ftp://", "http://", "https://", "cifs://", "webdav://", "davs://"];
    if !allowed.iter().any(|p| lower.starts_with(p)) {
        return Err("Start the address with smb://, afp://, nfs://, ftp://, https:// or sftp://".into());
    }
    let out = Command::new("/usr/bin/open").arg(&url).output().map_err(err)?;
    ok_or_stderr(out, "connect").map(|_| None)
}

// ---------- Disk usage map ----------

#[derive(Serialize, Clone)]
pub struct Node {
    name: String,
    path: String,
    size: u64,
    is_dir: bool,
    children: Vec<Node>,
}

const MAP_DEPTH: usize = 3;
const MAP_KIDS: usize = 14;

fn map_node(path: &Path, depth: usize, stop: &dyn Fn() -> bool) -> Option<Node> {
    if stop() {
        return None;
    }
    let name = path.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_else(|| path.to_string_lossy().to_string());
    let md = fs::symlink_metadata(path).ok()?;
    if !md.is_dir() {
        return Some(Node { name, path: path.to_string_lossy().to_string(), size: md.len(), is_dir: false, children: vec![] });
    }
    let is_bundle = path.extension().is_some_and(|e| e.eq_ignore_ascii_case("app"));
    if depth >= MAP_DEPTH || is_bundle {
        return Some(Node { name, path: path.to_string_lossy().to_string(), size: dir_size(path, stop)?, is_dir: true, children: vec![] });
    }
    let mut kids: Vec<Node> = Vec::new();
    if let Ok(rd) = fs::read_dir(path) {
        for e in rd.flatten() {
            if let Some(n) = map_node(&e.path(), depth + 1, stop) {
                kids.push(n);
            } else if stop() {
                return None;
            }
        }
    }
    let size = kids.iter().map(|k| k.size).sum();
    kids.sort_by(|a, b| b.size.cmp(&a.size));
    if kids.len() > MAP_KIDS {
        let rest: u64 = kids[MAP_KIDS..].iter().map(|k| k.size).sum();
        let n = kids.len() - MAP_KIDS;
        kids.truncate(MAP_KIDS);
        kids.push(Node { name: format!("{n} smaller items"), path: String::new(), size: rest, is_dir: false, children: vec![] });
    }
    kids.retain(|k| k.size > 0);
    Some(Node { name, path: path.to_string_lossy().to_string(), size, is_dir: true, children: kids })
}

/// Sizes of everything under `root`, three levels deep, for the ring chart.
#[tauri::command]
pub async fn disk_map(window: tauri::WebviewWindow, state: State<'_, crate::windows::PerWindow<ScanState>>, root: String, id: u64) -> Result<Node, String> {
    let st = state.get(window.label());
    st.current().store(id, Ordering::Relaxed);
    tauri::async_runtime::spawn_blocking(move || {
        let stop = || st.current().load(Ordering::Relaxed) != id;
        map_node(Path::new(&root), 0, &stop).ok_or_else(|| "__cancelled__".to_string())
    })
    .await
    .map_err(err)?
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A JPEG with one EXIF block whose GPS section holds a latitude.
    fn jpeg_with_gps() -> Vec<u8> {
        let mut t: Vec<u8> = Vec::new();
        t.extend(b"MM\0\x2a");
        t.extend(8u32.to_be_bytes()); // IFD0 at 8
        // IFD0: 2 entries: Orientation, GPS pointer
        t.extend(2u16.to_be_bytes());
        t.extend(0x0112u16.to_be_bytes());
        t.extend(3u16.to_be_bytes());
        t.extend(1u32.to_be_bytes());
        t.extend([0, 6, 0, 0]); // orientation 6
        t.extend(0x8825u16.to_be_bytes());
        t.extend(4u16.to_be_bytes());
        t.extend(1u32.to_be_bytes());
        t.extend(38u32.to_be_bytes()); // GPS IFD at 38
        t.extend(0u32.to_be_bytes()); // next IFD
        assert_eq!(t.len(), 38);
        // GPS IFD: 1 entry, GPSLatitude: 3 rationals at offset 56
        t.extend(1u16.to_be_bytes());
        t.extend(0x0002u16.to_be_bytes());
        t.extend(5u16.to_be_bytes());
        t.extend(3u32.to_be_bytes());
        t.extend(56u32.to_be_bytes());
        t.extend(0u32.to_be_bytes());
        assert_eq!(t.len(), 56);
        for v in [51u32, 1, 30, 1, 2600, 100] {
            t.extend(v.to_be_bytes());
        }
        let mut app1 = b"Exif\0\0".to_vec();
        app1.extend(&t);
        let mut j = vec![0xFF, 0xD8, 0xFF, 0xE1];
        j.extend(((app1.len() + 2) as u16).to_be_bytes());
        j.extend(&app1);
        let xmp = b"http://ns.adobe.com/xap/1.0/\0<x:xmpmeta>exif:GPSLatitude</x:xmpmeta>";
        j.extend([0xFF, 0xE1]);
        j.extend(((xmp.len() + 2) as u16).to_be_bytes());
        j.extend(xmp);
        j.extend([0xFF, 0xDA, 0, 2, 0xFF, 0xD9]);
        j
    }

    #[test]
    fn strips_location_keeps_orientation() {
        let mut j = jpeg_with_gps();
        let before = j.len();
        assert!(strip_jpeg_location(&mut j).unwrap());
        let tiff = 4 + 2 + 6; // after SOI + APP1 marker + length + "Exif\0\0"
        // orientation is still 6
        assert_eq!(&j[tiff + 10..tiff + 12], &0x0112u16.to_be_bytes());
        assert_eq!(j[tiff + 19], 6);
        // the latitude values are gone, and the GPS section is empty
        assert!(j[tiff + 56..tiff + 80].iter().all(|&x| x == 0));
        assert_eq!(&j[tiff + 38..tiff + 40], &[0, 0]);
        // the XMP block was removed
        assert!(j.len() < before);
        assert!(!j.windows(11).any(|w| w == b"GPSLatitude"));
        assert!(strip_jpeg_location(&mut b"nope".to_vec()).is_err());
    }

    #[test]
    fn compares_folders() {
        let root = std::env::temp_dir().join(format!("pane-cmp-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let (l, r) = (root.join("l"), root.join("r"));
        fs::create_dir_all(l.join("sub")).unwrap();
        fs::create_dir_all(r.join("sub")).unwrap();
        fs::write(l.join("only-left.txt"), b"a").unwrap();
        fs::write(r.join("only-right.txt"), b"b").unwrap();
        fs::write(l.join("same.txt"), b"same").unwrap();
        fs::copy(l.join("same.txt"), r.join("same.txt")).unwrap();
        let old = std::time::SystemTime::now() - std::time::Duration::from_secs(3600);
        fs::write(l.join("sub/n.txt"), b"new").unwrap();
        fs::write(r.join("sub/n.txt"), b"old").unwrap();
        fs::File::options().write(true).open(r.join("sub/n.txt")).unwrap().set_modified(old).unwrap();
        fs::File::options().write(true).open(r.join("same.txt")).unwrap().set_modified(fs::metadata(l.join("same.txt")).unwrap().modified().unwrap()).unwrap();
        let mut out = Vec::new();
        compare(&l, &r, "", true, false, &mut out);
        let st = |out: &Vec<Diff>, rel: &str| out.iter().find(|d| d.rel == rel).map(|d| d.status.clone());
        assert_eq!(st(&out, "only-left.txt").as_deref(), Some("left"));
        assert_eq!(st(&out, "only-right.txt").as_deref(), Some("right"));
        assert_eq!(st(&out, "same.txt").as_deref(), Some("same"));
        assert_eq!(st(&out, "sub/n.txt").as_deref(), Some("newer-left"));
        // By content: same bytes with different dates are the same; same size and date but
        // different bytes are caught.
        fs::write(l.join("touched.txt"), b"abc").unwrap();
        fs::write(r.join("touched.txt"), b"abc").unwrap();
        fs::File::options().write(true).open(r.join("touched.txt")).unwrap().set_modified(old).unwrap();
        fs::write(l.join("sneaky.txt"), b"xyz").unwrap();
        fs::write(r.join("sneaky.txt"), b"xyQ").unwrap();
        fs::File::options().write(true).open(r.join("sneaky.txt")).unwrap().set_modified(fs::metadata(l.join("sneaky.txt")).unwrap().modified().unwrap()).unwrap();
        let mut by_date = Vec::new();
        compare(&l, &r, "", true, false, &mut by_date);
        assert_eq!(st(&by_date, "touched.txt").as_deref(), Some("newer-left"));
        assert_eq!(st(&by_date, "sneaky.txt").as_deref(), Some("same"));
        let mut by_content = Vec::new();
        compare(&l, &r, "", true, true, &mut by_content);
        assert_eq!(st(&by_content, "touched.txt").as_deref(), Some("same"));
        assert_eq!(st(&by_content, "sneaky.txt").as_deref(), Some("differs"));
        let map = map_node(&root, 0, &|| false).unwrap();
        assert!(map.size >= 11 && map.is_dir);
        let _ = fs::remove_dir_all(&root);
    }
}

// ---------- Cloud drives ----------

#[derive(serde::Serialize, Debug, PartialEq)]
pub struct CloudPlace {
    name: String,
    path: String,
    kind: &'static str,
}

/// "GoogleDrive-me@gmail.com" -> ("Google Drive (me@gmail.com)", "gdrive"); "OneDrive-Personal" ->
/// ("OneDrive", "onedrive"). Cloud apps on macOS keep their folders in ~/Library/CloudStorage.
fn cloud_name(folder: &str) -> (String, &'static str) {
    let (provider, account) = match folder.split_once('-') {
        Some((p, a)) => (p, a),
        None => (folder, ""),
    };
    let (label, kind) = match provider {
        "GoogleDrive" => ("Google Drive", "gdrive"),
        "Dropbox" => ("Dropbox", "dropbox"),
        "OneDrive" => ("OneDrive", "onedrive"),
        "Box" => ("Box", "box"),
        other => (other, "other"),
    };
    let label = label.to_string();
    // "Personal" / "Box" add nothing; an email or a company name tells two accounts apart.
    let name = if account.is_empty() || account == "Personal" || account == provider { label } else { format!("{label} ({account})") };
    (name, kind)
}

fn cloud_places_in(home: &Path) -> Vec<CloudPlace> {
    let mut out = Vec::new();
    let icloud = home.join("Library/Mobile Documents/com~apple~CloudDocs");
    if icloud.is_dir() {
        out.push(CloudPlace { name: "iCloud Drive".into(), path: icloud.to_string_lossy().into(), kind: "icloud" });
    }
    if let Ok(rd) = std::fs::read_dir(home.join("Library/CloudStorage")) {
        let mut found: Vec<CloudPlace> = rd
            .flatten()
            .filter(|e| e.path().is_dir() && !e.file_name().to_string_lossy().starts_with('.'))
            .map(|e| {
                let (name, kind) = cloud_name(&e.file_name().to_string_lossy());
                CloudPlace { name, path: e.path().to_string_lossy().into(), kind }
            })
            .collect();
        found.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
        out.extend(found);
    }
    // Older Dropbox installs keep ~/Dropbox.
    let old_dropbox = home.join("Dropbox");
    if old_dropbox.is_dir() && !out.iter().any(|c| c.kind == "dropbox") {
        out.push(CloudPlace { name: "Dropbox".into(), path: old_dropbox.to_string_lossy().into(), kind: "dropbox" });
    }
    out
}

#[tauri::command]
pub fn cloud_places() -> Vec<CloudPlace> {
    dirs::home_dir().map(|h| cloud_places_in(&h)).unwrap_or_default()
}

#[cfg(test)]
mod cloud_tests {
    use super::*;

    #[test]
    fn names_cloud_folders() {
        assert_eq!(cloud_name("GoogleDrive-me@gmail.com"), ("Google Drive (me@gmail.com)".into(), "gdrive"));
        assert_eq!(cloud_name("OneDrive-Personal"), ("OneDrive".into(), "onedrive"));
        assert_eq!(cloud_name("OneDrive-Contoso"), ("OneDrive (Contoso)".into(), "onedrive"));
        assert_eq!(cloud_name("Dropbox"), ("Dropbox".into(), "dropbox"));
        assert_eq!(cloud_name("Box-Box"), ("Box".into(), "box"));
        let home = std::env::temp_dir().join(format!("pane-cloud-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&home);
        std::fs::create_dir_all(home.join("Library/CloudStorage/GoogleDrive-a@b.com")).unwrap();
        std::fs::create_dir_all(home.join("Library/Mobile Documents/com~apple~CloudDocs")).unwrap();
        let places = cloud_places_in(&home);
        assert_eq!(places.len(), 2);
        assert_eq!(places[0].kind, "icloud");
        assert_eq!(places[1].kind, "gdrive");
        let _ = std::fs::remove_dir_all(&home);
    }
}
