<p align="center"><img src="docs/icon.png" width="128" height="128" alt="Pane icon"></p>

<h1 align="center">Pane for Mac</h1>

<p align="center"><a href="https://sachinth19.github.io/pane/"><b>Website</b></a> · <a href="../../releases/latest"><b>Download</b></a> · <a href="https://sachinth19.github.io/pane/privacy.html">Privacy</a> · <a href="https://sachinth19.github.io/pane/terms.html">Terms</a></p>

<p align="center"><a href="CONTRIBUTING.md"><img src="https://img.shields.io/badge/contributions-welcome-3d8bff" alt="Contributions welcome"></a> <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-lightgrey" alt="MIT license"></a></p>

**A file manager for macOS that looks and works like Windows 11 File Explorer.**

Moved from Windows to a Mac and miss Explorer? Enter to open, F2 to rename, Ctrl+X / Ctrl+V
to move files, Backspace to go back, a real address bar. Pane gives you all of that back.

![Pane in light, dark and glass themes: Details pane with tags, the disk usage map, the right-click menu with Send to, and Go to anything](docs/screenshot.jpg)

<p align="center"><sub>Light, dark and glass themes · Details pane and Finder tags · Disk usage map · Right-click → Send to · Go to anything (Ctrl+K)</sub></p>

## Download

Get the latest `.dmg` from the [**Releases**](../../releases/latest) page.
It's one app that runs on both Apple Silicon (M1/M2/M3/M4) and Intel Macs, macOS 11 or newer.

1. Open the `.dmg` and drag **Pane** into **Applications**.
2. Open it once using the steps below.

### Opening Pane for the first time

Pane is free and open source, but it isn't signed with a paid Apple Developer ID yet,
so macOS will say it "can't be opened" or that Apple "can't check it for malicious software".
To open it anyway:

1. Double-click **Pane** in Applications and click **Done** / **OK** on the warning.
2. Open **System Settings → Privacy & Security**, scroll down, and click **Open Anyway** next to the Pane message.
3. Confirm with your password. After this, Pane opens normally.

If macOS instead says the app "is damaged", run this once in Terminal, then open it again:

```bash
xattr -cr /Applications/Pane.app
```

### Allowing access to your folders

The first time you open Desktop, Documents, Downloads or an external drive, macOS asks
whether Pane may access it. Click **Allow**. To allow everything at once, add Pane under
**System Settings → Privacy & Security → Full Disk Access**.

## Features

### Things Finder doesn't do

- **Split view**: two folders side by side; drag between them
- **Folder sizes** in Details view, sortable
- **Clear conflict choices**: Replace, Replace if newer, Skip, Keep both, or item by item; same-name folders are combined, never wiped
- **Copy queue** with pause and resume; one failed file doesn't stop the rest
- **New ▸** Word, Excel, PowerPoint, text, Markdown and rich text files
- **Open in Terminal**, iTerm or VS Code
- **Extract** .zip, .rar, .7z and .tar files; **Compress to ZIP** with an optional password
- **Batch rename** with a live preview
- **Reopen tabs** at launch and **reopen closed tabs** (Ctrl+Shift+T)
- **Folder tree** in the sidebar
- **Uninstall apps completely**, leftover files and all (or reset an app)
- **Find duplicate files** and **What's taking up space**
- **Stop .DS_Store files** on network and USB drives, and remove them from a drive
- **Text and code previews** with syntax colours
- **Glass look**: see-through window with your desktop blurred behind it
- **Automatic updates**
- **Previews** of pictures, videos and documents, and **folders that show what's inside** (like Windows 11)
- **Quick Look** with Space, **open Pane from anywhere** with ⌥E, and **Go to anything** with Ctrl+K
- **Terminal panel** that follows the folder you're in
- **Share ▸** (AirDrop, Messages, Mail) and Windows-style **Send to ▸**
- **Trash** in the sidebar with **Put back**
- **Image tools**: rotate, resize, HEIC to JPG/PNG, remove location data
- **PDF tools**: combine, pictures to PDF, split pages
- **Search filters**, search inside files, and **saved searches**
- **Finder tags** with colour dots, and extra Details columns (date created, tags, dimensions, length)
- **Compare folders** and copy the newer files across
- **Organise** a messy folder by type or by month
- **Disk usage map** and **leftovers of deleted apps**
- **Connect to server**: SMB, AFP, NFS, FTP, WebDAV, SFTP
- **Live auto-refresh**, **verified moves** between drives and an **activity log** of every change
- **Custom keyboard shortcuts**, with optional Commander keys (F3–F8)
- **Cloud drives** in the sidebar, **flat view** of all subfolders, and **pattern rename**
- **Sync folders**, **browse inside archives** (zip, 7z, RAR, tar, ISO), a built-in **viewer and editor** (F3/F4), **file compare**, **checksums**, and **split/join**

