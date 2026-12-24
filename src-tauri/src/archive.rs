//! Browsing inside archives (zip, 7z, rar, tar, iso…), like Windows treats zip files as folders.
//! Uses bsdtar, which comes with macOS and reads all of these formats.

use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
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

/// "Dec 24 17:02" (this year) or "Dec 24  2025" → milliseconds since 1970.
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
    if s.contains("passphrase") || s.contains("encrypt") {
        "__encrypted__ This archive is password-protected. Use Extract here instead; it asks for the password.".into()
    } else if s.contains("unrecognized archive format") || s.contains("not supported") {
        "Pane can't read inside this kind of archive. Try Extract here or open it with another app.".into()
    } else {
        format!("Pane couldn't read this archive; it may be damaged. ({})", stderr.trim().lines().last().unwrap_or(""))
    }
}

#[tauri::command]
pub async fn archive_list(path: String) -> Result<Vec<ArcItem>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let out = Command::new(bsdtar()).env("LC_ALL", "C").args(["-tvf"]).arg(&path).arg("--numeric-owner").output().map_err(|e| e.to_string())?;
        if !out.status.success() {
            return Err(explain(&String::from_utf8_lossy(&out.stderr)));
        }
        Ok(parse_listing(&String::from_utf8_lossy(&out.stdout), now_ms()))
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Extracts the chosen items (by their stored names) into a new temporary folder and returns
/// where each one ended up, ready to be moved to where the person dropped or pasted them.
#[tauri::command]
pub async fn archive_extract(archive: String, raws: Vec<String>) -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let base = work_dir("extract")?;
        tidy(&base);
        let dest = base.join(format!("{}-{}", std::process::id(), now_ms()));
        fs::create_dir_all(&dest).map_err(|e| e.to_string())?;
        let out = Command::new(bsdtar()).arg("-xf").arg(&archive).arg("-C").arg(&dest).arg("--").args(&raws).output().map_err(|e| e.to_string())?;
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
pub async fn archive_open(archive: String, raw: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        use std::hash::{Hash, Hasher};
        let base = work_dir("open")?;
        tidy(&base);
        let mtime = fs::metadata(&archive).and_then(|m| m.modified()).ok();
        let mut h = std::collections::hash_map::DefaultHasher::new();
        (&archive, mtime).hash(&mut h);
        let dest = base.join(format!("{:016x}", h.finish()));
        let target = dest.join(raw.trim_start_matches("./").trim_start_matches('/'));
        if target.exists() {
            return Ok(target.to_string_lossy().to_string());
        }
        fs::create_dir_all(&dest).map_err(|e| e.to_string())?;
        let out = Command::new(bsdtar()).arg("-xf").arg(&archive).arg("-C").arg(&dest).arg("--").arg(&raw).output().map_err(|e| e.to_string())?;
        if !out.status.success() || !target.exists() {
            return Err(explain(&String::from_utf8_lossy(&out.stderr)));
        }
        Ok(target.to_string_lossy().to_string())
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
}
