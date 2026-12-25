//! Browsing inside archives (zip, 7z, rar, tar, iso...), like Windows treats zip files as folders.
//! Uses bsdtar, which comes with macOS and reads all of these formats.

use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};
use std::io::{Read, Seek, SeekFrom, Write};
use std::process::{Command, Stdio};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

#[derive(Serialize, Debug, Clone, PartialEq)]
pub struct ArcItem {
    /// Path inside the archive, without "./" or a trailing slash: "Folder/file.txt".
    inner: String,
    /// The name exactly as stored, for extracting.
    raw: String,
    is_dir: bool,
    size: u64,
    modified: u64,
}

fn bsdtar() -> &'static str {
    if Path::new("/usr/bin/bsdtar").exists() { "/usr/bin/bsdtar" } else { "bsdtar" }
}

/// bsdtar with the archive's password (if any). Its input is closed, so it can never sit
/// waiting for a password typed into a terminal.
fn tar_cmd(password: &Option<String>) -> Command {
    let mut c = Command::new(bsdtar());
    c.stdin(Stdio::null());
    if let Some(pw) = password.as_deref().filter(|p| !p.is_empty()) {
        c.arg("--passphrase").arg(pw);
    }
    c
}

const MONTHS: [&str; 12] = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/// Days since 1970-01-01 for a calendar date.
fn days_from_civil(y: i64, m: u32, d: u32) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = y - era * 400;
    let mp = (m as i64 + 9) % 12;
    let doy = (153 * mp + 2) / 5 + d as i64 - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146097 + doe - 719468
}

/// "Dec 24 17:02" (this year) or "Dec 24  2025" -> milliseconds since 1970.
fn parse_date(mon: &str, day: &str, time_or_year: &str, now_ms: u64) -> u64 {
    let Some(m) = MONTHS.iter().position(|x| *x == mon) else { return 0 };
    let Ok(d) = day.parse::<u32>() else { return 0 };
    let this_year = 1970 + (now_ms / 1000 / 86400 * 400 / 146097) as i64;
    let (year, secs) = if let Some((h, mi)) = time_or_year.split_once(':') {
        let s = h.parse::<i64>().unwrap_or(0) * 3600 + mi.parse::<i64>().unwrap_or(0) * 60;
        // "this year" dates more than a day ahead belong to last year
        let mut y = this_year;
        let t = days_from_civil(y, m as u32 + 1, d) * 86400 + s;
        if t * 1000 > now_ms as i64 + 86_400_000 { y -= 1; }
        (y, s)
    } else {
        (time_or_year.parse::<i64>().unwrap_or(1970), 0)
    };
    let t = days_from_civil(year, m as u32 + 1, d) * 86400 + secs;
    if t < 0 { 0 } else { t as u64 * 1000 }
}

/// One line of `bsdtar -tv --numeric-owner`:
/// "-rw-r--r--  0 0      0           6 Dec 24 17:02 My Folder/b c.txt"
fn parse_line(line: &str, now_ms: u64) -> Option<ArcItem> {
    // the first 8 fields are separated by spaces; the name is everything after them
    let mut rest = line;
    let mut fields = Vec::with_capacity(8);
    for _ in 0..8 {
        rest = rest.trim_start();
        let end = rest.find(' ')?;
        fields.push(&rest[..end]);
        rest = &rest[end..];
    }
    let mut raw = rest.strip_prefix(' ').unwrap_or(rest).to_string();
    let perms = fields[0];
    if perms.starts_with('l') {
        if let Some(i) = raw.find(" -> ") { raw.truncate(i); }
    }
    let is_dir = perms.starts_with('d') || raw.ends_with('/');
    let inner = raw.trim_start_matches("./").trim_start_matches('/').trim_end_matches('/').to_string();
    if inner.is_empty() || inner == "." {
        return None;
    }
    Some(ArcItem {
        inner,
        raw,
        is_dir,
        size: if is_dir { 0 } else { fields[4].parse().unwrap_or(0) },
        modified: parse_date(fields[5], fields[6], fields[7], now_ms),
    })
}

