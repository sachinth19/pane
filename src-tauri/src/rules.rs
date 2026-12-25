//! Folder rules, like Hazel: for a chosen folder, items that match the conditions get an action
//! (move, copy, add a tag, add the date to the name, or move to the Trash). Pane runs them while
//! it's open; a preview shows what a rule would do before it does anything.

use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

use super::{err, numbered_name};
use crate::tags::Tag;

#[derive(Deserialize, Clone, Debug)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum Cond {
    /// File extension is one of these (no dots, any case).
    Ext { values: Vec<String> },
    NameContains { text: String },
    /// image, video, audio, document, archive, installer, folder
    Kind { kind: String },
    /// Last modified (or created) more than this many days ago.
    OlderThan { days: f64, created: bool },
    LargerThan { mb: f64 },
    SmallerThan { mb: f64 },
}

#[derive(Deserialize, Clone, Debug)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum Action {
    Move { to: String },
    Copy { to: String },
    Trash,
    Tag { tag: Tag },
    /// "Report.pdf" -> "2026-12-25 Report.pdf" (the date it was last modified).
    DatePrefix,
}

#[derive(Deserialize, Clone, Debug)]
pub struct Rule {
    #[allow(dead_code)]
    pub id: String,
    pub name: String,
    pub enabled: bool,
    pub folder: String,
    /// All conditions must match (true) or any one (false).
    pub match_all: bool,
    pub conditions: Vec<Cond>,
    pub action: Action,
}

#[derive(Serialize, Debug, PartialEq)]
pub struct RuleHit {
    pub rule: String,
    pub path: String,
    /// What happens (preview) or happened: "Move to Documents", "Tag Red"...
    pub what: String,
    /// Where it ended up, for moves, copies and renames.
    pub target: Option<String>,
    pub error: Option<String>,
}

const IMAGE: &[&str] = &["jpg", "jpeg", "png", "heic", "heif", "gif", "webp", "tiff", "tif", "bmp", "svg", "raw", "cr2", "nef", "arw", "dng", "psd"];
const VIDEO: &[&str] = &["mp4", "mov", "m4v", "mkv", "avi", "webm", "wmv", "flv", "mpg", "mpeg"];
const AUDIO: &[&str] = &["mp3", "m4a", "wav", "aac", "flac", "aiff", "aif", "ogg", "opus", "wma"];
const DOCUMENT: &[&str] = &["pdf", "doc", "docx", "txt", "rtf", "md", "pages", "odt", "xls", "xlsx", "csv", "numbers", "ods", "ppt", "pptx", "key", "odp", "epub"];
const ARCHIVE: &[&str] = &["zip", "rar", "7z", "tar", "gz", "tgz", "bz2", "xz", "zst", "iso"];
const INSTALLER: &[&str] = &["dmg", "pkg", "mpkg"];
/// Downloads still in progress: never touched.
const PARTIAL: &[&str] = &["crdownload", "download", "part", "partial", "opdownload", "tmp"];

fn ext_of(p: &Path) -> String {
    p.extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default()
}

fn days_since(t: std::io::Result<SystemTime>) -> f64 {
    t.ok().and_then(|t| t.elapsed().ok()).map(|d| d.as_secs_f64() / 86_400.0).unwrap_or(0.0)
}

fn matches(c: &Cond, p: &Path, m: &fs::Metadata) -> bool {
    let ext = ext_of(p);
    let is_bundle = m.is_dir() && matches!(ext.as_str(), "app" | "pkg" | "bundle");
    match c {
        Cond::Ext { values } => (!m.is_dir() || is_bundle) && values.iter().any(|v| v.trim().trim_start_matches('.').eq_ignore_ascii_case(&ext)),
        Cond::NameContains { text } => {
            let name = p.file_name().map(|n| n.to_string_lossy().to_lowercase()).unwrap_or_default();
            !text.trim().is_empty() && name.contains(&text.trim().to_lowercase())
        }
        Cond::Kind { kind } => {
            let list: &[&str] = match kind.as_str() {
                "image" => IMAGE,
                "video" => VIDEO,
                "audio" => AUDIO,
                "document" => DOCUMENT,
                "archive" => ARCHIVE,
                "installer" => INSTALLER,
                "folder" => return m.is_dir() && !is_bundle,
                _ => return false,
            };
            (!m.is_dir() || is_bundle) && list.contains(&ext.as_str())
        }
        Cond::OlderThan { days, created } => days_since(if *created { m.created() } else { m.modified() }) > *days,
        Cond::LargerThan { mb } => !m.is_dir() && m.len() as f64 > mb * 1_048_576.0,
        Cond::SmallerThan { mb } => !m.is_dir() && (m.len() as f64) < mb * 1_048_576.0,
    }
}

fn what(a: &Action) -> String {
    let short = |p: &str| Path::new(p).file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_else(|| p.to_string());
    match a {
        Action::Move { to } => format!("Move to {}", short(to)),
        Action::Copy { to } => format!("Copy to {}", short(to)),
        Action::Trash => "Move to Trash".into(),
        Action::Tag { tag } => format!("Tag {}", tag.name),
        Action::DatePrefix => "Add the date to the name".into(),
    }
}

