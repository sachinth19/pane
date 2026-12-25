//! Custom actions: the user's own shell commands on the right-click menu (like Dolphin's service
//! menus or Path Finder's scripts). Selected paths are never pasted into the command text: the
//! placeholders become shell variables and the paths go in as arguments, so a file named
//! `$(rm -rf ~)` is just a name.

use std::path::Path;
use std::process::{Command, Stdio};

const MAX_OUT: usize = 64 * 1024;

/// %f -> each file in turn ("$1"), %F -> all files ("$@"), %d -> the folder, %n -> the file's name.
pub(crate) fn script(cmd: &str) -> (String, bool) {
    let per_file = cmd.contains("%f") || cmd.contains("%n");
    let s = cmd
        .replace("%F", "\"$@\"")
        .replace("%f", "\"$1\"")
        .replace("%n", "\"${1:t}\"")
        .replace("%d", "\"$PANE_DIR\"");
    (s, per_file)
}

#[derive(serde::Serialize)]
pub struct ActionResult {
    ok: bool,
    output: String,
}

fn run_one(script: &str, dir: &str, args: &[String]) -> Result<(bool, String), String> {
    let out = Command::new("/bin/zsh")
        .arg("-l")
        .arg("-c")
        .arg(script)
        .arg("pane-action")
        .args(args)
        .current_dir(if Path::new(dir).is_dir() { dir } else { "/" })
        .env("PANE_DIR", dir)
        .stdin(Stdio::null())
        .output()
        .map_err(|e| format!("Couldn't start the shell: {e}"))?;
    let mut text = String::from_utf8_lossy(&out.stdout).into_owned();
    let err = String::from_utf8_lossy(&out.stderr);
    if !err.trim().is_empty() {
        if !text.is_empty() && !text.ends_with('\n') { text.push('\n'); }
        text.push_str(&err);
    }
    Ok((out.status.success(), text))
}

pub(crate) fn run_now(command: &str, dir: &str, paths: &[String]) -> Result<ActionResult, String> {
    if command.trim().is_empty() { return Err("This action has no command.".into()); }
    let (s, per_file) = script(command);
    let mut ok = true;
    let mut output = String::new();
    let runs: Vec<Vec<String>> = if per_file && !paths.is_empty() { paths.iter().map(|p| vec![p.clone()]).collect() } else { vec![paths.to_vec()] };
    for args in runs {
        let (good, text) = run_one(&s, dir, &args)?;
        ok &= good;
        output.push_str(&text);
        if output.len() > MAX_OUT { output.truncate(MAX_OUT); output.push_str("\n…"); break; }
    }
    Ok(ActionResult { ok, output })
}

#[tauri::command]
pub async fn run_custom_action(command: String, dir: String, paths: Vec<String>) -> Result<ActionResult, String> {
    tauri::async_runtime::spawn_blocking(move || run_now(&command, &dir, &paths))
        .await
        .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn placeholders_become_arguments() {
        assert_eq!(script("open -a Preview %F").0, "open -a Preview \"$@\"");
        assert!(script("cp %f %d/copy").1);
        if !Path::new("/bin/zsh").exists() { return; }
        let dir = std::env::temp_dir().join(format!("pane-actions-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let evil = dir.join("$(touch pwned) a.txt");
        std::fs::write(&evil, "x").unwrap();
        let d = dir.to_string_lossy().to_string();
        let r = run_now("echo %n; wc -c < %f", &d, &[evil.to_string_lossy().to_string()]).unwrap();
        assert!(r.ok, "{}", r.output);
        assert!(r.output.contains("$(touch pwned) a.txt"));
        assert!(!dir.join("pwned").exists());
        let r = run_now("printf '%s|' %F; echo; pwd", &d, &["a b".into(), "c".into()]).unwrap();
        assert!(r.output.starts_with("a b|c|"), "{}", r.output);
        assert!(!run_now("exit 3", &d, &[]).unwrap().ok);
        std::fs::remove_dir_all(&dir).ok();
    }
}