/// Everything in the archive, with folders filled in when the archive only lists files.
pub(crate) fn parse_listing(text: &str, now_ms: u64) -> Vec<ArcItem> {
    let mut items: Vec<ArcItem> = text.lines().filter_map(|l| parse_line(l, now_ms)).collect();
    let mut known: std::collections::HashSet<String> = items.iter().filter(|i| i.is_dir).map(|i| i.inner.clone()).collect();
    let mut implied = Vec::new();
    for it in &items {
        let mut p = it.inner.as_str();
        while let Some(i) = p.rfind('/') {
            p = &p[..i];
            if known.insert(p.to_string()) {
                implied.push(ArcItem { inner: p.to_string(), raw: format!("{p}/"), is_dir: true, size: 0, modified: it.modified });
            }
        }
    }
    items.extend(implied);
    items.sort_by(|a, b| a.inner.cmp(&b.inner));
    items.dedup_by(|a, b| a.inner == b.inner);
    items
}

fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

fn work_dir(kind: &str) -> Result<PathBuf, String> {
    let d = dirs::cache_dir().ok_or("No cache folder")?.join("Pane").join(kind);
    fs::create_dir_all(&d).map_err(|e| e.to_string())?;
    Ok(d)
}

/// Old temporary folders (over a day old) are removed.
fn tidy(dir: &Path) {
    let Ok(rd) = fs::read_dir(dir) else { return };
    for e in rd.flatten() {
        let old = e.metadata().and_then(|m| m.modified()).ok().and_then(|t| t.elapsed().ok()).is_some_and(|age| age > Duration::from_secs(86_400));
        if old {
            let _ = fs::remove_dir_all(e.path());
        }
    }
}

fn explain(stderr: &str) -> String {
    let s = stderr.to_lowercase();
    if s.contains("incorrect passphrase") || s.contains("wrong password") {
        "__wrong_password__".into()
    } else if s.contains("passphrase") || s.contains("encrypt") || s.contains("password") {
        "__password__".into()
    } else if s.contains("unrecognized archive format") || s.contains("not supported") {
        "Pane can't read inside this kind of archive. Try Extract here or open it with another app.".into()
    } else {
        format!("Pane couldn't read this archive; it may be damaged. ({})", stderr.trim().lines().last().unwrap_or(""))
    }
}

// ---------- split archives ----------

fn hash_of(parts: &[&Path]) -> String {
    use std::hash::{Hash, Hasher};
    let mut h = std::collections::hash_map::DefaultHasher::new();
    for p in parts {
        p.hash(&mut h);
        fs::metadata(p).and_then(|m| m.modified()).ok().hash(&mut h);
    }
    format!("{:016x}", h.finish())
}

/// The numbered parts of a split archive ("x.zip.001", "x.zip.002", ...), in order, or None.
pub(crate) fn split_parts(path: &Path) -> Option<Vec<PathBuf>> {
    let name = path.file_name()?.to_string_lossy().to_string();
    let lower = name.to_lowercase();
    if !lower.ends_with(".001") {
        return None;
    }
    let stem = &name[..name.len() - 4];
    let dir = path.parent()?;
    let mut parts = Vec::new();
    for i in 1..1000 {
        let p = dir.join(format!("{stem}.{i:03}"));
        if !p.exists() {
            break;
        }
        parts.push(p);
    }
    (parts.len() >= 1).then_some(parts)
}

/// A zip split by Info-ZIP or WinZip: "x.zip" with "x.z01", "x.z02"... beside it.
fn spanned_zip(path: &Path) -> bool {
    let lower = path.to_string_lossy().to_lowercase();
    lower.ends_with(".zip") && path.with_extension("z01").exists()
}

