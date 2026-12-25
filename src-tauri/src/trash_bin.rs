//! The Trash: where each item came from (for Put back), putting items back, and emptying it.
//!
//! Finder records an item's original folder and name in the Trash's hidden .DS_Store file
//! ("ptbL" and "ptbN" records); `read_ds_store` reads that file's format.

use serde::Serialize;
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

use super::{err, numbered_name};

fn be32(b: &[u8], at: usize) -> Option<u32> {
    b.get(at..at + 4).map(|s| u32::from_be_bytes([s[0], s[1], s[2], s[3]]))
}

fn utf16be(b: &[u8], at: usize, units: usize) -> Option<String> {
    let bytes = b.get(at..at + units * 2)?;
    let v: Vec<u16> = bytes.chunks(2).map(|c| u16::from_be_bytes([c[0], c[1]])).collect();
    Some(String::from_utf16_lossy(&v))
}

/// A string value from a .DS_Store record: (file name, record code, value).
type DsRecord = (String, String, Option<String>);

/// Reads every record of a .DS_Store file. Only text ("ustr") values are kept; the others
/// are skipped over.
pub(crate) fn read_ds_store(b: &[u8]) -> Option<Vec<DsRecord>> {
    if b.get(4..8)? != b"Bud1" {
        return None;
    }
    let root = be32(b, 8)? as usize + 4;
    let block_count = be32(b, root)? as usize;
    let addrs: Vec<u32> = (0..block_count).map(|i| be32(b, root + 8 + i * 4)).collect::<Option<_>>()?;
    // The address table is padded to a multiple of 256 entries.
    let mut at = root + 8 + block_count.div_ceil(256).max(1) * 256 * 4;
    let dir_count = be32(b, at)? as usize;
    at += 4;
    let mut dsdb = None;
    for _ in 0..dir_count {
        let len = *b.get(at)? as usize;
        let name = b.get(at + 1..at + 1 + len)?;
        let id = be32(b, at + 1 + len)?;
        at += 1 + len + 4;
        if name == b"DSDB" {
            dsdb = Some(id);
        }
    }
    let block = |id: u32| -> Option<usize> { addrs.get(id as usize).map(|a| (*a & !0x1f) as usize + 4) };
    let master = block(dsdb?)?;
    let root_node = be32(b, master)?;
    let mut out = Vec::new();
    let mut guard = 0;
    read_node(b, root_node, &block, &mut out, &mut guard)?;
    Some(out)
}

fn read_node(b: &[u8], id: u32, block: &dyn Fn(u32) -> Option<usize>, out: &mut Vec<DsRecord>, guard: &mut u32) -> Option<()> {
    *guard += 1;
    if *guard > 100_000 {
        return None; // a broken file must not loop forever
    }
    let start = block(id)?;
    let next = be32(b, start)?;
    let count = be32(b, start + 4)? as usize;
    let mut at = start + 8;
    for _ in 0..count {
        if next != 0 {
            let child = be32(b, at)?;
            at += 4;
            read_node(b, child, block, out, guard)?;
        }
        at = read_record(b, at, out)?;
    }
    if next != 0 {
        read_node(b, next, block, out, guard)?;
    }
    Some(())
}

fn read_record(b: &[u8], mut at: usize, out: &mut Vec<DsRecord>) -> Option<usize> {
    let units = be32(b, at)? as usize;
    let name = utf16be(b, at + 4, units)?;
    at += 4 + units * 2;
    let code = String::from_utf8_lossy(b.get(at..at + 4)?).to_string();
    let kind = b.get(at + 4..at + 8)?;
    at += 8;
    let mut value = None;
    match kind {
        b"long" | b"shor" | b"type" => at += 4,
        b"bool" => at += 1,
        b"comp" | b"dutc" => at += 8,
        b"blob" => at += 4 + be32(b, at)? as usize,
        b"ustr" => {
            let n = be32(b, at)? as usize;
            value = utf16be(b, at + 4, n);
            at += 4 + n * 2;
        }
        _ => return None,
    }
    out.push((name, code, value));
    Some(at)
}

fn trash_dir() -> Option<PathBuf> {
    dirs::home_dir().map(|h| h.join(".Trash"))
}

/// Original location of each item in the Trash, by its name there.
fn origins() -> HashMap<String, String> {
    let mut map: HashMap<String, (Option<String>, Option<String>)> = HashMap::new();
    let Some(t) = trash_dir() else { return HashMap::new() };
    let Ok(bytes) = fs::read(t.join(".DS_Store")) else { return HashMap::new() };
    for (name, code, value) in read_ds_store(&bytes).unwrap_or_default() {
        let e = map.entry(name).or_default();
        match code.as_str() {
            "ptbL" => e.0 = value,
            "ptbN" => e.1 = value,
            _ => {}
        }
    }
    map.into_iter()
        .filter_map(|(name, (folder, orig_name))| {
            let folder = folder?;
            let folder = if folder.starts_with('/') { folder } else { format!("/{folder}") };
            Some((name.clone(), Path::new(&folder).join(orig_name.unwrap_or(name)).to_string_lossy().to_string()))
        })
        .collect()
}

#[derive(Serialize)]
pub struct TrashInfo {
    path: String,
    /// Item name in the Trash -> where it came from.
    origins: HashMap<String, String>,
}

