//! Checksums (make and verify), and splitting big files into parts and joining them back,
//! like Double Commander's File > Calculate checksum / Split / Combine.

use md5::Md5;
use serde::Serialize;
use sha1::Sha1;
use sha2::{Digest, Sha256, Sha512};
use std::collections::HashMap;
use std::fs::{self, File};
use std::io::{self, BufRead, BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::time::Instant;
use tauri::{AppHandle, Emitter, Runtime};

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

#[derive(Serialize, Clone)]
struct Progress {
    path: String,
    done: u64,
    total: u64,
}

/// Reads the file once and feeds every requested algorithm.
fn hash_file(path: &Path, algos: &[String], mut tick: impl FnMut(u64, u64)) -> io::Result<HashMap<String, String>> {
    let total = fs::metadata(path)?.len();
    let mut f = File::open(path)?;
    let (mut md5, mut sha1, mut sha256, mut sha512) = (Md5::new(), Sha1::new(), Sha256::new(), Sha512::new());
    let want = |a: &str| algos.iter().any(|x| x == a);
    let (w_md5, w_sha1, w_sha256, w_sha512) = (want("md5"), want("sha1"), want("sha256"), want("sha512"));
    let mut buf = vec![0u8; 1 << 20];
    let mut done = 0u64;
    loop {
        let n = f.read(&mut buf)?;
        if n == 0 {
            break;
        }
        let chunk = &buf[..n];
        if w_md5 { md5.update(chunk) }
        if w_sha1 { sha1.update(chunk) }
        if w_sha256 { sha256.update(chunk) }
        if w_sha512 { sha512.update(chunk) }
        done += n as u64;
        tick(done, total);
    }
    let mut out = HashMap::new();
    if w_md5 { out.insert("md5".into(), hex(&md5.finalize())); }
    if w_sha1 { out.insert("sha1".into(), hex(&sha1.finalize())); }
    if w_sha256 { out.insert("sha256".into(), hex(&sha256.finalize())); }
    if w_sha512 { out.insert("sha512".into(), hex(&sha512.finalize())); }
    Ok(out)
}

fn ticker<R: Runtime>(app: &AppHandle<R>, path: &Path) -> impl FnMut(u64, u64) {
    let app = app.clone();
    let p = path.to_string_lossy().to_string();
    let mut last = Instant::now();
    move |done, total| {
        if last.elapsed().as_millis() >= 150 || done == total {
            last = Instant::now();
            let _ = app.emit("checks-progress", Progress { path: p.clone(), done, total });
        }
    }
}

/// Checksums of a file: algos from "md5", "sha1", "sha256", "sha512".
#[tauri::command]
pub async fn checksums<R: Runtime>(app: AppHandle<R>, path: String, algos: Vec<String>) -> Result<HashMap<String, String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let p = PathBuf::from(&path);
        hash_file(&p, &algos, ticker(&app, &p)).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

fn algo_for(checksum_file: &Path, hash_len: usize) -> Option<&'static str> {
    let ext = checksum_file.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase();
    match (ext.as_str(), hash_len) {
        ("md5", _) | (_, 32) => Some("md5"),
        ("sha1", _) | (_, 40) => Some("sha1"),
        ("sha256", _) | (_, 64) => Some("sha256"),
        ("sha512", _) | (_, 128) => Some("sha512"),
        _ => None,
    }
}

/// One line of a checksum file: GNU ("hash  name" or "hash *name") or BSD ("SHA256 (name) = hash").
fn parse_line(line: &str) -> Option<(String, String)> {
    let line = line.trim_end_matches(['\r', '\n']);
    if line.trim().is_empty() || line.starts_with('#') {
        return None;
    }
    if let Some(open) = line.find(" (") {
        if let Some(close) = line.rfind(") = ") {
            let name = &line[open + 2..close];
            let hash = line[close + 4..].trim();
            return Some((hash.to_ascii_lowercase(), name.to_string()));
        }
    }
    let (hash, rest) = line.split_once(char::is_whitespace)?;
    let name = rest.trim_start().trim_start_matches('*');
    if hash.chars().all(|c| c.is_ascii_hexdigit()) && !name.is_empty() {
        Some((hash.to_ascii_lowercase(), name.to_string()))
    } else {
        None
    }
}

