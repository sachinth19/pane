//! Uninstalling apps completely: the app plus the files it leaves behind in ~/Library
//! (support files, caches, preferences, containers, saved state, logs, login items).
//! Everything goes to the Trash, so it can be put back.

use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

use super::err;
use super::extras::dir_size;

/// Folders in ~/Library and /Library where apps leave files, and how each one is named there.
const USER_PLACES: [&str; 15] = [
    "Application Support",
    "Caches",
    "Preferences",
    "Preferences/ByHost",
    "Containers",
    "Group Containers",
    "Saved Application State",
    "Logs",
    "LaunchAgents",
    "HTTPStorages",
    "WebKit",
    "Cookies",
    "Application Scripts",
    "Logs/DiagnosticReports",
    "Caches/com.apple.nsurlsessiond/Downloads",
];
const SYSTEM_PLACES: [&str; 7] = [
    "Application Support",
    "Caches",
    "Preferences",
    "LaunchAgents",
    "LaunchDaemons",
    "PrivilegedHelperTools",
    "Logs",
];

/// Names too common to trust on their own: a folder called "Google" or "Helper" may well
/// belong to other apps too.
const GENERIC: [&str; 24] = [
    "apple", "google", "microsoft", "adobe", "mozilla", "electron", "java", "python", "node", "helper", "update",
    "updater", "app", "code", "data", "cache", "logs", "safari", "chrome", "firefox", "jetbrains", "oracle", "zoom", "steam",
];

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Leftover {
    path: String,
    size: u64,
    /// Where it was found, e.g. "Caches".
    place: String,
    /// Matched by the app's ID (safe to remove); otherwise only its name matched.
    by_id: bool,
    /// Ticked when the window opens.
    suggested: bool,
    /// In /Library, so macOS asks for your password to remove it.
    needs_admin: bool,
}

#[derive(Serialize)]
pub struct AppScan {
    path: String,
    name: String,
    bundle_id: String,
    version: String,
    size: u64,
    leftovers: Vec<Leftover>,
    /// The app is open right now; it should be quit first.
    running: bool,
    /// Part of macOS (or Pane itself), so it can't be removed here.
    protected: Option<String>,
}

struct AppInfo {
    name: String,
    bundle_id: String,
    version: String,
    executable: String,
}

/// Reads the app's Info.plist (binary or XML) through plutil, which comes with macOS.
fn read_info(app: &Path) -> Result<AppInfo, String> {
    let plist = app.join("Contents/Info.plist");
    let out = Command::new("/usr/bin/plutil")
        .args(["-convert", "json", "-o", "-"])
        .arg(&plist)
        .output()
        .map_err(err)?;
    if !out.status.success() {
        return Err(format!("\"{}\" doesn't look like an app.", app.display()));
    }
    let v: serde_json::Value = serde_json::from_slice(&out.stdout).map_err(err)?;
    let s = |k: &str| v.get(k).and_then(|x| x.as_str()).unwrap_or("").to_string();
    let file_stem = app.file_stem().unwrap_or_default().to_string_lossy().to_string();
    let name = [s("CFBundleDisplayName"), s("CFBundleName"), file_stem.clone()]
        .into_iter()
        .find(|n| !n.is_empty())
        .unwrap_or(file_stem);
    let version = [s("CFBundleShortVersionString"), s("CFBundleVersion")].into_iter().find(|n| !n.is_empty()).unwrap_or_default();
    Ok(AppInfo { name, bundle_id: s("CFBundleIdentifier"), version, executable: s("CFBundleExecutable") })
}

