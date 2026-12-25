//! Finder's right-click menu: Quick Actions ("Open in Pane", "Compress with Pane", "Extract with
//! Pane", "Encrypt with Pane") installed in ~/Library/Services. Each one writes the chosen paths
//! to a small request file and opens Pane, which picks the request up and does the work with its
//! own windows (passwords, progress, the Activity log).

use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager};

use super::err;

const ACTIONS: [(&str, &str); 4] = [
    ("open", "Open in Pane"),
    ("compress", "Compress with Pane"),
    ("extract", "Extract with Pane"),
    ("encrypt", "Encrypt with Pane"),
];
const BUNDLE_ID: &str = "io.github.sachinth19.pane";

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct FinderRequest {
    pub action: String,
    pub paths: Vec<String>,
}

static PENDING: Mutex<Vec<FinderRequest>> = Mutex::new(Vec::new());

pub(crate) fn requests_dir() -> Option<PathBuf> {
    dirs::cache_dir().map(|d| d.join("Pane").join("requests"))
}

fn services_dir() -> Option<PathBuf> {
    dirs::home_dir().map(|h| h.join("Library").join("Services"))
}

/// Reads one request file: "<time>-<pid>-<action>.txt" holding one path per line.
pub(crate) fn parse_request(name: &str, text: &str) -> Option<FinderRequest> {
    let stem = name.strip_suffix(".txt")?;
    let action = stem.rsplit('-').next()?;
    if !ACTIONS.iter().any(|(a, _)| *a == action) {
        return None;
    }
    let paths: Vec<String> = text
        .lines()
        .map(str::trim_end)
        .filter(|l| l.starts_with('/') && Path::new(l).exists())
        .map(str::to_string)
        .collect();
    (!paths.is_empty()).then(|| FinderRequest { action: action.into(), paths })
}

/// Picks up waiting requests, queues them for the window and tells it.
fn collect(app: &AppHandle) {
    let Some(dir) = requests_dir() else { return };
    let Ok(rd) = fs::read_dir(&dir) else { return };
    let mut got = Vec::new();
    for e in rd.flatten() {
        let name = e.file_name().to_string_lossy().to_string();
        if !name.ends_with(".txt") {
            continue;
        }
        let text = fs::read_to_string(e.path()).unwrap_or_default();
        let _ = fs::remove_file(e.path());
        if let Some(r) = parse_request(&name, &text) {
            got.push(r);
        }
    }
    if got.is_empty() {
        return;
    }
    PENDING.lock().map(|mut p| p.extend(got)).ok();
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.show();
        let _ = w.unminimize();
        let _ = w.set_focus();
    }
    let _ = app.emit("finder-request", ());
}

/// Watches the requests folder for as long as Pane runs.
pub fn start(app: AppHandle) {
    let Some(dir) = requests_dir() else { return };
    let _ = fs::create_dir_all(&dir);
    collect(&app);
    std::thread::spawn(move || {
        use notify::{RecursiveMode, Watcher};
        let (tx, rx) = std::sync::mpsc::channel();
        let Ok(mut w) = notify::recommended_watcher(tx) else { return };
        if w.watch(&dir, RecursiveMode::NonRecursive).is_err() {
            return;
        }
        while let Ok(ev) = rx.recv() {
            if ev.is_ok() {
                std::thread::sleep(std::time::Duration::from_millis(150));
                while rx.try_recv().is_ok() {}
                collect(&app);
            }
        }
    });
}

/// Requests from Finder that the window hasn't handled yet.
#[tauri::command]
pub fn take_finder_requests() -> Vec<FinderRequest> {
    PENDING.lock().map(|mut p| std::mem::take(&mut *p)).unwrap_or_default()
}

fn script(action: &str) -> String {
    format!(
        r#"REQ="$HOME/Library/Caches/Pane/requests"
mkdir -p "$REQ"
F="$REQ/$(date +%s)-$$-{action}"
printf '%s\n' "$@" > "$F.part" && mv "$F.part" "$F.txt"
open -b {BUNDLE_ID}"#
    )
}

fn esc(s: &str) -> String {
    s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;")
}

fn info_plist(title: &str) -> String {
    format!(
        r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>NSServices</key>
	<array>
		<dict>
			<key>NSMenuItem</key>
			<dict>
				<key>default</key>
				<string>{title}</string>
			</dict>
			<key>NSMessage</key>
			<string>runWorkflowAsService</string>
			<key>NSRequiredContext</key>
			<dict>
				<key>NSApplicationIdentifier</key>
				<string>com.apple.finder</string>
			</dict>
			<key>NSSendFileTypes</key>
			<array>
				<string>public.item</string>
			</array>
		</dict>
	</array>
</dict>
</plist>
"#,
        title = esc(title)
    )
}