#[derive(Serialize)]
pub struct VerifyRow {
    name: String,
    /// "ok", "bad", "missing" or "error"
    status: &'static str,
    expected: String,
    actual: Option<String>,
}

/// Checks every file listed in a .md5 / .sha1 / .sha256 / .sha512 file.
#[tauri::command]
pub async fn verify_checksums<R: Runtime>(app: AppHandle<R>, path: String) -> Result<Vec<VerifyRow>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let list = PathBuf::from(&path);
        let dir = list.parent().map(Path::to_path_buf).unwrap_or_default();
        let f = File::open(&list).map_err(|e| e.to_string())?;
        let mut rows = Vec::new();
        for line in BufReader::new(f).lines().map_while(Result::ok) {
            let Some((expected, name)) = parse_line(&line) else { continue };
            let Some(algo) = algo_for(&list, expected.len()) else { continue };
            let target = dir.join(&name);
            if !target.is_file() {
                rows.push(VerifyRow { name, status: "missing", expected, actual: None });
                continue;
            }
            match hash_file(&target, &[algo.to_string()], ticker(&app, &target)) {
                Ok(h) => {
                    let actual = h.get(algo).cloned().unwrap_or_default();
                    rows.push(VerifyRow { status: if actual == expected { "ok" } else { "bad" }, name, expected, actual: Some(actual) });
                }
                Err(e) => rows.push(VerifyRow { name, status: "error", expected, actual: Some(e.to_string()) }),
            }
        }
        if rows.is_empty() {
            return Err("No checksums found in this file.".into());
        }
        Ok(rows)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Saves a checksum file: "file.ext.sha256" for one file, "checksums.sha256" for several.
#[tauri::command]
pub async fn save_checksums<R: Runtime>(app: AppHandle<R>, paths: Vec<String>, algo: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let first = PathBuf::from(paths.first().ok_or("Nothing selected")?);
        let dir = first.parent().map(Path::to_path_buf).unwrap_or_default();
        let out = if paths.len() == 1 {
            dir.join(format!("{}.{algo}", first.file_name().unwrap_or_default().to_string_lossy()))
        } else {
            crate::numbered_name(&dir, "checksums", &format!(".{algo}"))
        };
        let mut text = String::new();
        for p in &paths {
            let p = PathBuf::from(p);
            if !p.is_file() {
                continue;
            }
            let h = hash_file(&p, std::slice::from_ref(&algo), ticker(&app, &p)).map_err(|e| e.to_string())?;
            let name = p.strip_prefix(&dir).unwrap_or(&p).to_string_lossy().to_string();
            text.push_str(&format!("{}  {}\n", h.get(&algo).cloned().unwrap_or_default(), name));
        }
        fs::write(&out, text).map_err(|e| e.to_string())?;
        Ok(out.to_string_lossy().to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Splits a file into parts of `part_size` bytes: "name.001", "name.002"... next to it.
#[tauri::command]
pub async fn split_file<R: Runtime>(app: AppHandle<R>, path: String, part_size: u64) -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(move || split(&PathBuf::from(&path), part_size, ticker(&app, Path::new(&path))).map_err(|e| e.to_string()))
        .await
        .map_err(|e| e.to_string())?
}

fn split(src: &Path, part_size: u64, mut tick: impl FnMut(u64, u64)) -> io::Result<Vec<String>> {
    if part_size < 1024 {
        return Err(io::Error::other("Parts must be at least 1 KB."));
    }
    let total = fs::metadata(src)?.len();
    let parts = total.div_ceil(part_size).max(1);
    if parts > 999 {
        return Err(io::Error::other(format!("That would make {parts} parts; the most is 999. Choose a bigger part size.")));
    }
    let name = src.file_name().unwrap_or_default().to_string_lossy().to_string();
    let dir = src.parent().unwrap_or(Path::new("."));
    let mut input = File::open(src)?;
    let mut buf = vec![0u8; 1 << 20];
    let mut made = Vec::new();
    let mut done = 0u64;
    for i in 1..=parts {
        let part = dir.join(format!("{name}.{i:03}"));
        if part.exists() {
            return Err(io::Error::other(format!("{} already exists.", part.display())));
        }
        let mut out = File::create(&part)?;
        made.push(part.to_string_lossy().to_string());
        let mut left = part_size.min(total - done);
        while left > 0 {
            let want = left.min(buf.len() as u64) as usize;
            let n = input.read(&mut buf[..want])?;
            if n == 0 {
                break;
            }
            out.write_all(&buf[..n])?;
            left -= n as u64;
            done += n as u64;
            tick(done, total);
        }
        out.sync_all()?;
    }
    Ok(made)
}

/// Joins "name.001", "name.002"... back into "name" (or "name (joined)" if that exists).
#[tauri::command]
pub async fn join_parts<R: Runtime>(app: AppHandle<R>, path: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || join(&PathBuf::from(&path), ticker(&app, Path::new(&path))).map_err(|e| e.to_string()))
        .await
        .map_err(|e| e.to_string())?
}