/// Items in the rule's folder (not inside subfolders) that match it right now.
pub(crate) fn matching(rule: &Rule) -> Vec<PathBuf> {
    let dir = Path::new(&rule.folder);
    let Ok(rd) = fs::read_dir(dir) else { return Vec::new() };
    let dest = match &rule.action {
        Action::Move { to } | Action::Copy { to } => Some(PathBuf::from(to)),
        _ => None,
    };
    let mut out = Vec::new();
    for e in rd.flatten() {
        let p = e.path();
        let name = e.file_name().to_string_lossy().to_string();
        if name.starts_with('.') || PARTIAL.contains(&ext_of(&p).as_str()) {
            continue;
        }
        if dest.as_deref() == Some(p.as_path()) {
            continue; // never move a folder into itself
        }
        let Ok(m) = fs::symlink_metadata(&p) else { continue };
        // still being written (a download finishing): wait for the next run
        if m.modified().ok().and_then(|t| t.elapsed().ok()).is_some_and(|d| d < Duration::from_secs(15)) {
            continue;
        }
        if let Action::Tag { tag } = &rule.action {
            if crate::tags::read_tags(&p).iter().any(|t| t.name == tag.name) {
                continue;
            }
        }
        if matches!(rule.action, Action::DatePrefix) && name.len() > 11 && name.as_bytes()[..10].iter().enumerate().all(|(i, b)| if i == 4 || i == 7 { *b == b'-' } else { b.is_ascii_digit() }) {
            continue; // already starts with a date
        }
        if rule.conditions.is_empty() {
            continue; // a rule with no conditions would act on everything: never
        }
        let ok = if rule.match_all {
            rule.conditions.iter().all(|c| matches(c, &p, &m))
        } else {
            rule.conditions.iter().any(|c| matches(c, &p, &m))
        };
        if ok {
            out.push(p);
        }
    }
    out.sort();
    out
}

fn split_name(name: &str, is_dir: bool) -> (String, String) {
    if is_dir {
        return (name.to_string(), String::new());
    }
    match name.rfind('.') {
        Some(i) if i > 0 => (name[..i].to_string(), name[i..].to_string()),
        _ => (name.to_string(), String::new()),
    }
}

fn place_in(dir: &Path, src: &Path) -> PathBuf {
    let name = src.file_name().unwrap_or_default().to_string_lossy().to_string();
    let (stem, ext) = split_name(&name, src.is_dir() && ext_of(src) != "app");
    numbered_name(dir, &stem, &ext)
}

fn copy_all(src: &Path, dst: &Path) -> std::io::Result<()> {
    let m = fs::symlink_metadata(src)?;
    if m.file_type().is_symlink() {
        std::os::unix::fs::symlink(fs::read_link(src)?, dst)
    } else if m.is_dir() {
        fs::create_dir_all(dst)?;
        for e in fs::read_dir(src)?.flatten() {
            copy_all(&e.path(), &dst.join(e.file_name()))?;
        }
        Ok(())
    } else {
        fs::copy(src, dst).map(|_| ())
    }
}

fn apply(a: &Action, p: &Path) -> Result<Option<PathBuf>, String> {
    match a {
        Action::Move { to } | Action::Copy { to } => {
            let dir = PathBuf::from(to);
            if !dir.is_dir() {
                return Err(format!("The folder {to} doesn't exist."));
            }
            let target = place_in(&dir, p);
            if matches!(a, Action::Move { .. }) {
                if fs::rename(p, &target).is_ok() {
                    return Ok(Some(target));
                }
                // another drive: copy, then put the original in the Trash (so nothing is lost)
                copy_all(p, &target).map_err(err)?;
                trash::delete(p).map_err(err)?;
            } else {
                copy_all(p, &target).map_err(err)?;
            }
            Ok(Some(target))
        }
        Action::Trash => trash::delete(p).map(|_| None).map_err(err),
        Action::Tag { tag } => crate::tags::set_tag(vec![p.to_string_lossy().to_string()], tag.clone(), true).map(|_| None),
        Action::DatePrefix => {
            let m = fs::metadata(p).map_err(err)?;
            let secs = m.modified().ok().and_then(|t| t.duration_since(SystemTime::UNIX_EPOCH).ok()).map(|d| d.as_secs() as i64).unwrap_or(0);
            let date = local_date(secs);
            let name = p.file_name().unwrap_or_default().to_string_lossy().to_string();
            let dir = p.parent().ok_or("No folder")?;
            let (stem, ext) = split_name(&format!("{date} {name}"), m.is_dir());
            let target = numbered_name(dir, &stem, &ext);
            fs::rename(p, &target).map_err(err)?;
            Ok(Some(target))
        }
    }
}