fn document_wflow(command: &str) -> String {
    format!(
        r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>AMApplicationBuild</key>
	<string>523</string>
	<key>AMApplicationVersion</key>
	<string>2.10</string>
	<key>AMDocumentVersion</key>
	<string>2</string>
	<key>actions</key>
	<array>
		<dict>
			<key>action</key>
			<dict>
				<key>AMAccepts</key>
				<dict>
					<key>Container</key>
					<string>List</string>
					<key>Optional</key>
					<true/>
					<key>Types</key>
					<array>
						<string>com.apple.cocoa.string</string>
					</array>
				</dict>
				<key>AMActionVersion</key>
				<string>2.0.3</string>
				<key>AMApplication</key>
				<array>
					<string>Automator</string>
				</array>
				<key>AMParameterProperties</key>
				<dict>
					<key>COMMAND_STRING</key>
					<dict/>
					<key>CheckedForUserDefaultShell</key>
					<dict/>
					<key>inputMethod</key>
					<dict/>
					<key>shell</key>
					<dict/>
					<key>source</key>
					<dict/>
				</dict>
				<key>AMProvides</key>
				<dict>
					<key>Container</key>
					<string>List</string>
					<key>Types</key>
					<array>
						<string>com.apple.cocoa.string</string>
					</array>
				</dict>
				<key>ActionBundlePath</key>
				<string>/System/Library/Automator/Run Shell Script.action</string>
				<key>ActionName</key>
				<string>Run Shell Script</string>
				<key>ActionParameters</key>
				<dict>
					<key>COMMAND_STRING</key>
					<string>{command}</string>
					<key>CheckedForUserDefaultShell</key>
					<true/>
					<key>inputMethod</key>
					<integer>1</integer>
					<key>shell</key>
					<string>/bin/bash</string>
					<key>source</key>
					<string></string>
				</dict>
				<key>BundleIdentifier</key>
				<string>com.apple.RunShellScript</string>
				<key>CFBundleVersion</key>
				<string>2.0.3</string>
				<key>CanShowSelectedItemsWhenRun</key>
				<false/>
				<key>CanShowWhenRun</key>
				<true/>
				<key>Category</key>
				<array>
					<string>AMCategoryUtilities</string>
				</array>
				<key>Class Name</key>
				<string>RunShellScriptAction</string>
				<key>InputUUID</key>
				<string>6F2A8C1E-2B6D-4C11-9E51-3F7A0D9B1A01</string>
				<key>Keywords</key>
				<array>
					<string>Shell</string>
					<string>Script</string>
				</array>
				<key>OutputUUID</key>
				<string>6F2A8C1E-2B6D-4C11-9E51-3F7A0D9B1A02</string>
				<key>UUID</key>
				<string>6F2A8C1E-2B6D-4C11-9E51-3F7A0D9B1A03</string>
				<key>UnlocalizedApplications</key>
				<array>
					<string>Automator</string>
				</array>
				<key>isViewVisible</key>
				<integer>1</integer>
			</dict>
			<key>isViewVisible</key>
			<integer>1</integer>
		</dict>
	</array>
	<key>connectors</key>
	<dict/>
	<key>workflowMetaData</key>
	<dict>
		<key>applicationBundleID</key>
		<string>com.apple.finder</string>
		<key>serviceInputTypeIdentifier</key>
		<string>com.apple.Automator.fileSystemObject</string>
		<key>serviceOutputTypeIdentifier</key>
		<string>com.apple.Automator.nothing</string>
		<key>serviceProcessesInput</key>
		<integer>0</integer>
		<key>workflowTypeIdentifier</key>
		<string>com.apple.Automator.servicesMenu</string>
	</dict>
</dict>
</plist>
"#,
        command = esc(command)
    )
}

pub(crate) fn write_actions(services: &Path) -> std::io::Result<()> {
    for (action, title) in ACTIONS {
        let c = services.join(format!("{title}.workflow")).join("Contents");
        fs::create_dir_all(&c)?;
        fs::write(c.join("Info.plist"), info_plist(title))?;
        fs::write(c.join("document.wflow"), document_wflow(&script(action)))?;
    }
    Ok(())
}

/// Whether Pane's Quick Actions are in Finder's right-click menu.
#[tauri::command]
pub fn finder_actions_installed() -> bool {
    services_dir().is_some_and(|d| ACTIONS.iter().all(|(_, t)| d.join(format!("{t}.workflow")).exists()))
}

/// Adds Pane's Quick Actions to Finder's right-click menu, or takes them away (to the Trash).
#[tauri::command]
pub fn set_finder_actions(on: bool) -> Result<(), String> {
    let dir = services_dir().ok_or("No home folder")?;
    if on {
        write_actions(&dir).map_err(err)?;
    } else {
        for (_, t) in ACTIONS {
            let p = dir.join(format!("{t}.workflow"));
            if p.exists() {
                trash::delete(&p).map_err(err)?;
            }
        }
    }
    // ask macOS to re-read the Services menu now rather than at the next log-in
    let _ = std::process::Command::new("/System/Library/CoreServices/pbs").arg("-update").output();
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn requests_and_workflows() {
        let tmp = std::env::temp_dir();
        let t = tmp.to_string_lossy().to_string();
        let r = parse_request("1700000000-42-compress.txt", &format!("{t}\n/nope/missing\nrelative/path\n")).unwrap();
        assert_eq!((r.action.as_str(), r.paths.clone()), ("compress", vec![t.clone()]));
        assert!(parse_request("1-2-delete.txt", &t).is_none(), "only known actions");
        assert!(parse_request("1-2-open.txt", "/definitely/not/here\n").is_none());
        assert!(parse_request("1-2-open.part", &t).is_none(), "half-written files wait");

        let d = tmp.join(format!("pane-services-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        write_actions(&d).unwrap();
        let w = fs::read_to_string(d.join("Encrypt with Pane.workflow/Contents/document.wflow")).unwrap();
        assert!(w.contains("-encrypt&quot;") && w.contains("open -b io.github.sachinth19.pane") && w.contains("&quot;$@&quot;"));
        let i = fs::read_to_string(d.join("Open in Pane.workflow/Contents/Info.plist")).unwrap();
        assert!(i.contains("<string>Open in Pane</string>") && i.contains("runWorkflowAsService"));
        // both files are valid property lists
        for (_, title) in ACTIONS {
            for f in ["Info.plist", "document.wflow"] {
                plist::Value::from_file(d.join(format!("{title}.workflow/Contents/{f}"))).unwrap_or_else(|e| panic!("{title}/{f}: {e}"));
            }
        }
        let _ = fs::remove_dir_all(&d);
    }
}