fn join(first: &Path, mut tick: impl FnMut(u64, u64)) -> io::Result<String> {
    let name = first.file_name().unwrap_or_default().to_string_lossy().to_string();
    let base = name.strip_suffix(".001").ok_or_else(|| io::Error::other("Pick the first part (its name ends in .001)."))?;
    let dir = first.parent().unwrap_or(Path::new("."));
    let mut parts = Vec::new();
    for i in 1..=999 {
        let p = dir.join(format!("{base}.{i:03}"));
        if !p.is_file() {
            break;
        }
        parts.push(p);
    }
    let total: u64 = parts.iter().filter_map(|p| fs::metadata(p).ok()).map(|m| m.len()).sum();
    let mut out_path = dir.join(base);
    if out_path.exists() {
        let (stem, ext) = match base.rsplit_once('.') {
            Some((s, e)) => (s.to_string(), format!(".{e}")),
            None => (base.to_string(), String::new()),
        };
        out_path = crate::numbered_name(dir, &format!("{stem} (joined)"), &ext);
    }
    let mut out = File::create(&out_path)?;
    let mut buf = vec![0u8; 1 << 20];
    let mut done = 0u64;
    for p in &parts {
        let mut f = File::open(p)?;
        loop {
            let n = f.read(&mut buf)?;
            if n == 0 {
                break;
            }
            out.write_all(&buf[..n])?;
            done += n as u64;
            tick(done, total);
        }
    }
    out.sync_all()?;
    if fs::metadata(&out_path)?.len() != total {
        return Err(io::Error::other("The joined file came out the wrong size; the parts may be damaged."));
    }
    Ok(out_path.to_string_lossy().to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn checksums_match_known_values() {
        let dir = std::env::temp_dir().join(format!("pane-sums-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let f = dir.join("abc.txt");
        fs::write(&f, b"abc").unwrap();
        let algos: Vec<String> = ["md5", "sha1", "sha256"].iter().map(|s| s.to_string()).collect();
        let h = hash_file(&f, &algos, |_, _| {}).unwrap();
        assert_eq!(h["md5"], "900150983cd24fb0d6963f7d28e17f72");
        assert_eq!(h["sha1"], "a9993e364706816aba3e25717850c26c9cd0d89d");
        assert_eq!(h["sha256"], "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
        assert_eq!(parse_line("ba78  abc.txt"), Some(("ba78".into(), "abc.txt".into())));
        assert_eq!(parse_line("ba78 *abc.txt"), Some(("ba78".into(), "abc.txt".into())));
        assert_eq!(parse_line("SHA256 (my file.txt) = BA78"), Some(("ba78".into(), "my file.txt".into())));
        assert_eq!(parse_line("# comment"), None);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn splits_and_joins_back() {
        let dir = std::env::temp_dir().join(format!("pane-split-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let src = dir.join("big.bin");
        let data: Vec<u8> = (0..10_000u32).map(|i| (i * 7 % 251) as u8).collect();
        fs::write(&src, &data).unwrap();
        let parts = split(&src, 3000, |_, _| {}).unwrap();
        assert_eq!(parts.len(), 4);
        assert!(parts[0].ends_with("big.bin.001") && parts[3].ends_with("big.bin.004"));
        assert_eq!(fs::metadata(&parts[3]).unwrap().len(), 1000);
        let joined = join(Path::new(&parts[0]), |_, _| {}).unwrap();
        assert!(joined.ends_with("big (joined).bin"), "{joined}");
        assert_eq!(fs::read(&joined).unwrap(), data);
        assert!(split(&src, 10, |_, _| {}).is_err());
        let _ = fs::remove_dir_all(&dir);
    }
}