/// A path bsdtar can read: split archives are joined into one file in Pane's cache first.
pub(crate) fn prepare(path: &Path) -> Result<PathBuf, String> {
    if let Some(parts) = split_parts(path) {
        let refs: Vec<&Path> = parts.iter().map(|p| p.as_path()).collect();
        let dir = work_dir("joined")?.join(hash_of(&refs));
        let name = path.file_name().unwrap_or_default().to_string_lossy().to_string();
        let out = dir.join(&name[..name.len() - 4]);
        if out.exists() {
            return Ok(out);
        }
        fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        let tmp = dir.join(".joining");
        let mut w = fs::File::create(&tmp).map_err(|e| e.to_string())?;
        for p in &parts {
            let mut r = fs::File::open(p).map_err(|e| e.to_string())?;
            std::io::copy(&mut r, &mut w).map_err(|e| e.to_string())?;
        }
        w.flush().map_err(|e| e.to_string())?;
        fs::rename(&tmp, &out).map_err(|e| e.to_string())?;
        return Ok(out);
    }
    if spanned_zip(path) {
        let dir = work_dir("joined")?.join(hash_of(&[path, &path.with_extension("z01")]));
        let out = dir.join(path.file_name().unwrap_or_default());
        if out.exists() {
            return Ok(out);
        }
        fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        let res = Command::new(zip_tool()).arg("-q").arg("-s").arg("0").arg(path).arg("--out").arg(&out).stdin(Stdio::null()).output().map_err(|e| e.to_string())?;
        if !res.status.success() {
            let _ = fs::remove_file(&out);
            return Err("Pane couldn't join the parts of this split zip. Make sure all the .z01, .z02… files are in the same folder.".into());
        }
        return Ok(out);
    }
    Ok(path.to_path_buf())
}

fn zip_tool() -> &'static str {
    if Path::new("/usr/bin/zip").exists() { "/usr/bin/zip" } else { "zip" }
}

// ---------- browsing ----------

#[tauri::command]
pub async fn archive_list(path: String, password: Option<String>) -> Result<Vec<ArcItem>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let src = prepare(Path::new(&path))?;
        let out = tar_cmd(&password).env("LC_ALL", "C").args(["-tvf"]).arg(&src).arg("--numeric-owner").output().map_err(|e| e.to_string())?;
        if !out.status.success() {
            return Err(explain(&String::from_utf8_lossy(&out.stderr)));
        }
        Ok(parse_listing(&String::from_utf8_lossy(&out.stdout), now_ms()))
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Extracts the chosen items (by their stored names) into a new temporary folder and returns
/// where each one ended up, ready to be moved to where the user dropped or pasted them.
#[tauri::command]
pub async fn archive_extract(archive: String, raws: Vec<String>, password: Option<String>) -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let src = prepare(Path::new(&archive))?;
        let base = work_dir("extract")?;
        tidy(&base);
        let dest = base.join(format!("{}-{}", std::process::id(), now_ms()));
        fs::create_dir_all(&dest).map_err(|e| e.to_string())?;
        let out = tar_cmd(&password).arg("-xf").arg(&src).arg("-C").arg(&dest).arg("--").args(&raws).output().map_err(|e| e.to_string())?;
        if !out.status.success() {
            let _ = fs::remove_dir_all(&dest);
            return Err(explain(&String::from_utf8_lossy(&out.stderr)));
        }
        Ok(raws
            .iter()
            .map(|r| dest.join(r.trim_start_matches("./").trim_start_matches('/').trim_end_matches('/')).to_string_lossy().to_string())
            .filter(|p| Path::new(p).exists())
            .collect())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Extracts one file to open or preview it. The same archive reuses the same folder, so opening