/// Where the Trash is and where its items came from.
#[tauri::command]
pub fn trash_info() -> Result<TrashInfo, String> {
    let t = trash_dir().ok_or("No home folder")?;
    Ok(TrashInfo { path: t.to_string_lossy().to_string(), origins: origins() })
}

/// Puts items back where they came from. Returns (item, reason) for any that couldn't go back.
#[tauri::command]
pub fn put_back(paths: Vec<String>) -> Result<Vec<(String, String)>, String> {
    let map = origins();
    let mut failed = Vec::new();
    for p in paths {
        let src = PathBuf::from(&p);
        let name = src.file_name().unwrap_or_default().to_string_lossy().to_string();
        let Some(orig) = map.get(&name) else {
            failed.push((p, "Finder didn't record where this came from. Drag it out of the Trash instead.".into()));
            continue;
        };
        let orig = PathBuf::from(orig);
        let parent = orig.parent().unwrap_or(Path::new("/")).to_path_buf();
        if let Err(e) = fs::create_dir_all(&parent) {
            failed.push((p, e.to_string()));
            continue;
        }
        // Something new is there now: put it back next to it instead of over it.
        let target = if fs::symlink_metadata(&orig).is_ok() {
            let n = orig.file_name().unwrap_or_default().to_string_lossy().to_string();
            let (stem, ext) = match n.rfind('.') {
                Some(i) if i > 0 && !src.is_dir() => (n[..i].to_string(), n[i..].to_string()),
                _ => (n, String::new()),
            };
            numbered_name(&parent, &stem, &ext)
        } else {
            orig
        };
        if let Err(e) = fs::rename(&src, &target) {
            failed.push((p, e.to_string()));
        }
    }
    Ok(failed)
}

/// Empties the Trash through Finder (which also empties the Trash on other drives). If Finder
/// can't be asked, the items in your Trash are removed directly.
#[tauri::command]
pub async fn empty_trash() -> Result<(), String> {
    let ok = Command::new("/usr/bin/osascript")
        .args(["-e", "tell application \"Finder\" to empty trash"])
        .output()
        .map(|o| o.status.success())
        .unwrap_or(false);
    if ok {
        return Ok(());
    }
    let t = trash_dir().ok_or("No home folder")?;
    for e in fs::read_dir(&t).map_err(err)?.flatten() {
        let p = e.path();
        let _ = if p.is_dir() && !p.is_symlink() { fs::remove_dir_all(&p) } else { fs::remove_file(&p) };
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Builds a tiny .DS_Store with one leaf node, the way Finder lays it out.
    fn sample() -> Vec<u8> {
        let rec = |name: &str, code: &[u8; 4], val: &str| {
            let mut r = Vec::new();
            let n: Vec<u16> = name.encode_utf16().collect();
            r.extend((n.len() as u32).to_be_bytes());
            n.iter().for_each(|u| r.extend(u.to_be_bytes()));
            r.extend(code);
            r.extend(b"ustr");
            let v: Vec<u16> = val.encode_utf16().collect();
            r.extend((v.len() as u32).to_be_bytes());
            v.iter().for_each(|u| r.extend(u.to_be_bytes()));
            r
        };
        let mut node = Vec::new();
        node.extend(0u32.to_be_bytes()); // leaf
        node.extend(3u32.to_be_bytes());
        node.extend(rec("Report.pdf", b"ptbL", "Users/me/Documents/"));
        node.extend(rec("Report.pdf", b"ptbN", "Report.pdf"));
        node.extend(rec("x", b"Iloc", "ignored"));
        // blocks: 0 = root info, 1 = DSDB master, 2 = node; each at a 32-byte aligned offset
        let mut file = vec![0u8; 4096];
        file[0..4].copy_from_slice(&1u32.to_be_bytes());
        file[4..8].copy_from_slice(b"Bud1");
        let (root_off, master_off, node_off) = (0x400usize, 0x900usize, 0xA00usize);
        file[8..12].copy_from_slice(&(root_off as u32).to_be_bytes());
        let mut root = Vec::new();
        root.extend(3u32.to_be_bytes());
        root.extend(0u32.to_be_bytes());
        for (off, log2) in [(root_off, 11u32), (master_off, 5), (node_off, 11)] {
            root.extend(((off as u32) | log2).to_be_bytes());
        }
        root.resize(8 + 256 * 4, 0);
        root.extend(1u32.to_be_bytes());
        root.push(4);
        root.extend(b"DSDB");
        root.extend(1u32.to_be_bytes());
        file[root_off + 4..root_off + 4 + root.len()].copy_from_slice(&root);
        let mut master = Vec::new();
        master.extend(2u32.to_be_bytes());
        master.extend([0u8; 16]);
        file[master_off + 4..master_off + 4 + master.len()].copy_from_slice(&master);
        file.resize(node_off + 4 + node.len() + 16, 0);
        file[node_off + 4..node_off + 4 + node.len()].copy_from_slice(&node);
        file
    }

    #[test]
    fn reads_put_back_records() {
        let recs = read_ds_store(&sample()).expect("parses");
        assert_eq!(recs.len(), 3);
        assert!(recs.contains(&("Report.pdf".into(), "ptbL".into(), Some("Users/me/Documents/".into()))));
        assert!(recs.contains(&("Report.pdf".into(), "ptbN".into(), Some("Report.pdf".into()))));
        assert!(read_ds_store(b"not a ds store file at all").is_none());
    }
}
