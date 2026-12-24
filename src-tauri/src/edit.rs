//! The built-in viewer (F3) and editor (F4): read a text file for editing, save it back safely,
//! read raw bytes for the hex view, and tell whether two files are identical.

use base64::Engine;
use serde::Serialize;
use std::fs;
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

const MAX_EDIT: u64 = 8 << 20;

fn modified_ms(p: &Path) -> u64 {
    fs::metadata(p).and_then(|m| m.modified()).ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map(|d| d.as_millis() as u64).unwrap_or(0)
}

#[derive(Serialize, Debug)]
pub struct EditFile {
    text: String,
    /// The file's modified time when read, so saving can tell if something else changed it.
    modified: u64,
    size: u64,
}

/// A text file for the editor. Refuses binary, non-UTF-8 or very large files rather than
/// risk damaging them on save.
#[tauri::command]
pub fn read_for_edit(path: String) -> Result<EditFile, String> {
    let p = Path::new(&path);
    let size = fs::metadata(p).map_err(|e| e.to_string())?.len();
    if size > MAX_EDIT {
        return Err(format!("__too_big__ This file is {} MB; the editor opens files up to 8 MB.", size >> 20));
    }
    let bytes = fs::read(p).map_err(|e| e.to_string())?;
    if bytes.iter().take(8000).any(|&b| b == 0) {
        return Err("__binary__ This isn't a text file.".into());
    }
    let text = String::from_utf8(bytes).map_err(|_| "__encoding__ This file isn't UTF-8 text, so it can't be edited safely here.".to_string())?;
    Ok(EditFile { text, modified: modified_ms(p), size })
}

/// Saves text to a file: written to a temporary file next to it, then swapped in, so a crash
/// or full disk never leaves half a file. If the file changed on disk since it was opened
/// (`expected_modified`), nothing is written and the error starts with "__changed__".
#[tauri::command]
pub fn write_text(path: String, text: String, expected_modified: Option<u64>) -> Result<u64, String> {
    let p = PathBuf::from(&path);
    if let Some(exp) = expected_modified {
        let now = modified_ms(&p);
        if now != 0 && now.abs_diff(exp) > 1 {
            return Err("__changed__ The file was changed by something else since you opened it.".into());
        }
    }
    let dir = p.parent().ok_or("No folder")?;
    let tmp = dir.join(format!(".{}.pane-save", p.file_name().unwrap_or_default().to_string_lossy()));
    {
        let mut f = fs::File::create(&tmp).map_err(|e| e.to_string())?;
        f.write_all(text.as_bytes()).map_err(|e| e.to_string())?;
        f.sync_all().map_err(|e| e.to_string())?;
    }
    // keep the original's permissions
    if let Ok(m) = fs::metadata(&p) {
        let _ = fs::set_permissions(&tmp, m.permissions());
    }
    fs::rename(&tmp, &p).map_err(|e| {
        let _ = fs::remove_file(&tmp);
        e.to_string()
    })?;
    Ok(modified_ms(&p))
}

#[derive(Serialize)]
pub struct Bytes {
    /// base64
    data: String,
    size: u64,
}

/// Raw bytes for the hex view.
#[tauri::command]
pub fn read_bytes(path: String, offset: u64, len: u64) -> Result<Bytes, String> {
    let mut f = fs::File::open(&path).map_err(|e| e.to_string())?;
    let size = f.metadata().map(|m| m.len()).unwrap_or(0);
    f.seek(SeekFrom::Start(offset.min(size))).map_err(|e| e.to_string())?;
    let mut buf = vec![0u8; len.min(4 << 20).min(size.saturating_sub(offset)) as usize];
    f.read_exact(&mut buf).map_err(|e| e.to_string())?;
    Ok(Bytes { data: base64::engine::general_purpose::STANDARD.encode(&buf), size })
}

/// Are two files identical, byte for byte?
#[tauri::command]
pub async fn files_identical(a: String, b: String) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || crate::same_file(Path::new(&a), Path::new(&b)).map_err(|e| e.to_string()))
        .await
        .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn saves_safely_and_spots_outside_changes() {
        let dir = std::env::temp_dir().join(format!("pane-edit-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let f = dir.join("notes.txt");
        fs::write(&f, "hello").unwrap();
        let s = f.to_string_lossy().to_string();
        let opened = read_for_edit(s.clone()).unwrap();
        assert_eq!(opened.text, "hello");
        let m2 = write_text(s.clone(), "hello world".into(), Some(opened.modified)).unwrap();
        assert_eq!(fs::read_to_string(&f).unwrap(), "hello world");
        assert!(!dir.join(".notes.txt.pane-save").exists());
        // someone else changes it: saving with the old time is refused
        std::thread::sleep(std::time::Duration::from_millis(20));
        fs::write(&f, "changed elsewhere").unwrap();
        let later = std::time::SystemTime::now() + std::time::Duration::from_secs(5);
        fs::File::options().write(true).open(&f).unwrap().set_modified(later).unwrap();
        let err = write_text(s.clone(), "mine".into(), Some(m2)).unwrap_err();
        assert!(err.starts_with("__changed__"));
        assert_eq!(fs::read_to_string(&f).unwrap(), "changed elsewhere");
        fs::write(dir.join("bin"), [0u8, 1, 2]).unwrap();
        assert!(read_for_edit(dir.join("bin").to_string_lossy().to_string()).unwrap_err().starts_with("__binary__"));
        fs::write(dir.join("latin1"), [0x63u8, 0x61, 0x66, 0xe9]).unwrap();
        assert!(read_for_edit(dir.join("latin1").to_string_lossy().to_string()).unwrap_err().starts_with("__encoding__"));
        let b = read_bytes(s, 0, 4).unwrap();
        assert_eq!(b.size, 17);
        let _ = fs::remove_dir_all(&dir);
    }
}
