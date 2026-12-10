# Changelog

## Unreleased

- **Drag files out of Pane** into Finder, the Desktop, Mail, browsers and other apps. Files are copied; hold Cmd to move them instead
- **Applications** in the sidebar under This PC: drag a downloaded app onto it to install it. If the app is already there, Pane asks before replacing it and puts the old version in the Trash
- **Home** now sits under This PC in the sidebar and under Devices and drives on the This PC page
- **Real Mac icons**: apps show their own icon, and documents show the icon of the app that opens them (Word for .docx, Preview for .pdf, and so on). Folders keep the Windows-style yellow folder
- Dragging to a different drive copies instead of moving, like Finder (hold Cmd to move anyway)

## 0.3.0

- New **This PC** page, where Pane now opens: your main folders, and every drive with a usage bar and "free of" space, like Windows (the bar turns red when a drive is over 90% full)
- Drives that are plugged in, unlocked or mounted while Pane is open now appear within a few seconds
- **Eject** drives: right-click a drive (sidebar or This PC) or use the eject button next to it in the sidebar
- External, internal and network drives get different icons
- Address bar starts at This PC, and drives show by name (This PC › SanDisk › …)

## 0.2.0

- Search now looks in the current folder **and all its subfolders**, like Windows Explorer. Results appear as they're found, with a Folder column showing where each file is
- Wildcards in search: `*.dta`, `report_??.pdf`
- Right-click a search result → **Open file location**
- Icons and type names for research data files (Stata .dta/.do, R, SPSS, SAS, Parquet, Jupyter…)

## 0.1.0 — first release

- Windows 11 style window: tabs in the title bar, minimise / maximise / close on the right
- Back, Forward, Up, Refresh, breadcrumb address bar you can also type into
- Search box that filters the current folder
- Command bar: New folder / text document, Cut, Copy, Paste, Rename, Delete, Sort, View
- Navigation pane with Quick access folders, drives and Favourites (right-click a folder → Add to Favourites; reorder or remove from the sidebar)
- Open with: right-click a file to pick from suggested apps (with their icons) or choose any installed app
- Open in new tab for folders
- Drag and drop: move by dragging onto folders, the sidebar or the address bar (Option/Ctrl to copy); drop files in from Finder; drop folders on Favourites
- Thumbnails for photos, videos and PDFs, and a Details pane with a large preview (Alt+Shift+P)
- Undo with Cmd+Z / Ctrl+Z: puts moved files back, sends copies to the Trash, reverses renames and new items
- Progress window with time remaining and Cancel for big copies and moves
- Different icons for disk images (.dmg), archives (.zip), installers (.pkg), fonts, code files and more
- Details view (sortable, resizable columns) and Large icons view
- Right-click menus, Properties window, status bar
- Windows keyboard shortcuts (Enter, F2, Delete, Backspace, Ctrl+C/X/V, Ctrl+Shift+N, Ctrl+T…)
- Light and dark mode that follow macOS