### Everything else

- Windows 11 window: tabs in the title bar, minimise / maximise / close on the right
- Back, Forward, Up and Refresh; clickable breadcrumb address bar (click the empty part to type a path)
- Search the current folder and all its subfolders (wildcards like `*.dta` work); right-click a result → Open file location
- Command bar: New, Cut, Copy, Paste, Rename, Delete, Sort, View
- A **This PC** start page with your folders and drives, showing free space like Windows; **Eject** drives from the sidebar or This PC
- Navigation pane with Quick access folders, Home, Applications, drives and your own **Favourites** (right-click a folder → Add to Favourites)
- **Open with** in the right-click menu: the apps macOS suggests for a file, or **Choose another app**
- **Drag and drop**: drag files onto folders, the sidebar or the address bar to move them (hold Option or Ctrl to copy); drop files in from Finder to copy them; drop a folder on **Favourites** to pin it; drag files out to Finder, Mail or any other app; drop a downloaded app on **Applications** to install it
- **Thumbnails** for photos, videos and PDFs in Large icons view, and a **Details pane** (Details button or Alt+Shift+P) with a big preview
- **Undo** (Cmd+Z / Ctrl+Z) for moves, copies, renames and new items
- **Progress window** with time remaining and Cancel for large copies and moves
- Distinct icons for disk images, archives, installers, fonts, code and more
- Extra large, Large, Medium and Small icons, List and Details views (Cmd + scroll to change); drag a box to select
- Right-click menus, Properties window, status bar with item counts and sizes
- Follows macOS light / dark mode
- Delete moves items to the Trash, so they can be recovered

## Keyboard shortcuts

| Keys | Action |
|---|---|
| Enter | Open |
| F2 (or a slow second click) | Rename |
| Delete, or Cmd+Backspace | Move to Trash |
| Backspace / Alt+← | Back |
| Alt+→ | Forward |
| Alt+↑ | Up one folder |
| Ctrl+C / Ctrl+X / Ctrl+V | Copy / Cut / Paste files |
| Ctrl+Z (or Cmd+Z) | Undo the last move, copy, rename or new item |
| Ctrl+A | Select all |
| Ctrl+Shift+N | New folder |
| Ctrl+Shift+C | Copy as path |
| Ctrl+T / Ctrl+W | New tab / Close tab |
| Ctrl+Shift+T | Reopen the last closed tab |
| Ctrl+\\ | Split view on / off |
| Cmd + scroll, or pinch | Bigger / smaller icons |
| Ctrl+L or Alt+D | Type in the address bar |
| Ctrl+F or Ctrl+E | Search |
| F5 | Refresh |
| Alt+Enter | Properties |
| Alt+Shift+P | Show / hide the Details pane |
| Arrows, Shift+Arrows, Home, End | Move / extend selection |
| Type a letter | Jump to an item starting with it |
| Space | Quick Look |
| Ctrl+K | Go to anything: folders and commands |
| Ctrl+Shift+K | Connect to server |
| Ctrl+` | Show / hide the terminal |
| ⌥E (anywhere) | Open Pane (change it in Options) |
| Ctrl+B | Flat view: files from all subfolders |
| Ctrl+Tab | Next tab |

Cmd works in place of Ctrl too, except Cmd+W, which macOS uses to close the window.

## Build from source

You need the Xcode Command Line Tools (`xcode-select --install`), [Rust](https://rustup.rs) and [Node.js](https://nodejs.org) (LTS).

```bash
npm install
npm run tauri dev      # run with live reload
TAURI_SIGNING_PRIVATE_KEY=~/.tauri/pane.key npm run tauri build    # Pane.app and a .dmg in src-tauri/target/release/bundle/
```

`npm run dev` opens just the interface in a browser at http://localhost:1420 with sample files. Good for UI work, and you don't need Rust for it.

### Project layout

```
src/                     React front end (Fluent UI)
  App.tsx                state, navigation, actions, keyboard handling
  components/            TitleBar, AddressRow, CommandBar, Sidebar, FileView, StatusBar, ContextMenu, PropertiesDialog
  api.ts                 calls into Rust (+ sample data for browser preview)
  styles.css             the Windows 11 look (light + dark colours at the top)