/// Does a file or folder called `entry` belong to the app? Some(true) when it carries the
/// app's ID, Some(false) when only the app's name matches, None when it doesn't belong.
pub(crate) fn belongs(entry: &str, bundle_id: &str, names: &[String]) -> Option<bool> {
    let e = entry.to_lowercase();
    let id = bundle_id.to_lowercase();
    if id.len() >= 3 && id.contains('.') {
        // com.foo.App, com.foo.App.plist, com.foo.App.savedState, com.foo.App.helper.plist,
        // TEAMID.com.foo.App (group containers), com.foo.App.binarycookies
        if e == id || e.starts_with(&format!("{id}.")) || e.ends_with(&format!(".{id}")) || e.contains(&format!(".{id}.")) {
            return Some(true);
        }
    }
    for n in names {
        let n = n.to_lowercase();
        if n.len() < 3 {
            continue;
        }
        let squashed = n.replace(' ', "");
        if e == n || e == squashed {
            return Some(false);
        }
        // Crash reports: "AppName_2026-12-19-101010_Mac.ips", "AppName-2026-….ips"
        if (e.starts_with(&format!("{n}_")) || e.starts_with(&format!("{n}-"))) && (e.ends_with(".ips") || e.ends_with(".crash") || e.ends_with(".diag")) {
            return Some(false);
        }
    }
    None
}

/// A name-only match is ticked when the name is distinctive enough to trust.
fn trust_name(names: &[String]) -> bool {
    names.iter().any(|n| {
        let l = n.to_lowercase();
        l.chars().filter(|c| c.is_alphanumeric()).count() >= 5 && !GENERIC.contains(&l.as_str())
    })
}

/// Looks through `library` (a ~/Library or /Library folder) for things that belong to the app.
pub(crate) fn find_leftovers(library: &Path, places: &[&str], bundle_id: &str, names: &[String], needs_admin: bool) -> Vec<Leftover> {
    let mut out = Vec::new();
    let trusted = trust_name(names);
    for place in places {
        let dir = library.join(place);
        let Ok(rd) = fs::read_dir(&dir) else { continue };
        for e in rd.flatten() {
            let entry = e.file_name().to_string_lossy().to_string();
            let Some(by_id) = belongs(&entry, bundle_id, names) else { continue };
            let p = e.path();
            // Never offer a whole place, or anything Apple's own system keeps there.
            if entry.to_lowercase().starts_with("com.apple.") && !bundle_id.to_lowercase().starts_with("com.apple.") {
                continue;
            }
            let size = match fs::symlink_metadata(&p) {
                Ok(m) if m.is_dir() => dir_size(&p, &|| false).unwrap_or(0),
                Ok(m) => m.len(),
                Err(_) => continue,
            };
            out.push(Leftover {
                path: p.to_string_lossy().to_string(),
                size,
                place: place.to_string(),
                by_id,
                suggested: by_id || trusted,
                needs_admin,
            });
        }
    }
    out
}

fn is_running(app: &Path) -> bool {
    let needle = format!("{}/Contents/MacOS/", app.display());
    Command::new("/usr/bin/pgrep").args(["-f", &needle]).output().map(|o| o.status.success()).unwrap_or(false)
}

/// Looks at an app and everything it has left around the Mac, for the Uninstall window.
#[tauri::command]
pub async fn scan_app(path: String) -> Result<AppScan, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let app = PathBuf::from(&path);
        let info = read_info(&app)?;
        let protected = if path.starts_with("/System/") || info.bundle_id.to_lowercase().starts_with("com.apple.") {
            Some(format!("{} is part of macOS, so it can't be uninstalled.", info.name))
        } else if info.bundle_id == "io.github.sachinth19.pane" {
            Some("Pane can't uninstall itself while it's running.".to_string())
        } else {
            None
        };
        let mut names = vec![info.name.clone(), app.file_stem().unwrap_or_default().to_string_lossy().to_string()];
        if !info.executable.is_empty() {
            names.push(info.executable.clone());
        }
        names.retain(|n| !GENERIC.contains(&n.to_lowercase().as_str()));
        names.sort();
        names.dedup();

        let mut leftovers = Vec::new();
        if protected.is_none() {
            if let Some(home) = dirs::home_dir() {
                leftovers.extend(find_leftovers(&home.join("Library"), &USER_PLACES, &info.bundle_id, &names, false));
            }
            leftovers.extend(find_leftovers(Path::new("/Library"), &SYSTEM_PLACES, &info.bundle_id, &names, true));
            leftovers.sort_by(|a, b| b.by_id.cmp(&a.by_id).then(b.size.cmp(&a.size)));
        }
        Ok(AppScan {
            size: dir_size(&app, &|| false).unwrap_or(0),
            running: is_running(&app),
            path,
            name: info.name,
            bundle_id: info.bundle_id,
            version: info.version,
            leftovers,
            protected,
        })
    })
    .await
    .map_err(err)?
}