/// a file twice doesn't extract it twice.
#[tauri::command]
pub async fn archive_open(archive: String, raw: String, password: Option<String>) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let src = prepare(Path::new(&archive))?;
        let base = work_dir("open")?;
        tidy(&base);
        let dest = base.join(hash_of(&[Path::new(&archive)]));
        let target = dest.join(raw.trim_start_matches("./").trim_start_matches('/'));
        if target.exists() {
            return Ok(target.to_string_lossy().to_string());
        }
        fs::create_dir_all(&dest).map_err(|e| e.to_string())?;
        let out = tar_cmd(&password).arg("-xf").arg(&src).arg("-C").arg(&dest).arg("--").arg(&raw).output().map_err(|e| e.to_string())?;
        if !out.status.success() || !target.exists() {
            return Err(explain(&String::from_utf8_lossy(&out.stderr)));
        }
        Ok(target.to_string_lossy().to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Reads every item in the archive and checks it, without saving anything. Ok holds how many
/// files were checked.
#[tauri::command]
pub async fn archive_test(path: String, password: Option<String>) -> Result<usize, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let src = prepare(Path::new(&path))?;
        let list = tar_cmd(&password).env("LC_ALL", "C").args(["-tvf"]).arg(&src).arg("--numeric-owner").output().map_err(|e| e.to_string())?;
        if !list.status.success() {
            return Err(explain(&String::from_utf8_lossy(&list.stderr)));
        }
        let files = parse_listing(&String::from_utf8_lossy(&list.stdout), now_ms()).iter().filter(|i| !i.is_dir).count();
        let out = tar_cmd(&password).arg("-xOf").arg(&src).stdout(Stdio::null()).stderr(Stdio::piped()).output().map_err(|e| e.to_string())?;
        if !out.status.success() {
            let e = explain(&String::from_utf8_lossy(&out.stderr));
            return Err(if e.starts_with("__") { e } else { format!("Problems found: {}", String::from_utf8_lossy(&out.stderr).trim().lines().take(3).collect::<Vec<_>>().join(" · ")) });
        }
        Ok(files)
    })
    .await
    .map_err(|e| e.to_string())?
}

// ---------- zip details ----------

#[derive(Serialize, Debug, Default, PartialEq)]
pub struct ZipInfo {
    /// It's a zip file (so Pane can add and remove items).
    zip: bool,
    /// Some items need a password.
    pub(crate) encrypted: bool,
    /// A readable "Password hint.txt" saved beside the encrypted items.
    hint: Option<String>,
}

pub(crate) const HINT_FILE: &str = "Password hint.txt";

