//! Finder tags (the coloured dots), read and written the same way Finder stores them, so
//! tags set in Pane show up in Finder and Spotlight and the other way round.

use serde::{Deserialize, Serialize};
use std::path::Path;
use std::process::Command;

use super::{err, to_entry, Entry};

/// The extended attribute where macOS keeps a file's tags.
#[cfg(target_os = "macos")]
const TAG_ATTR: &str = "com.apple.metadata:_kMDItemUserTags";

/// One tag: its name and Finder's colour number
/// (0 none, 1 grey, 2 green, 3 purple, 4 blue, 5 yellow, 6 red, 7 orange).
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Tag {
    pub name: String,
    pub color: u8,
}

/// Finder stores each tag as "Name\nColour" in a binary property list.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub(crate) fn decode_tags(bytes: &[u8]) -> Vec<Tag> {
    let Ok(list) = plist::from_bytes::<Vec<String>>(bytes) else { return Vec::new() };
    list.into_iter()
        .filter(|s| !s.is_empty())
        .map(|s| match s.rsplit_once('\n') {
            Some((name, c)) => Tag { name: name.to_string(), color: c.trim().parse().unwrap_or(0).min(7) },
            None => Tag { color: default_color(&s), name: s },
        })
        .collect()
}

#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub(crate) fn encode_tags(tags: &[Tag]) -> Vec<u8> {
    let list: Vec<String> = tags.iter().map(|t| format!("{}\n{}", t.name, t.color)).collect();
    let mut out = Vec::new();
    let _ = plist::to_writer_binary(&mut out, &list);
    out
}

/// The standard tags carry their colour in their name.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn default_color(name: &str) -> u8 {
    match name.to_lowercase().as_str() {
        "gray" | "grey" => 1,
        "green" => 2,
        "purple" => 3,
        "blue" => 4,
        "yellow" => 5,
        "red" => 6,
        "orange" => 7,
        _ => 0,
    }
}

#[cfg(target_os = "macos")]
fn c_path(p: &Path) -> Option<std::ffi::CString> {
    use std::os::unix::ffi::OsStrExt;
    std::ffi::CString::new(p.as_os_str().as_bytes()).ok()
}

/// A file's tags (empty when it has none, or off macOS).
pub fn read_tags(path: &Path) -> Vec<Tag> {
    #[cfg(target_os = "macos")]
    {
        let (Some(p), Ok(name)) = (c_path(path), std::ffi::CString::new(TAG_ATTR)) else { return Vec::new() };
        // SAFETY: valid C strings; a null buffer asks for the size first.
        unsafe {
            let size = libc::getxattr(p.as_ptr(), name.as_ptr(), std::ptr::null_mut(), 0, 0, 0);
            if size <= 0 {
                return Vec::new();
            }
            let mut buf = vec![0u8; size as usize];
            let got = libc::getxattr(p.as_ptr(), name.as_ptr(), buf.as_mut_ptr() as *mut libc::c_void, buf.len(), 0, 0);
            if got <= 0 {
                return Vec::new();
            }
            buf.truncate(got as usize);
            return decode_tags(&buf);
        }
    }
    #[allow(unreachable_code)]
    {
        let _ = path;
        Vec::new()
    }
}

#[cfg(target_os = "macos")]
fn write_tags(path: &Path, tags: &[Tag]) -> Result<(), String> {
    let p = c_path(path).ok_or("Bad path")?;
    let name = std::ffi::CString::new(TAG_ATTR).map_err(err)?;
    // SAFETY: valid C strings and buffer.
    let r = unsafe {
        if tags.is_empty() {
            let r = libc::removexattr(p.as_ptr(), name.as_ptr(), 0);
            if r != 0 && std::io::Error::last_os_error().raw_os_error() == Some(libc::ENOATTR) { 0 } else { r }
        } else {
            let data = encode_tags(tags);
            libc::setxattr(p.as_ptr(), name.as_ptr(), data.as_ptr() as *const libc::c_void, data.len(), 0, 0)
        }
    };
    if r == 0 { Ok(()) } else { Err(format!("Couldn't tag {}: {}", path.display(), std::io::Error::last_os_error())) }
}

/// Adds or removes one tag on each item. `on`: add (true) or remove (false).
#[tauri::command]
pub fn set_tag(paths: Vec<String>, tag: Tag, on: bool) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        for p in &paths {
            let path = Path::new(p);
            let mut tags = read_tags(path);
            tags.retain(|t| !t.name.eq_ignore_ascii_case(&tag.name));
            if on {
                tags.push(tag.clone());
            }
            write_tags(path, &tags)?;
        }
        return Ok(());
    }
    #[allow(unreachable_code)]
    {
        let _ = (paths, tag, on);
        Err("Tags only work on macOS.".into())
    }
}

/// Every file with this tag in your home folder and drives, found with Spotlight.
#[tauri::command]
pub async fn tagged_files(name: String) -> Result<Vec<Entry>, String> {
    let q = format!("kMDItemUserTags == '{}'", name.replace('\\', "\\\\").replace('\'', "\\'"));
    let out = Command::new("/usr/bin/mdfind").arg(q).output().map_err(err)?;
    Ok(String::from_utf8_lossy(&out.stdout)
        .lines()
        .take(5000)
        .filter_map(|l| to_entry(Path::new(l)))
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn round_trip() {
        let tags = vec![Tag { name: "Red".into(), color: 6 }, Tag { name: "Thesis".into(), color: 0 }];
        let bytes = encode_tags(&tags);
        assert_eq!(decode_tags(&bytes), tags);
        // Older files can have a plain name without the colour number.
        let plain = encode_tags(&[]);
        assert!(decode_tags(&plain).is_empty());
        let mut raw = Vec::new();
        plist::to_writer_binary(&mut raw, &vec!["Blue".to_string()]).unwrap();
        assert_eq!(decode_tags(&raw), vec![Tag { name: "Blue".into(), color: 4 }]);
    }
}
