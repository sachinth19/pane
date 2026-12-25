//! Thumbnails: real previews of pictures, videos, PDFs and documents, and the peek of what's
//! inside a folder. Made by macOS's thumbnail service (the one Finder uses), cached on disk so a
//! folder shows its previews instantly the next time.

use serde::Serialize;
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

/// File types worth asking for a preview (others keep their icon, like in Windows).
const PREVIEW_EXT: &[&str] = &[
    "jpg", "jpeg", "png", "gif", "heic", "heif", "webp", "bmp", "tiff", "tif", "svg", "ico", "psd", "raw", "cr2", "cr3", "nef",
    "arw", "dng", "orf", "rw2", "pdf", "mp4", "mov", "m4v", "avi", "mkv", "webm", "3gp", "mts", "txt", "md", "rtf", "docx",
    "doc", "pptx", "ppt", "xlsx", "xls", "pages", "key", "numbers", "epub", "html", "csv",
];

/// Pictures and videos: shown as previews on folder icons. Other files show their type's icon there.
const MEDIA_EXT: &[&str] = &[
    "jpg", "jpeg", "png", "gif", "heic", "heif", "webp", "bmp", "tiff", "tif", "psd", "raw", "cr2", "cr3", "nef", "arw", "dng",
    "orf", "rw2", "mp4", "mov", "m4v", "avi", "mkv", "webm", "3gp", "mts",
];

fn ext_of(path: &Path) -> String {
    path.extension().and_then(|e| e.to_str()).map(|e| e.to_ascii_lowercase()).unwrap_or_default()
}

pub(crate) fn previewable(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .map(|e| PREVIEW_EXT.contains(&e.to_ascii_lowercase().as_str()))
        .unwrap_or(false)
}

fn cache_dir() -> Option<PathBuf> {
    let d = dirs::cache_dir()?.join("Pane").join("thumbs");
    fs::create_dir_all(&d).ok()?;
    Some(d)
}

/// Same file, same version, same size -> same cache name.
fn cache_key(path: &Path, size: u32) -> Option<String> {
    use std::hash::{Hash, Hasher};
    let meta = fs::metadata(path).ok()?;
    let modified = meta.modified().ok()?.duration_since(UNIX_EPOCH).ok()?.as_nanos();
    let mut h = std::collections::hash_map::DefaultHasher::new();
    (path, modified, meta.len(), size).hash(&mut h);
    Some(format!("{:016x}", h.finish()))
}

fn data_url(bytes: &[u8]) -> String {
    use base64::Engine;
    format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(bytes))
}

/// The thumbnail's PNG file in the cache, making it if needed; None if the file has no preview.
pub(crate) fn thumb_file(path: &Path, size: u32) -> Option<PathBuf> {
    let dir = cache_dir()?;
    let key = cache_key(path, size)?;
    let png = dir.join(format!("{key}.png"));
    if png.exists() {
        return Some(png);
    }
    let none = dir.join(format!("{key}.none"));
    if none.exists() {
        return None;
    }
    if generate(path, &png, size) {
        return Some(png);
    }
    // Remember there's no preview for this version of the file, so it isn't asked again.
    let _ = fs::write(&none, b"");
    None
}

#[cfg(target_os = "macos")]
fn generate(path: &Path, out: &Path, size: u32) -> bool {
    native(path, out, size) || qlmanage(path, out, size)
}

#[cfg(not(target_os = "macos"))]
fn generate(_path: &Path, _out: &Path, _size: u32) -> bool {
    false
}

/// QLThumbnailGenerator, straight to a PNG file.
#[cfg(target_os = "macos")]
fn native(path: &Path, out: &Path, size: u32) -> bool {
    use objc2::AllocAnyThread;
    use objc2_core_foundation::CGSize;
    use objc2_foundation::{NSError, NSString, NSURL};
    use objc2_quick_look_thumbnailing::{
        QLThumbnailGenerationRequest, QLThumbnailGenerationRequestRepresentationTypes, QLThumbnailGenerator,
    };
    let (Some(src), Some(dst)) = (path.to_str(), out.to_str()) else { return false };
    let url = NSURL::fileURLWithPath(&NSString::from_str(src));
    let out_url = NSURL::fileURLWithPath(&NSString::from_str(dst));
    let side = size as f64;
    let request = unsafe {
        QLThumbnailGenerationRequest::initWithFileAtURL_size_scale_representationTypes(
            QLThumbnailGenerationRequest::alloc(),
            &url,
            CGSize::new(side, side),
            1.0,
            QLThumbnailGenerationRequestRepresentationTypes::Thumbnail,
        )
    };
    let (tx, rx) = std::sync::mpsc::channel::<bool>();
    let done = block2::RcBlock::new(move |error: *mut NSError| {
        let _ = tx.send(error.is_null());
    });
    let generator = unsafe { QLThumbnailGenerator::sharedGenerator() };
    #[allow(deprecated)]
    unsafe {
        generator.saveBestRepresentationForRequest_toFileAtURL_withContentType_completionHandler(
            &request,
            &out_url,
            &NSString::from_str("public.png"),
            &done,
        );
    }
    match rx.recv_timeout(std::time::Duration::from_secs(12)) {
        Ok(ok) => ok && out.exists(),
        Err(_) => {
            unsafe { generator.cancelRequest(&request) };
            false
        }
    }
}