/// Reads a zip's central directory: whether items are encrypted, and the password hint if any.
pub(crate) fn read_zip_info(path: &Path) -> ZipInfo {
    let mut info = ZipInfo::default();
    let Ok(mut f) = fs::File::open(path) else { return info };
    let Ok(len) = f.seek(SeekFrom::End(0)) else { return info };
    let tail_len = len.min(66_000);
    let mut tail = vec![0u8; tail_len as usize];
    if f.seek(SeekFrom::Start(len - tail_len)).is_err() || f.read_exact(&mut tail).is_err() {
        return info;
    }
    let Some(eocd) = (0..tail.len().saturating_sub(21)).rev().find(|&i| tail[i..i + 4] == [0x50, 0x4b, 0x05, 0x06]) else { return info };
    let u16_at = |b: &[u8], i: usize| u16::from_le_bytes([b[i], b[i + 1]]) as usize;
    let u32_at = |b: &[u8], i: usize| u32::from_le_bytes([b[i], b[i + 1], b[i + 2], b[i + 3]]) as u64;
    let cd_size = u32_at(&tail, eocd + 12);
    let cd_off = u32_at(&tail, eocd + 16);
    if cd_off == 0xFFFF_FFFF || cd_size > 64 << 20 || cd_off + cd_size > len {
        info.zip = true; // zip64: too big to inspect cheaply
        return info;
    }
    let mut cd = vec![0u8; cd_size as usize];
    if f.seek(SeekFrom::Start(cd_off)).is_err() || f.read_exact(&mut cd).is_err() {
        return info;
    }
    info.zip = true;
    let mut i = 0;
    let mut hint_at: Option<(u64, usize, u16)> = None;
    while i + 46 <= cd.len() && cd[i..i + 4] == [0x50, 0x4b, 0x01, 0x02] {
        let flags = u16_at(&cd, i + 8);
        let method = u16_at(&cd, i + 10) as u16;
        let csize = u32_at(&cd, i + 20) as usize;
        let n = u16_at(&cd, i + 28);
        let extra = u16_at(&cd, i + 30);
        let comment = u16_at(&cd, i + 32);
        let local = u32_at(&cd, i + 42);
        let name = String::from_utf8_lossy(&cd[i + 46..(i + 46 + n).min(cd.len())]).to_string();
        let enc = flags & 1 == 1;
        if name.trim_start_matches("./") == HINT_FILE && !enc && csize < 4096 {
            hint_at = Some((local, csize, method));
        } else if enc {
            info.encrypted = true;
        }
        i += 46 + n + extra + comment;
    }
    if let (true, Some((local, csize, method))) = (info.encrypted, hint_at) {
        // the hint is stored uncompressed or deflated; read it straight from its local header
        let mut h = [0u8; 30];
        if f.seek(SeekFrom::Start(local)).is_ok() && f.read_exact(&mut h).is_ok() && h[..4] == [0x50, 0x4b, 0x03, 0x04] {
            let skip = u16_at(&h, 26) + u16_at(&h, 28);
            let mut data = vec![0u8; csize];
            if f.seek(SeekFrom::Current(skip as i64)).is_ok() && f.read_exact(&mut data).is_ok() {
                if method == 0 {
                    info.hint = Some(String::from_utf8_lossy(&data).trim().chars().take(300).collect());
                }
            }
        }
        if info.hint.is_none() {
            // deflated: let bsdtar read it (it isn't encrypted)
            if let Ok(o) = Command::new(bsdtar()).stdin(Stdio::null()).arg("-xOf").arg(path).arg("--").arg(HINT_FILE).output() {
                if o.status.success() {
                    info.hint = Some(String::from_utf8_lossy(&o.stdout).trim().chars().take(300).collect());
                }
            }
        }
    }
    info
}

#[tauri::command]
pub async fn zip_info(path: String) -> ZipInfo {
    tauri::async_runtime::spawn_blocking(move || read_zip_info(Path::new(&path))).await.unwrap_or_default()
}

/// What a file is, by its first bytes rather than its name: Some(kind) for archives bsdtar reads.
pub(crate) fn sniff(path: &Path) -> Option<&'static str> {
    let mut f = fs::File::open(path).ok()?;
    let mut b = vec![0u8; 0x8006];
    let n = f.read(&mut b).ok()?;
    let b = &b[..n];
    let at = |i: usize, sig: &[u8]| b.len() >= i + sig.len() && &b[i..i + sig.len()] == sig;
    Some(if at(0, b"PK\x03\x04") || at(0, b"PK\x05\x06") { "zip" }
    else if at(0, b"7z\xBC\xAF\x27\x1C") { "7z" }
    else if at(0, b"Rar!\x1A\x07") { "rar" }
    else if at(0, b"\x1F\x8B") { "gz" }
    else if at(0, b"BZh") { "bz2" }
    else if at(0, b"\xFD7zXZ\x00") { "xz" }
    else if at(0, b"\x28\xB5\x2F\xFD") { "zst" }
    else if at(0, b"MSCF") { "cab" }
    else if at(0, b"xar!") { "xar" }
    else if at(0, b"!<arch>\n") { "ar" }
    else if at(0, b"\xED\xAB\xEE\xDB") { "rpm" }
    else if at(0, b"070707") || at(0, b"070701") || at(0, b"070702") { "cpio" }
    else if at(2, b"-lh") { "lzh" }
    else if at(257, b"ustar") { "tar" }
    else if at(0x8001, b"CD001") { "iso" }
    else { return None })
}

#[tauri::command]
pub fn sniff_archive(path: String) -> Option<String> {
    sniff(Path::new(&path)).map(str::to_string)
}

// ---------- editing zips ----------