src-tauri/
  src/lib.rs             file operations: list, open, copy, move, trash, rename, new, properties
  src/extras.rs          folder sizes, new Office files, archives, batch rename, duplicate finder, .DS_Store
  src/drag_out.rs        dragging files out to other apps (macOS)
  tauri.conf.json        app name, version, window and bundle settings
.github/workflows/       release build
```

## Making a release

Releases are made automatically by GitHub Actions when changes are merged into `main`.

1. On a branch, update the version number in **three** places: `package.json`, `src-tauri/tauri.conf.json` and `src-tauri/Cargo.toml`, and add notes to `CHANGELOG.md`.
2. Open a pull request. The **CI** check builds the app to make sure nothing is broken.
3. Merge it into `main`. The **Release** workflow sees the new version, builds the universal `.dmg` (about 10–15 minutes) and publishes **Pane vX.Y.Z** on the Releases page.

Merges that don't change the version don't create a release. You can also start a release by hand from **Actions → Release → Run workflow**.

### Automatic updates (one-time setup)

Pane updates itself from this repo's Releases. Updates are signed, so a copy of Pane only installs
versions made with your key:

1. Run `npm run setup-updater`. It makes a signing key in `~/.tauri/pane.key` (keep it safe and backed up;
   never commit it), adds its public half to `src-tauri/tauri.conf.json`, and copies the private key to your
   clipboard.
2. Add it on GitHub under **Settings → Secrets and variables → Actions → New repository secret**, named
   `TAURI_SIGNING_PRIVATE_KEY`. Releases built by GitHub are then signed and include `latest.json`.

To build a release on your own Mac instead, run `npm run release-mac`. It puts the `.dmg`, `Pane.app.tar.gz`
and `latest.json` in `release/vX.Y.Z/`; create the release with tag `vX.Y.Z` and upload all three.

## Roadmap

- Translucent Mica-style background
- Tags and colour labels
- Right-click menu in split view's right side

## Contributing

Contributions are welcome: bug reports, ideas, documentation and code. Read the
[contributing guide](CONTRIBUTING.md) to get set up, then look for issues labelled
[`good first issue`](../../labels/good%20first%20issue). Please follow the [Code of Conduct](CODE_OF_CONDUCT.md),
and report security problems privately as described in [SECURITY.md](SECURITY.md).

## Credits

- Made by **Sachin** ([sachinth19](https://github.com/sachinth19))
- Built with [Tauri](https://tauri.app), [React](https://react.dev) and [Fluent UI React](https://react.fluentui.dev)
- Icons: [Fluent UI System Icons](https://github.com/microsoft/fluentui-system-icons) (MIT)
- Font: [Selawik](https://github.com/microsoft/Selawik) (SIL Open Font License 1.1, see `src/fonts/Selawik-LICENSE.txt`)

Pane is an independent project. It is not affiliated with or endorsed by Microsoft or Apple.
Windows is a trademark of Microsoft Corporation.

## Privacy and terms

Pane collects no data: no accounts, no analytics, no tracking. It only goes online to check this repository for updates.
Read the [Privacy Policy](https://sachinth19.github.io/pane/privacy.html) and the [Terms of Service](https://sachinth19.github.io/pane/terms.html).

## License

[MIT](LICENSE)