/// Moves the app and the chosen leftovers to the Trash. Items in /Library are done together,
/// so macOS asks for your password once. Returns (item, reason) for anything that failed.
#[tauri::command]
pub async fn uninstall_app(paths: Vec<String>) -> Result<Vec<(String, String)>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let (system, user): (Vec<String>, Vec<String>) = paths.into_iter().filter(|p| Path::new(p).exists()).partition(|p| p.starts_with("/Library/"));
        let mut failed = Vec::new();
        for group in [user, system] {
            if group.is_empty() {
                continue;
            }
            if trash::delete_all(&group).is_err() {
                // Try one by one, so one stubborn file doesn't keep the rest.
                for p in group {
                    if let Err(e) = trash::delete(&p) {
                        failed.push((p, e.to_string()));
                    }
                }
            }
        }
        failed
    })
    .await
    .map_err(err)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn matching() {
        let names = vec!["Slack".to_string()];
        let id = "com.tinyspeck.slackmacgap";
        assert_eq!(belongs("com.tinyspeck.slackmacgap", id, &names), Some(true));
        assert_eq!(belongs("com.tinyspeck.slackmacgap.plist", id, &names), Some(true));
        assert_eq!(belongs("com.tinyspeck.slackmacgap.savedState", id, &names), Some(true));
        assert_eq!(belongs("BQR82RBBHL.com.tinyspeck.slackmacgap", id, &names), Some(true));
        assert_eq!(belongs("Slack", id, &names), Some(false));
        assert_eq!(belongs("Slack_2026-12-19-101010_Mac.ips", id, &names), Some(false));
        assert_eq!(belongs("SlackOther", id, &names), None);
        assert_eq!(belongs("com.tinyspeck.slackmacgapX", id, &names), None);
        assert_eq!(belongs("com.google.Chrome", id, &names), None);
        assert!(trust_name(&names));
        assert!(!trust_name(&["Code".to_string()]));
        assert!(!trust_name(&["Google".to_string()]));
    }

    #[test]
    fn finds_leftovers_in_a_library() {
        let lib = std::env::temp_dir().join(format!("pane-uninstall-{}", std::process::id()));
        let _ = fs::remove_dir_all(&lib);
        let id = "com.example.Notely";
        for d in ["Application Support/Notely", "Caches/com.example.Notely", "Containers/com.example.Notely/Data", "Application Support/Other"] {
            fs::create_dir_all(lib.join(d)).unwrap();
        }
        fs::create_dir_all(lib.join("Preferences")).unwrap();
        fs::write(lib.join("Preferences/com.example.Notely.plist"), b"0123456789").unwrap();
        fs::write(lib.join("Preferences/com.example.NotelyPro.plist"), b"x").unwrap();
        fs::write(lib.join("Caches/com.example.Notely/blob"), vec![0u8; 100]).unwrap();
        let found = find_leftovers(&lib, &USER_PLACES, id, &["Notely".to_string()], false);
        let names: Vec<String> = found.iter().map(|l| Path::new(&l.path).file_name().unwrap().to_string_lossy().to_string()).collect();
        assert!(names.contains(&"Notely".to_string()));
        assert!(names.contains(&"com.example.Notely".to_string()));
        assert!(names.contains(&"com.example.Notely.plist".to_string()));
        assert!(!names.iter().any(|n| n.contains("NotelyPro") || n == "Other"));
        let cache = found.iter().find(|l| l.place == "Caches").unwrap();
        assert_eq!(cache.size, 100);
        assert!(cache.by_id && cache.suggested);
        let support = found.iter().find(|l| l.place == "Application Support").unwrap();
        assert!(!support.by_id && support.suggested); // "Notely" is distinctive enough
        let _ = fs::remove_dir_all(&lib);
    }
}