fn copy_into(src: &Path, dst: &Path) -> std::io::Result<()> {
    let meta = fs::symlink_metadata(src)?;
    if meta.file_type().is_symlink() {
        std::os::unix::fs::symlink(fs::read_link(src)?, dst)
    } else if meta.is_dir() {
        fs::create_dir_all(dst)?;
        for e in fs::read_dir(src)?.flatten() {
            copy_into(&e.path(), &dst.join(e.file_name()))?;
        }
        Ok(())
    } else {
        fs::copy(src, dst).map(|_| ())
    }
}

fn editable(archive: &Path) -> Result<(), String> {
    let info = read_zip_info(archive);
    if !info.zip || split_parts(archive).is_some() || spanned_zip(archive) {
        return Err("Only .zip files can be changed. Extract this archive to change what's inside.".into());
    }
    if info.encrypted {
        return Err("This zip is password-protected, so Pane can't change it. Extract it, make your changes, and compress it again.".into());
    }
    Ok(())
}

/// Runs Info-ZIP with names given on its input (one per line), so no name is ever read as an option.
fn zip_with_names(args: &[&str], archive: &Path, names: &[String], cwd: Option<&Path>) -> Result<(), String> {
    if names.iter().any(|n| n.contains('\n') || n.contains('\r')) {
        return Err("A name contains a line break, which zip files can't handle here.".into());
    }
    let mut cmd = Command::new(zip_tool());
    cmd.args(args).arg("-nw").arg(archive).arg("-@").stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
    if let Some(d) = cwd {
        cmd.current_dir(d);
    }
    let mut child = cmd.spawn().map_err(|e| e.to_string())?;
    {
        let mut stdin = child.stdin.take().ok_or("zip didn't start")?;
        for n in names {
            writeln!(stdin, "{n}").map_err(|e| e.to_string())?;
        }
    }
    let out = child.wait_with_output().map_err(|e| e.to_string())?;
    if !out.status.success() {
        return Err(format!("Couldn't change the zip file. {}", String::from_utf8_lossy(&out.stderr).trim().lines().last().unwrap_or("")));
    }
    Ok(())
}

pub(crate) fn archive_add_now(arc: &Path, inner: &str, sources: &[String]) -> Result<(), String> {
    editable(arc)?;
    let stage = work_dir("add")?.join(format!("{}-{}", std::process::id(), now_ms()));
    let inner = inner.trim_matches('/').to_string();
    let target = if inner.is_empty() { stage.clone() } else { stage.join(&inner) };
    fs::create_dir_all(&target).map_err(|e| e.to_string())?;
    let mut names = Vec::new();
    for s in sources {
        let p = Path::new(s);
        let name = p.file_name().ok_or("Can't add that item")?.to_string_lossy().to_string();
        copy_into(p, &target.join(&name)).map_err(|e| e.to_string())?;
        names.push(if inner.is_empty() { name } else { format!("{inner}/{name}") });
    }
    let res = zip_with_names(&["-q", "-r", "-y", "-X"], arc, &names, Some(&stage));
    let _ = fs::remove_dir_all(&stage);
    res
}

/// Adds files and folders to a zip, inside `inner` (a folder in the zip, or "" for the top).
/// Items with the same name are replaced.
#[tauri::command]
pub async fn archive_add(archive: String, inner: String, sources: Vec<String>) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || archive_add_now(Path::new(&archive), &inner, &sources))
        .await
        .map_err(|e| e.to_string())?
}