/// The command-line Quick Look tool, as a fallback.
#[cfg(target_os = "macos")]
fn qlmanage(path: &Path, out: &Path, size: u32) -> bool {
    let Some(tmp) = out.parent().map(|d| d.join(format!(".tmp-{}", std::process::id()))) else { return false };
    let tmp = tmp.join(out.file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_default());
    if fs::create_dir_all(&tmp).is_err() {
        return false;
    }
    let ok = std::process::Command::new("/usr/bin/qlmanage")
        .args(["-t", "-s", &size.to_string(), "-o"])
        .arg(&tmp)
        .arg(path)
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .status()
        .map(|s| s.success())
        .unwrap_or(false);
    let made = path.file_name().map(|n| tmp.join(format!("{}.png", n.to_string_lossy())));
    let moved = ok && made.map(|m| fs::rename(m, out).is_ok()).unwrap_or(false);
    let _ = fs::remove_dir_all(&tmp);
    moved
}

/// A thumbnail as a PNG data URL, or null when the file has no preview.
#[tauri::command]
pub async fn thumbnail(path: String, size: u32) -> Option<String> {
    tauri::async_runtime::spawn_blocking(move || {
        let p = Path::new(&path);
        if !previewable(p) {
            return None;
        }
        thumb_file(p, size.clamp(32, 1024)).and_then(|f| fs::read(f).ok()).map(|b| data_url(&b))
    })
    .await
    .ok()
    .flatten()
}

#[derive(Serialize)]
pub struct PeekFile {
    path: String,
    ext: String,
}

#[derive(Serialize, Default)]
pub struct Peek {
    /// Previews of pictures and videos inside, newest first.
    thumbs: Vec<String>,
    /// Other files inside (PDFs, Word documents...), shown with their type's icon; fills up to two in all.
    files: Vec<PeekFile>,
    /// Whether the folder has anything in it (only subfolders: paper sheets).
    items: bool,
}

/// What to show peeking out of each folder's icon, like Windows 11.
#[tauri::command]
pub async fn folder_peek(paths: Vec<String>) -> HashMap<String, Peek> {
    tauri::async_runtime::spawn_blocking(move || {
        paths.into_iter().map(|p| { let v = peek(Path::new(&p)); (p, v) }).collect()
    })
    .await
    .unwrap_or_default()
}

fn peek(dir: &Path) -> Peek {
    let Ok(rd) = fs::read_dir(dir) else { return Peek::default() };
    let mut items = false;
    let mut media: Vec<(std::time::SystemTime, PathBuf)> = Vec::new();
    let mut others: Vec<(std::time::SystemTime, PathBuf)> = Vec::new();
    for e in rd.flatten().take(400) {
        let name = e.file_name();
        if name.to_string_lossy().starts_with('.') {
            continue;
        }
        items = true;
        let path = e.path();
        if !e.file_type().map(|t| t.is_file()).unwrap_or(false) {
            continue;
        }
        let t = e.metadata().and_then(|m| m.modified()).unwrap_or(UNIX_EPOCH);
        if MEDIA_EXT.contains(&ext_of(&path).as_str()) { media.push((t, path)) } else { others.push((t, path)) }
    }
    media.sort_by(|a, b| b.0.cmp(&a.0));
    others.sort_by(|a, b| b.0.cmp(&a.0));
    let thumbs: Vec<String> = media
        .iter()
        .filter_map(|(_, p)| thumb_file(p, 160).and_then(|f| fs::read(f).ok()))
        .take(2)
        .map(|b| data_url(&b))
        .collect();
    let files = others
        .iter()
        .take(2 - thumbs.len())
        .map(|(_, p)| PeekFile { path: p.to_string_lossy().into_owned(), ext: ext_of(p) })
        .collect();
    Peek { thumbs, files, items }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn peeks_into_folders() {
        let dir = std::env::temp_dir().join(format!("pane-peek-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(dir.join("empty")).unwrap();
        fs::create_dir_all(dir.join("full")).unwrap();
        fs::write(dir.join("full/a.txt"), "hi").unwrap();
        fs::write(dir.join("full/.hidden"), "x").unwrap();
        fs::create_dir_all(dir.join("hiddenonly")).unwrap();
        fs::write(dir.join("hiddenonly/.DS_Store"), "x").unwrap();
        assert!(!peek(&dir.join("empty")).items);
        let full = peek(&dir.join("full"));
        assert!(full.items);
        assert_eq!(full.files.len(), 1);
        assert_eq!(full.files[0].ext, "txt");
        assert!(!peek(&dir.join("hiddenonly")).items);
        assert!(previewable(Path::new("/x/Movie.MP4")));
        assert!(!previewable(Path::new("/x/setup.dmg")));
        let _ = fs::remove_dir_all(&dir);
    }
}