/// "YYYY-MM-DD" in local time.
fn local_date(secs: i64) -> String {
    // SAFETY: localtime_r fills the struct we pass in.
    unsafe {
        let t: libc::time_t = secs as libc::time_t;
        let mut tm: libc::tm = std::mem::zeroed();
        libc::localtime_r(&t, &mut tm);
        format!("{:04}-{:02}-{:02}", tm.tm_year + 1900, tm.tm_mon + 1, tm.tm_mday)
    }
}

/// What a rule would do now, without doing it.
#[tauri::command]
pub async fn rule_preview(rule: Rule) -> Vec<RuleHit> {
    tauri::async_runtime::spawn_blocking(move || {
        let w = what(&rule.action);
        matching(&rule)
            .into_iter()
            .take(500)
            .map(|p| {
                let target = match &rule.action {
                    Action::Move { to } | Action::Copy { to } => Some(place_in(Path::new(to), &p).to_string_lossy().to_string()),
                    _ => None,
                };
                RuleHit { rule: rule.name.clone(), path: p.to_string_lossy().to_string(), what: w.clone(), target, error: None }
            })
            .collect()
    })
    .await
    .unwrap_or_default()
}

/// Runs the enabled rules once and reports what was done.
#[tauri::command]
pub async fn rules_run(rules: Vec<Rule>) -> Vec<RuleHit> {
    tauri::async_runtime::spawn_blocking(move || run_now(&rules)).await.unwrap_or_default()
}

pub(crate) fn run_now(rules: &[Rule]) -> Vec<RuleHit> {
    let mut out = Vec::new();
    for r in rules.iter().filter(|r| r.enabled) {
        let w = what(&r.action);
        for p in matching(r).into_iter().take(200) {
            if !p.exists() {
                continue; // an earlier rule already moved it
            }
            let res = apply(&r.action, &p);
            out.push(RuleHit {
                rule: r.name.clone(),
                path: p.to_string_lossy().to_string(),
                what: w.clone(),
                target: res.as_ref().ok().and_then(|t| t.as_ref().map(|t| t.to_string_lossy().to_string())),
                error: res.err(),
            });
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rule(folder: &Path, conditions: Vec<Cond>, action: Action) -> Rule {
        Rule { id: "r".into(), name: "Test".into(), enabled: true, folder: folder.to_string_lossy().into(), match_all: true, conditions, action }
    }

    fn age(p: &Path, days: u64) {
        let t = SystemTime::now() - Duration::from_secs(days * 86_400);
        let f = fs::File::options().write(true).open(p).unwrap();
        f.set_modified(t).unwrap();
    }

    #[test]
    fn rules_match_preview_and_move() {
        let d = std::env::temp_dir().join(format!("pane-rules-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        let inbox = d.join("Downloads");
        let docs = d.join("Documents");
        fs::create_dir_all(&inbox).unwrap();
        fs::create_dir_all(&docs).unwrap();
        for (n, days) in [("Invoice.pdf", 3), ("photo.JPG", 3), ("new.pdf", 0), ("big.pdf.crdownload", 3), (".hidden.pdf", 3)] {
            fs::write(inbox.join(n), b"x").unwrap();
            age(&inbox.join(n), days);
        }
        fs::write(docs.join("Invoice.pdf"), b"older").unwrap();

        // PDFs older than a day go to Documents; fresh, partial and hidden files are left alone
        let r = rule(&inbox, vec![Cond::Kind { kind: "document".into() }, Cond::OlderThan { days: 1.0, created: false }], Action::Move { to: docs.to_string_lossy().into() });
        let names: Vec<String> = matching(&r).iter().map(|p| p.file_name().unwrap().to_string_lossy().into()).collect();
        assert_eq!(names, vec!["Invoice.pdf"]);
        let pv = tauri::async_runtime::block_on(rule_preview(r.clone()));
        assert!(pv[0].target.as_deref().unwrap().ends_with("Invoice (2).pdf"), "{:?}", pv[0].target);
        let done = run_now(&[r.clone()]);
        assert_eq!(done.len(), 1);
        assert!(done[0].error.is_none());
        assert!(docs.join("Invoice (2).pdf").exists() && !inbox.join("Invoice.pdf").exists());
        assert!(run_now(&[r]).is_empty(), "nothing left to do");

        // any-of: extension or name
        let any = Rule { match_all: false, ..rule(&inbox, vec![Cond::Ext { values: vec!["jpg".into()] }, Cond::NameContains { text: "zzz".into() }], Action::DatePrefix) };
        let done = run_now(&[any.clone()]);
        assert_eq!(done.len(), 1);
        let renamed = done[0].target.clone().unwrap();
        assert!(Path::new(&renamed).file_name().unwrap().to_string_lossy().ends_with(" photo.JPG"), "{renamed}");
        assert!(run_now(&[any]).is_empty(), "already dated");

        // no conditions: never acts
        assert!(matching(&rule(&inbox, vec![], Action::Trash)).is_empty());
        // disabled rules don't run
        let off = Rule { enabled: false, ..rule(&inbox, vec![Cond::Kind { kind: "document".into() }], Action::Trash) };
        assert!(run_now(&[off]).is_empty());
        let _ = fs::remove_dir_all(&d);
    }
}