/// Removes items (and everything inside folders) from a zip.
#[tauri::command]
pub async fn archive_delete(archive: String, inners: Vec<String>) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let arc = PathBuf::from(&archive);
        editable(&arc)?;
        let out = Command::new(bsdtar()).stdin(Stdio::null()).env("LC_ALL", "C").args(["-tvf"]).arg(&arc).arg("--numeric-owner").output().map_err(|e| e.to_string())?;
        // stored names, so "./x" and "x/" style entries both match; implied folders aren't stored
        let listed = String::from_utf8_lossy(&out.stdout).to_string();
        let raws: Vec<String> = listed
            .lines()
            .filter_map(|l| parse_line(l, 0))
            .filter(|it| inners.iter().any(|i| it.inner == *i || it.inner.starts_with(&format!("{i}/"))))
            .map(|it| it.raw)
            .collect();
        if raws.is_empty() {
            return Ok(());
        }
        zip_with_names(&["-q", "-d"], &arc, &raws, None)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_listings() {
        let now = days_from_civil(2026, 12, 24) as u64 * 86_400_000 + 18 * 3_600_000;
        let text = "drwxr-xr-x  0 0      0           0 Dec 24 17:02 ./\n\
                    -rw-r--r--  0 0      0           6 Dec 24 17:02 ./My Folder/b c.txt\n\
                    lrwxrwxrwx  0 0      0           0 Dec 24 17:02 ./link.txt -> a.txt\n\
                    -rw-r--r--  0 501    20       1234 Mar  3  2021 a.txt\n";
        let items = parse_listing(text, now);
        let names: Vec<&str> = items.iter().map(|i| i.inner.as_str()).collect();
        assert_eq!(names, vec!["My Folder", "My Folder/b c.txt", "a.txt", "link.txt"]);
        let folder = &items[0];
        assert!(folder.is_dir, "implied folder");
        let bc = &items[1];
        assert_eq!((bc.raw.as_str(), bc.size), ("./My Folder/b c.txt", 6));
        assert_eq!(items[2].size, 1234);
        assert_eq!(items[2].modified, days_from_civil(2021, 3, 3) as u64 * 86_400_000);
        assert_eq!(items[1].modified, (days_from_civil(2026, 12, 24) * 86400 + 17 * 3600 + 2 * 60) as u64 * 1000);
        assert_eq!(items[3].raw, "./link.txt");
        // a "this year" date in the future means last year
        let jan = days_from_civil(2026, 1, 5) as u64 * 86_400_000;
        assert_eq!(parse_date("Dec", "24", "17:02", jan) / 86_400_000, days_from_civil(2025, 12, 24) as u64);
    }

    #[test]
    fn lists_and_extracts_real_archives() {
        if Command::new(bsdtar()).arg("--version").output().is_err() {
            return; // no bsdtar here
        }
        let dir = std::env::temp_dir().join(format!("pane-arc-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(dir.join("src/My Folder")).unwrap();
        fs::write(dir.join("src/My Folder/b c.txt"), "hello").unwrap();
        fs::write(dir.join("src/a.txt"), "hi").unwrap();
        let zip = dir.join("t.tar.gz");
        let ok = Command::new(bsdtar()).arg("-czf").arg(&zip).arg("-C").arg(dir.join("src")).arg(".").status().unwrap();
        assert!(ok.success());
        let out = Command::new(bsdtar()).env("LC_ALL", "C").arg("-tvf").arg(&zip).arg("--numeric-owner").output().unwrap();
        let items = parse_listing(&String::from_utf8_lossy(&out.stdout), now_ms());
        let bc = items.iter().find(|i| i.inner == "My Folder/b c.txt").expect("listed");
        let dest = dir.join("x");
        fs::create_dir_all(&dest).unwrap();
        let st = Command::new(bsdtar()).arg("-xf").arg(&zip).arg("-C").arg(&dest).arg(&bc.raw).status().unwrap();
        assert!(st.success());
        assert_eq!(fs::read_to_string(dest.join("My Folder/b c.txt")).unwrap(), "hello");
        assert!(!dest.join("a.txt").exists(), "only the chosen item");
        let _ = fs::remove_dir_all(&dir);
    }

    fn have(tool: &str) -> bool {
        Command::new(tool).arg("--version").stdin(Stdio::null()).output().is_ok()
    }

    #[test]
    fn zips_with_passwords_hints_edits_and_parts() {
        if !have(bsdtar()) || !have(zip_tool()) {
            return;
        }

        let dir = std::env::temp_dir().join(format!("pane-zip-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(dir.join("Docs/inner")).unwrap();
        fs::write(dir.join("Docs/inner/secret.txt"), "top secret").unwrap();
        fs::write(dir.join("Docs/-x.txt"), "dash").unwrap();
        let docs = dir.join("Docs").to_string_lossy().to_string();

        // AES-256 with a readable hint
        let made = crate::extras::compress_for_test(vec![docs.clone()], Some("p@ss w".into()), Some("first dog".into()), Some("Locked".into()), true).unwrap();
        let zip = dir.join("Locked.zip");
        assert!(zip.exists());
        let info = read_zip_info(&zip);
        assert_eq!((info.zip, info.encrypted, info.hint.as_deref()), (true, true, Some("first dog")), "aes={made}");
        assert_eq!(sniff(&zip), Some("zip"));
        let z = zip.to_string_lossy().to_string();
        assert!(tauri::async_runtime::block_on(archive_test(z.clone(), None)).is_err());
        assert_eq!(tauri::async_runtime::block_on(archive_test(z.clone(), Some("nope".into()))).unwrap_err(), "__wrong_password__");
        assert_eq!(tauri::async_runtime::block_on(archive_test(z.clone(), Some("p@ss w".into()))).unwrap(), 3, "two files plus the hint");
        let got = tauri::async_runtime::block_on(archive_extract(z.clone(), vec!["Docs/inner/secret.txt".into()], Some("p@ss w".into()))).unwrap();
        assert_eq!(fs::read_to_string(&got[0]).unwrap(), "top secret");
        assert!(archive_add_now(&zip, "", &[docs.clone()]).is_err(), "encrypted zips aren't edited");

        // a plain zip: add into a folder, replace, delete
        let plain = crate::extras::compress_for_test(vec![docs.clone()], None, None, Some("Plain".into()), true).unwrap();
        let pz = dir.join("Plain.zip");
        assert!(!plain && pz.exists());
        assert!(!read_zip_info(&pz).encrypted);
        let extra = dir.join("new.txt");
        fs::write(&extra, "v1").unwrap();
        archive_add_now(&pz, "Docs/inner", &[extra.to_string_lossy().to_string()]).unwrap();
        fs::write(&extra, "v2").unwrap();
        archive_add_now(&pz, "Docs/inner", &[extra.to_string_lossy().to_string()]).unwrap();
        let listed = tauri::async_runtime::block_on(archive_list(pz.to_string_lossy().to_string(), None)).unwrap();
        assert_eq!(listed.iter().filter(|i| i.inner == "Docs/inner/new.txt").count(), 1, "replaced, not duplicated");
        let one = tauri::async_runtime::block_on(archive_open(pz.to_string_lossy().to_string(), "Docs/inner/new.txt".into(), None)).unwrap();
        assert_eq!(fs::read_to_string(one).unwrap(), "v2");
        tauri::async_runtime::block_on(archive_delete(pz.to_string_lossy().to_string(), vec!["Docs/inner".into(), "Docs/-x.txt".into()])).unwrap();
        let left: Vec<String> = tauri::async_runtime::block_on(archive_list(pz.to_string_lossy().to_string(), None)).unwrap().into_iter().map(|i| i.inner).collect();
        assert_eq!(left, vec!["Docs".to_string()], "{left:?}");

        // split into numbered parts and read it back as one
        let bytes = fs::read(&zip).unwrap();
        let half = bytes.len() / 2;
        fs::write(dir.join("Big.zip.001"), &bytes[..half]).unwrap();
        fs::write(dir.join("Big.zip.002"), &bytes[half..]).unwrap();
        let joined = prepare(&dir.join("Big.zip.001")).unwrap();
        assert_eq!(fs::read(&joined).unwrap(), bytes);
        assert!(tauri::async_runtime::block_on(archive_list(dir.join("Big.zip.001").to_string_lossy().to_string(), None)).is_ok());
        let _ = fs::remove_dir_all(&dir);
    }
}
