# Changelog

## Unreleased

- More than one window: right-click Pane in the Dock and choose New Window, press Ctrl/⌘+N, use ⋯ > New window, or right-click a folder and choose Open in new window. Each window has its own tabs, searches and copies
- The full screen button now puts Pane in real macOS full screen, in its own Space (Ctrl+⌘+F or F11). Option-click it to just fill the screen
- Zooming (double-click the tab bar) and going full screen now use the smooth macOS animations

## 1.1.0

Search
- Filters: `kind:pdf`, `size:>100mb`, `date:lastweek`, `ext:`, `tag:`, `in:` and `content:`
- `|` for OR, `-` for NOT, "exact phrases", wildcards and `/regex/`
- Suggestions while you type, and your recent searches when the box is empty
- Matches are highlighted; content searches show the matching line
- Skips node_modules, .git and cache folders (you can turn this off in Options)

Views
- Column view, with a preview of the selected file
- Gallery view: all photos and videos under a folder, grouped by month
- Group by date, type, size, name or folder (in the Sort menu)
- Filter bar: Ctrl/⌘+I filters the current folder by name
- Recents in the sidebar, under Quick access
- Black is the default theme again. Glass is still in Options.

Archives and encryption
- Encrypt / Decrypt any files or folders with AES-256 and an optional password hint
- Password-protected zips now use AES-256 and can include a hint
- Drag files out of a zip or RAR straight into Finder or other apps
- Open archives inside archives, split archives (.zip.001, .z01) and many more formats (jar, apk, cbz/cbr, deb, rpm, cab, pkg, tar.zst...)
- Extract single .gz, .xz and .bz2 files
- Test archive, to check a file for damage
- Add files to an open zip by dropping or pasting, and delete items from it

Other
- Folder rules: tidy folders automatically while Pane is open (for example, move PDFs from Downloads to Documents), with a preview
- Drop Stack: collect files from different folders, then copy or move them all at once
- Custom actions: your own shell commands in the right-click menu (Options > Custom actions)
- Finder right-click menu: Open, Compress, Extract and Encrypt with Pane (turn it on in Options)

## 1.0.0

The first release of Pane for Mac: a file manager that looks and works like Windows 11 File Explorer.

- **Explorer you know**: tabs in the title bar, a real address bar, Back / Forward / Up, the command bar, This PC with your drives, Enter to open, F2 to rename, Ctrl+X / Ctrl+V to move, Backspace to go back, and Undo
- **Views**: Extra large, Large, Medium and Small icons with previews of pictures, videos and documents, folders that show what's inside, List and Details with folder sizes, and a Details pane
- **Split view** with drag and drop between two folders, a **copy queue** with pause and resume, clear conflict choices, and moves between drives that are verified before originals are removed
- **Tools Finder doesn't have**: browse inside zip, 7z, RAR, tar and ISO files; sync and compare folders; a viewer, editor and file compare; checksums; split and join; batch rename with patterns; duplicate finder and disk usage map; a full app uninstaller; image and PDF tools; a terminal panel
- **Everyday comfort**: Quick Look with Space, Go to anything with Ctrl+K, open Pane from anywhere with ⌥E, Finder tags, cloud drives in the sidebar, live refresh, an activity log, custom keyboard shortcuts with optional Commander keys, and a full Properties window
- **Looks**: black glass with your desktop frosted behind, plus light, dark and black themes
- **Automatic updates**, signed, from this repository's Releases
