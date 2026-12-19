# Changelog

## 0.7.5

- **Smoother search results**: dropping a file back onto a search page no longer tries to move it to the top folder (and no longer asks Replace or skip). Like Windows, empty space in search results isn't a place to drop; folders in the results and the sidebar still are
- After moving, copying or deleting during a search, the results update in one step instead of emptying and filling up again

## 0.7.4

- **Menus always fit**: right-click menus, submenus and toolbar menus open above or beside the pointer when there isn't room below, and scroll when they're taller than the window, instead of being cut off
- **Lots of tabs**: tabs shrink to a readable size and then scroll (mouse wheel works too); the + button and window buttons stay visible, and the tab you're on is kept in view
- **Narrow windows**: toolbar buttons drop their labels instead of squashing their icons, and the address bar keeps the folder you're in visible
- Go to anything (Ctrl+K) and other windows fit short screens
- Right-click menus close when you click into another app
- Ctrl+` closes the terminal while you're typing in it; Space no longer scrolls the list when opening Quick Look
- If the window ever hits an unexpected problem, Pane shows a Reload button instead of a blank window

## 0.7.3

- **Tabs stay exactly as you left them**: coming back to a tab shows the same search results straight away (no new search), with the same items selected and the same scroll position
- Dragging a file and dropping it back no longer reloads the folder or restarts the search
- The blue drop outline no longer gets stuck around the file list after a drag; any click clears it
- After copying, moving or renaming during a search, the results update in place instead of flashing empty

## 0.7.2

- **Tabs keep their search**: switch to another tab and back, and your search, filters and selection are still there. Back and Forward bring them back too, like Windows Explorer
- Pane also checks for updates when you bring it back after an hour or more, since it now keeps running in the background

## 0.7.1

- Dragging files no longer outlines the whole folder they're already in. Only places you can actually drop on light up
- Dragging onto **Trash** in the sidebar now says "Move to Trash"

## 0.7.0

**Faster to get around**
- **Quick Look**: press Space to preview the selected files, like Finder. Press Space again to close it
- **Open Pane from anywhere** with ⌥E (change or turn it off in Options). Closing the window keeps Pane ready in the background, and it can start hidden when you log in
- **Go to anything (Ctrl+K / ⌘K)**: type to jump to a folder (favourites, recent folders, drives, folders here) or run any command. Typing a path like `~/Documents` goes straight there
- **Terminal panel** at the bottom (Ctrl+`) that follows the folder you're in

**Sharing and files**
- **Share ▸** AirDrop, Messages, Mail or any other share option, from the right-click menu
- **Send to ▸** Desktop (create shortcut), Compressed (zipped) folder, Mail recipient, Desktop, Documents or Downloads, like Windows
- **Trash in the sidebar**: drop files on it to delete them, open it to **Put back** items where they came from, and **Empty Trash**
- **Image ▸** rotate, flip, resize, convert HEIC to JPG or PNG (and back), and **remove location data** before you share a photo
- **PDF tools**: combine PDFs, turn pictures into one PDF, and split a PDF into pages

**Finding things**
- **Search filters** by kind, size and date (Filter button), and **search inside files** with Spotlight
- **Save searches** to the sidebar and open them again with one click
- **More columns in Details view**: Date created, Tags, Dimensions (pictures) and Length (videos and audio). Pick them in View → Columns
- **Tags**: the same coloured tags as Finder (right-click → Tags). Tags show as dots next to names, and the Tags section in the sidebar lists everything with a tag

**Tidying up**
- **Compare folders** in split view: see what's only on one side or newer on one side, and copy the newer files across
- **Organise this folder** (⋯ menu): sort a messy Downloads folder into Pictures, Documents, Installers and so on, or into one folder per month, with a preview first
- **Disk usage map**: What's taking up space now has a Map tab, a sunburst chart you can click into
- **Leftovers of deleted apps** (⋯ menu): find files left behind by apps you already removed, and move them to the Trash
- **Connect to server** (Ctrl+Shift+K): network drives (SMB, AFP, NFS), FTP and WebDAV, and SFTP if sshfs is installed

## 0.6.1

- **Update window**: when a new version is out, Pane shows what's new with **Update now**, **Later** and **Skip this version**, a progress bar while it downloads, and **Restart now** when it's ready. ⋯ → Check for updates shows the result in the same window
- Release notes on GitHub now list the version's changes from this changelog

## 0.6.0

- **Uninstall apps completely**: right-click an app → **Uninstall…**. Pane finds the files the app left in your Library (support files, caches, preferences, containers, saved state, logs, login items and helpers), shows their sizes, and moves the ones you tick to the Trash, so everything can be put back
- Deleting an app now opens the same window, so its leftovers don't pile up (Options → turn off "When I delete an app, also find the files it left behind")
- Untick the app itself to **reset** it instead: its settings and caches go, the app stays
- **Glass look**: Options → Appearance → Glass makes Pane see-through with your desktop blurred behind it, light or dark, with a slider from clear to solid
- **Light / Dark / Black / Match macOS** colours in Options. Black uses true black instead of grey, and with Glass it becomes a smoky see-through black
- Built-in macOS apps are protected, files found only by name are marked so you can check them, and items in the Mac's shared Library ask for your password

## 0.5.0

**Things Finder doesn't do**
- **Split view**: two folders side by side (Split button or Ctrl+\); drag between them to copy or move
- **Folder sizes** in Details view, worked out in the background (sortable by size)
- **Clear choices when names clash**: Replace, Replace if newer, Skip, Keep both, or decide item by item with sizes and dates. Folders with the same name are combined instead of wiped out; apps are replaced as a whole
- **Copy queue**: copies and moves wait their turn, can be paused and resumed, and one failed file no longer stops the rest
- **New ▸** Word document, Excel worksheet, PowerPoint presentation, text, Markdown and rich text files
- **Open in Terminal**, iTerm or VS Code from the right-click menu
- **Extract** .zip, .rar, .7z and .tar files (asks for the password if there is one), and **Compress to ZIP** with an optional password
- **Batch rename** with a live preview: replace text (with patterns), add text, number, or change case. Undo works too
- **Reopen your tabs** when Pane starts, and **reopen closed tabs** with Ctrl+Shift+T
- **Folder tree** in the sidebar: click the small arrow to see subfolders without leaving the folder you're in
- **Find duplicate files** and **What's taking up space** (⋯ menu)
- **.DS_Store control**: stop Finder making .DS_Store files on network and USB drives (Options), and **Remove Mac clutter files** from a drive (right-click it)
- **Text and code previews** with syntax colours in the Details pane

**Views and selection**
- **Extra large, Large, Medium and Small icons, List and Details** views; Cmd + scroll (or pinch) changes the size
- One view for every folder, or remember a view per folder (Options)
- **Drag to select**: press on an empty spot and drag a box over files. Cmd toggles, Shift adds
- Fixed icons looking cropped in Large icons view

**Updates**
- **Automatic updates** from GitHub Releases: Pane downloads new versions in the background and offers to restart (can be turned off in Options; ⋯ → Check for updates)

## 0.4.0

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
