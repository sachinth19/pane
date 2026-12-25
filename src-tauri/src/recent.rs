//! Recents in the sidebar: files Spotlight saw you open in the last 30 days.

use std::process::Command;

#[derive(serde::Serialize, Clone, Debug, PartialEq)]
pub struct RecentFile {
    pub path: String,
    pub name: String,
    pub extension: String,
    /// When it was last opened, in ms since 1970.
    pub used: i64,
}

/// Paths nobody means by "my recent files".
fn wanted(path: &str, home: &str) -> bool {
    let rel = path.strip_prefix(home).unwrap_or(path);
    !rel.split('/').any(|part| part.starts_with('.') || part == "Library" || part == "node_modules" || part.ends_with(".app"))
}

/// mdls -raw prints the values separated by NUL; "(null)" for files without one.
pub(crate) fn parse_dates(raw: &str) -> Vec<Option<i64>> {
    raw.split('\0').map(|v| {
        let v = v.trim();
        // "2026-12-24 18:03:11 +0000"
        let mut it = v.split(' ');
        let (d, t) = (it.next()?, it.next()?);
        let mut dp = d.split('-').map(|x| x.parse::<i64>().ok());
        let (y, m, day) = (dp.next()??, dp.next()??, dp.next()??);
        let mut tp = t.split(':').map(|x| x.parse::<i64>().ok());
        let (hh, mm, ss) = (tp.next()??, tp.next()??, tp.next()??);
        // days from civil (Howard Hinnant)
        let (y2, m2) = if m <= 2 { (y - 1, m + 9) } else { (y, m - 3) };
        let era = y2.div_euclid(400);
        let yoe = y2 - era * 400;
        let doy = (153 * m2 + 2) / 5 + day - 1;
        let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
        let days = era * 146097 + doe - 719468;
        Some(((days * 86400) + hh * 3600 + mm * 60 + ss) * 1000)
    }).collect()
}

fn find(home: &str, limit: usize) -> Vec<RecentFile> {
    let q = "kMDItemLastUsedDate >= $time.today(-30) && kMDItemContentType != public.folder && kMDItemContentType != com.apple.application-bundle";
    let Ok(out) = Command::new("/usr/bin/mdfind").arg("-onlyin").arg(home).arg(q).output() else { return vec![] };
    let mut paths: Vec<String> = String::from_utf8_lossy(&out.stdout).lines()
        .filter(|p| wanted(p, home) && std::path::Path::new(p).is_file())
        .map(str::to_owned).take(400).collect();
    if paths.is_empty() { return vec![]; }
    let dates = Command::new("/usr/bin/mdls").args(["-name", "kMDItemLastUsedDate", "-raw"]).args(&paths).output()
        .map(|o| parse_dates(&String::from_utf8_lossy(&o.stdout))).unwrap_or_default();
    let mut files: Vec<RecentFile> = paths.drain(..).enumerate().filter_map(|(i, path)| {
        let used = dates.get(i).copied().flatten()?;
        let p = std::path::Path::new(&path);
        Some(RecentFile {
            name: p.file_name()?.to_string_lossy().into_owned(),
            extension: p.extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default(),
            path: path.clone(),
            used,
        })
    }).collect();
    files.sort_by(|a, b| b.used.cmp(&a.used));
    files.truncate(limit);
    files
}

/// The Recents page: newest first, as normal list entries.
#[tauri::command]
pub async fn recent_files(limit: Option<usize>) -> Vec<crate::Entry> {
    let home = dirs::home_dir().map(|h| h.to_string_lossy().into_owned()).unwrap_or_default();
    tauri::async_runtime::spawn_blocking(move || {
        find(&home, limit.unwrap_or(60).min(200)).iter()
            .filter_map(|r| crate::to_entry(std::path::Path::new(&r.path)))
            .collect()
    }).await.unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dates_and_paths() {
        let d = parse_dates("2026-12-24 18:03:11 +0000\0(null)\01970-01-02 00:00:00 +0000");
        assert_eq!(d, vec![Some(1_798_135_391_000), None, Some(86_400_000)]);
        assert!(wanted("/Users/a/Documents/x.pdf", "/Users/a"));
        assert!(!wanted("/Users/a/Library/Caches/x", "/Users/a"));
        assert!(!wanted("/Users/a/.config/x", "/Users/a"));
        assert!(!wanted("/Users/a/Applications/X.app/Contents/x", "/Users/a"));
    }
}
