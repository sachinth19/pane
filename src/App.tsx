import { useCallback, useEffect, useMemo, useRef, useState, lazy, Suspense } from "react";
import {
  Dialog, DialogSurface, DialogBody, DialogTitle, DialogContent, DialogActions, Button,
} from "@fluentui/react-components";
import { api, cachedIcon, cachedTypeIcon, getIcon, inTauri, isMainWindow, startSearch, FLAT_QUERY } from "./api";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { listen } from "@tauri-apps/api/event";
import type { AppInfo, ArcItem, CloudPlace, ConflictChoice, Entry, ImageOp, Location, MediaInfo, NewFileKind, Rule, RuleHit, Tag, Volume } from "./api";
import type { Clipboard, Group, SortKey, Tab, ViewMode } from "./types";
import { useSettings, folderView, saveFolderView, loadTabs, saveTabs, addRecent, loadRecent, loadSaved, storeSaved, NO_FILTERS } from "./settings";
import type { SavedSearch, SearchFilters, ExtraColumn } from "./settings";
import { register as registerShortcut, unregister as unregisterShortcut } from "@tauri-apps/plugin-global-shortcut";
import { getAllWindows, getCurrentWindow } from "@tauri-apps/api/window";
import { CommandPalette } from "./components/CommandPalette";
import type { PaletteAction } from "./components/CommandPalette";
import { TerminalPanel } from "./components/TerminalPanel";
import { CompareDialog } from "./components/CompareDialog";
import { OrganiseDialog } from "./components/OrganiseDialog";
import { ConnectDialog } from "./components/ConnectDialog";
import { OrphansDialog } from "./components/OrphansDialog";
import { ActivityLog } from "./components/ActivityLog";
import type { ViewerJob } from "./components/FileViewer";
// The editor and compare windows are big (CodeMirror); they load the first time they're opened.
const FileViewer = lazy(() => import("./components/FileViewer").then((m) => ({ default: m.FileViewer })));
const DiffDialog = lazy(() => import("./components/DiffDialog").then((m) => ({ default: m.DiffDialog })));
import { ChecksumDialog } from "./components/ChecksumDialog";
import type { ChecksumJob } from "./components/ChecksumDialog";
import { actionFits } from "./components/ActionsEditor";
import QuickFilter, { quickMatcher } from "./components/QuickFilter";
import { FilterBar, passes, filtersActive } from "./components/FilterBar";
import { TAG_COLORS } from "./components/ContextMenu";
import { actionFor, keyLabel, setKeymap } from "./keymap";
import type { ActionId } from "./keymap";
import type { SendTo } from "./components/ContextMenu";
import { useUpdater } from "./updater";
import { baseName, parentOf, typeLabel, THIS_PC, setBootName, TAG_PREFIX, RECENTS, isVirtual, cleanPath, ARCH_PREFIX, archParts, archPath, isBrowsableArchive, setArchiveAlias } from "./format";
import { TitleBar, toggleFullscreen } from "./components/TitleBar";
import { AddressRow } from "./components/AddressRow";
import type { AddressRowHandle } from "./components/AddressRow";
import { CommandBar } from "./components/CommandBar";
import { Sidebar } from "./components/Sidebar";
import { FileView } from "./components/FileView";
import { StatusBar } from "./components/StatusBar";
import { ContextMenu } from "./components/ContextMenu";
import type { ContextMenuState } from "./components/ContextMenu";
import { PropertiesDialog } from "./components/PropertiesDialog";
import { OpenWithDialog } from "./components/OpenWithDialog";
import { DetailsPane } from "./components/DetailsPane";
import { ThisPCView } from "./components/ThisPCView";
import { TransferDialog } from "./components/TransferDialog";
import { FileIcon } from "./fileIcons";
import { UpdateDialog } from "./components/UpdateDialog";
import { ConflictDialog } from "./components/ConflictDialog";
import type { ConflictAsk } from "./components/ConflictDialog";
import { OptionsDialog } from "./components/OptionsDialog";
import { BatchRenameDialog } from "./components/BatchRenameDialog";
import { ScanDialog } from "./components/ScanDialog";
import type { ScanMode } from "./components/ScanDialog";
import { PromptDialog } from "./components/PromptDialog";
import { SecureZipDialog } from "./components/SecureZipDialog";
import { DropStack } from "./components/DropStack";
import { rememberSearch, highlightWords } from "./searchQuery";
import { RulesDialog } from "./components/RulesDialog";
import { record as logRecord } from "./oplog";
import type { SecureZipAsk, SecureZipResult } from "./components/SecureZipDialog";
import type { PromptAsk } from "./components/PromptDialog";
import { SplitPane } from "./components/SplitPane";
import { UninstallDialog } from "./components/UninstallDialog";

let nextTabId = 1;

// Favourites are remembered between launches.
const FAV_KEY = "pane.favorites";
const DETAILS_KEY = "pane.detailsPane";
const SPLIT_KEY = "pane.splitPath";
const loadFlag = (k: string) => { try { return localStorage.getItem(k) === "1"; } catch { return false; } };
const saveFlag = (k: string, v: boolean) => { try { localStorage.setItem(k, v ? "1" : "0"); } catch { /* ignore */ } };

/** Things Ctrl+Z / Cmd+Z can undo. */
type UndoOp =
  | { kind: "move"; pairs: [string, string][] }
  | { kind: "copy"; created: string[] }
  | { kind: "rename"; from: string; to: string }
  | { kind: "create"; path: string; folder: boolean }
  | { kind: "renames"; pairs: [string, string][] };
const undoLabel = (op: UndoOp) =>
  op.kind === "move" ? "Undo Move" : op.kind === "copy" ? "Undo Copy" : op.kind === "rename" || op.kind === "renames" ? "Undo Rename" : "Undo New";

/** A copy or move waiting in the queue. */
interface Job { paths: string[]; dest: string; move: boolean; policy?: Record<string, ConflictChoice> }
const jobLabel = (j: Job) =>
  `${j.move ? "Move" : "Copy"} ${j.paths.length === 1 ? baseName(j.paths[0]) : `${j.paths.length} items`} to ${baseName(j.dest)}`;

// ---------- inside archives ----------
const archCache = new Map<string, ArcItem[]>();
/** Passwords typed for encrypted archives this session (never saved). */
const archPw = new Map<string, string>();
/** Each archive item's stored name, for extracting (keyed by its virtual path). */
const archRaw = new Map<string, string>();
async function archiveEntries(path: string): Promise<Entry[]> {
  const a = archParts(path)!;
  let items = archCache.get(a.archive);
  if (!items) {
    try { items = await api.archiveList(a.archive, archPw.get(a.archive)); }
    catch (e) {
      if (/^__(wrong_)?password__/.test(String(e))) throw "This archive is password-protected. Open it from its folder to type the password.";
      throw e;
    }
    archCache.set(a.archive, items);
  }
  const prefix = a.inner ? a.inner + "/" : "";
  return items
    .filter((it) => it.inner.startsWith(prefix) && !it.inner.slice(prefix.length).includes("/") && it.inner.length > prefix.length)
    .map((it) => {
      const name = it.inner.slice(prefix.length);
      const vp = archPath(a.archive, it.inner);
      archRaw.set(vp, it.raw);
      const dot = name.lastIndexOf(".");
      return { name, path: vp, is_dir: it.is_dir, size: it.size, modified: it.modified, created: null,
        extension: !it.is_dir && dot > 0 ? name.slice(dot + 1).toLowerCase() : "", hidden: name.startsWith("."), readonly: true } as Entry;
    });
}
/** Runs an archive step with the archive's password; `withPw` can ask for one when it's needed. */
type PwRunner = <T>(archive: string, run: (pw?: string) => Promise<T>) => Promise<T | null>;
const noPrompt: PwRunner = (archive, run) => run(archPw.get(archive));
/** Extracts archive items to a temporary folder; returns the real paths there. */
async function extractArchiveItems(paths: string[], withPw: PwRunner = noPrompt): Promise<string[]> {
  const byArchive = new Map<string, string[]>();
  for (const p of paths) {
    const a = archParts(p);
    if (!a) continue;
    byArchive.set(a.archive, [...(byArchive.get(a.archive) ?? []), archRaw.get(p) ?? a.inner]);
  }
  const out: string[] = [];
  for (const [archive, raws] of byArchive) {
    const got = await withPw(archive, (pw) => api.archiveExtract(archive, raws, pw));
    if (got == null) throw "__cancelled__";
    out.push(...got);
  }
  return out;
}

const searchKey = (q: string, path: string, hidden: boolean, contents: boolean) => `${path}\u0000${q}\u0000${hidden}\u0000${contents}`;
const IMAGE_EXT = new Set("jpg jpeg png heic heif tiff tif gif bmp webp".split(" "));
/** Which Group by section an item belongs in, and where that section goes. */
function groupOf(e: Entry, by: string, now: number, sizeOf: (e: Entry) => number, folderOf: (e: Entry) => string): { key: string; label: string; order: number } {
  switch (by) {
    case "date": case "month": {
      const t = e.modified ?? 0;
      const d = new Date(now); d.setHours(0, 0, 0, 0);
      const day0 = d.getTime();
      if (by === "month") {
        const m = new Date(t);
        return { key: `m${m.getFullYear()}-${m.getMonth()}`, label: m.toLocaleDateString(undefined, { month: "long", year: "numeric" }), order: -(m.getFullYear() * 12 + m.getMonth()) };
      }
      const week0 = day0 - ((d.getDay() + 6) % 7) * 86_400_000;
      const month0 = new Date(d.getFullYear(), d.getMonth(), 1).getTime();
      const year0 = new Date(d.getFullYear(), 0, 1).getTime();
      const steps: [number, string][] = [[day0, "Today"], [day0 - 86_400_000, "Yesterday"], [week0, "Earlier this week"], [week0 - 7 * 86_400_000, "Last week"],
        [month0, "Earlier this month"], [new Date(d.getFullYear(), d.getMonth() - 1, 1).getTime(), "Last month"], [year0, "Earlier this year"]];
      const i = steps.findIndex(([from]) => t >= from);
      return i >= 0 ? { key: steps[i][1], label: steps[i][1], order: i } : { key: "old", label: "A long time ago", order: 99 };
    }
    case "type": {
      const label = typeLabel(e.is_dir, e.extension);
      return { key: "t:" + label, label, order: e.is_dir ? -1 : 0 };
    }
    case "size": {
      if (e.is_dir && e.extension !== "app") return { key: "dirs", label: "Folders", order: -1 };
      const n = sizeOf(e);
      const K = 1024, M = K * K, G = M * K;
      const steps: [number, string][] = [[1, "Empty"], [16 * K, "Tiny (0 – 16 KB)"], [M, "Small (16 KB – 1 MB)"], [128 * M, "Medium (1 – 128 MB)"],
        [G, "Large (128 MB – 1 GB)"], [4 * G, "Huge (1 – 4 GB)"], [Infinity, "Gigantic (over 4 GB)"]];
      const i = steps.findIndex(([lim]) => n < lim);
      return { key: steps[i][1], label: steps[i][1], order: i };
    }
    case "name": {
      const c = e.name.trim().charAt(0).toUpperCase();
      const label = /[A-Z]/.test(c) ? c : /[0-9]/.test(c) ? "0 – 9" : "Other";
      return { key: "n:" + label, label, order: label === "0 – 9" ? -1 : label === "Other" ? 99 : c.charCodeAt(0) };
    }
    case "folder": {
      const f = folderOf(e);
      return { key: "f:" + f, label: f.split("/").pop() || f, order: 0 };
    }
  }
  return { key: "", label: "", order: 0 };
}
/** Gallery view: pictures and videos only. */
const GALLERY_EXT = new Set("jpg jpeg png heic heif tiff tif gif bmp webp svg psd raw dng cr2 nef arw mp4 mov m4v mkv avi webm".split(" "));
const MEDIA_EXT = new Set("jpg jpeg png heic heif tiff tif gif bmp webp svg psd raw mp4 mov m4v mkv avi webm mp3 m4a wav aac flac aiff ogg".split(" "));

/** Archives Pane can extract (with the bsdtar that comes with macOS). */
const isArchiveName = (name: string) => isBrowsableArchive(name) || /\.(gz|bz2|xz|zst|lz4|lzma|z)$/i.test(name);
/** The drive a path is on: "/Volumes/<name>" for other drives, "/" for the Mac's own disk. */
const volumeOf = (p: string) => /^\/Volumes\/[^/]+/.exec(p)?.[0] ?? "/";
/** Like Finder, dragging to another drive copies; on the same drive it moves. */
const crossesDrives = (paths: string[], dest: string) => paths.some((p) => volumeOf(p) !== volumeOf(dest));

/** Small PNG shown under the pointer while files are dragged out to other apps. */
function dragImage(first: Entry, count: number): string {
  const s = 64, c = document.createElement("canvas");
  c.width = c.height = s;
  const g = c.getContext("2d");
  if (!g) return "";
  const icon = cachedTypeIcon(first.path, first.is_dir, first.extension) ?? cachedIcon(first.path);
  const finish = () => {
    if (count > 1) {
      g.fillStyle = "#0067C0";
      g.beginPath(); g.arc(s - 13, 13, 12, 0, Math.PI * 2); g.fill();
      g.fillStyle = "#fff"; g.font = "bold 13px -apple-system, sans-serif";
      g.textAlign = "center"; g.textBaseline = "middle";
      g.fillText(count > 99 ? "99+" : String(count), s - 13, 13.5);
    }
    return c.toDataURL("image/png");
  };
  if (icon) {
    const img = new Image();
    img.src = icon;
    // Data URLs that are already cached decode synchronously in WebKit; fall through if not.
    if (img.complete && img.naturalWidth) { g.drawImage(img, 4, 4, s - 8, s - 8); return finish(); }
  }
  // Fallback: a plain folder or page shape.
  if (first.is_dir && first.extension !== "app") {
    g.fillStyle = "#E8B33C";
    g.fillRect(6, 14, 22, 8);
    g.fillRect(6, 18, s - 12, s - 30);
  } else {
    g.fillStyle = "#ffffff"; g.strokeStyle = "#9CA3AF"; g.lineWidth = 2;
    g.fillRect(14, 6, s - 28, s - 12); g.strokeRect(14, 6, s - 28, s - 12);
    g.fillStyle = "#0067C0"; g.fillRect(20, 20, s - 40, 4); g.fillRect(20, 30, s - 40, 4); g.fillRect(20, 40, s - 48, 4);
  }
  return finish();
}

interface DragGhost { x: number; y: number; count: number; first: Entry; label: string | null }

function loadFavorites(): string[] {
  try { const v = JSON.parse(localStorage.getItem(FAV_KEY) ?? "[]"); return Array.isArray(v) ? v : []; }
  catch { return []; }
}
const newTab = (path: string): Tab => ({ id: nextTabId++, path, back: [], forward: [] });

export default function App() {
  const [home, setHome] = useState("");
  const [locations, setLocations] = useState<Location[]>([]);
  const [tabs, setTabs] = useState<Tab[]>([]);
  const [activeId, setActiveId] = useState(0);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [anchor, setAnchor] = useState<number | null>(null);
  const [focusIdx, setFocusIdx] = useState<number | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [clipboard, setClipboard] = useState<Clipboard | null>(null);
  const [sortKey, setSortKey] = useState<SortKey>("name");
  const [sortAsc, setSortAsc] = useState(true);
  const [settings, setSettings] = useSettings();
  // Shortcuts follow the settings (read by menus while they draw, so set during render).
  useMemo(() => setKeymap(settings.shortcuts, settings.commanderKeys), [settings.shortcuts, settings.commanderKeys]);
  const [view, setViewState] = useState<ViewMode>(settings.defaultView);
  const updater = useUpdater();
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [conflictAsk, setConflictAsk] = useState<ConflictAsk | null>(null);
  const [promptAsk, setPromptAsk] = useState<PromptAsk | null>(null);
  const [confirmAsk, setConfirmAsk] = useState<{ title: string; message: string; okLabel: string; resolve: (ok: boolean) => void } | null>(null);
  const [renameItems, setRenameItems] = useState<Entry[] | null>(null);
  const [scan, setScan] = useState<{ mode: ScanMode; root: string } | null>(null);
  const [devApps, setDevApps] = useState({ vscode: false, iterm: false });
  const [busyNote, setBusyNote] = useState<string | null>(null);
  /** The archive being browsed is a plain .zip that Pane can add to and remove from. */
  const [zipEditable, setZipEditable] = useState(false);
  const [secureAsk, setSecureAsk] = useState<SecureZipAsk | null>(null);
  /** Drop Stack: files collected from different folders (kept between launches). */
  const [stack, setStackRaw] = useState<string[]>(() => { try { return JSON.parse(localStorage.getItem("pane.dropstack") ?? "[]"); } catch { return []; } });
  const [stackOpen, setStackOpen] = useState(() => { try { return localStorage.getItem("pane.dropstack.open") === "1"; } catch { return false; } });
  const setStack = (f: (s: string[]) => string[]) => setStackRaw((cur) => {
    const next = f(cur);
    try { localStorage.setItem("pane.dropstack", JSON.stringify(next)); } catch { /* private mode */ }
    return next;
  });
  /** Folder rules (kept between launches) and whether their window is open. */
  const [rules, setRulesRaw] = useState<Rule[]>(() => { try { return JSON.parse(localStorage.getItem("pane.rules") ?? "[]"); } catch { return []; } });
  const [rulesOpen, setRulesOpen] = useState(false);
  const setRules = (r: Rule[]) => { setRulesRaw(r); try { localStorage.setItem("pane.rules", JSON.stringify(r)); } catch { /* ignore */ } };
  const rulesRef = useRef(rules);
  rulesRef.current = rules;
  /** Runs rules, writes what happened to the Activity log, and refreshes if this folder changed. */
  const runRules = async (rs: Rule[]) => {
    const live = rs.filter((r) => r.enabled);
    if (!live.length || !inTauri) return;
    const hits = await api.rulesRun(live).catch(() => [] as RuleHit[]);
    for (const h of hits) logRecord({ action: `Rule "${h.rule}": ${h.what}`, items: [h.path], target: h.target ?? undefined, ok: !h.error, detail: h.error ?? undefined });
    if (hits.length) dragApi.current.refresh();
  };
  const runRulesRef = useRef(runRules);
  runRulesRef.current = runRules;
  // every few minutes while Pane is open (and shortly after it starts)
  useEffect(() => {
    if (!isMainWindow) return;
    const tick = () => runRulesRef.current(rulesRef.current);
    const first = window.setTimeout(tick, 15_000);
    const every = window.setInterval(tick, 3 * 60_000);
    return () => { window.clearTimeout(first); window.clearInterval(every); };
  }, []);
  /** Quick Actions from Finder's right-click menu: open, compress, extract or encrypt with Pane. */
  const finderRef = useRef<(r: { action: string; paths: string[] }) => void>(() => {});
  useEffect(() => {
    if (!inTauri || !isMainWindow) return;
    const take = () => api.takeFinderRequests().then((rs) => rs.forEach((r) => finderRef.current(r))).catch(() => {});
    take();
    const un = listen("finder-request", take);
    return () => { un.then((f) => f()); };
  }, []);
  const showStack = (v: boolean) => { setStackOpen(v); try { localStorage.setItem("pane.dropstack.open", v ? "1" : "0"); } catch { /* ignore */ } };
  const addToStack = (paths: string[]) => {
    const real = paths.filter((p) => !isVirtual(p));
    if (!real.length) { setError("Items inside an archive can't go on the Drop Stack. Copy them out first."); return; }
    setStack((cur) => [...cur, ...real.filter((p) => !cur.includes(p))]);
    showStack(true);
  };
  const [uninstallApp, setUninstallApp] = useState<string | null>(null);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [connectOpen, setConnectOpen] = useState(false);
  const [orphansOpen, setOrphansOpen] = useState(false);
  const [logOpen, setLogOpen] = useState(false);
  const [flat, setFlat] = useState(false);
  const [viewerJob, setViewerJob] = useState<ViewerJob | null>(null);
  const [diffPair, setDiffPair] = useState<[string, string] | null>(null);
  const [checksumJob, setChecksumJob] = useState<ChecksumJob | null>(null);
  const [cloud, setCloud] = useState<CloudPlace[]>([]);
  useEffect(() => { api.cloudPlaces().then(setCloud).catch(() => {}); }, []);
  const [organiseOpen, setOrganiseOpen] = useState(false);
  const [comparePair, setComparePair] = useState<{ left: string; right: string } | null>(null);
  const [filters, setFilters] = useState<SearchFilters>(NO_FILTERS);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [saved, setSavedState] = useState<SavedSearch[]>(loadSaved);
  const setSaved = (l: SavedSearch[]) => { setSavedState(l); storeSaved(l); };
  const pendingSearch = useRef<SavedSearch | null>(null);
  const [media, setMedia] = useState<Record<string, MediaInfo>>({});
  // copy / move queue
  const queueRef = useRef<Job[]>([]);
  const runningRef = useRef(false);
  const [waiting, setWaiting] = useState<{ label: string }[]>([]);
  const [paused, setPaused] = useState(false);
  // folder sizes (Details view)
  const [dirSizes, setDirSizes] = useState<Map<string, number>>(new Map());
  const sizeSeq = useRef(0);
  // split view
  const [splitPath, setSplitPathState] = useState(() => { try { return localStorage.getItem(SPLIT_KEY) ?? ""; } catch { return ""; } });
  const setSplitPath = (p: string) => { setSplitPathState(p); try { localStorage.setItem(SPLIT_KEY, p); } catch { /* ignore */ } };
  const [refreshTick, setRefreshTick] = useState(0);
  const splitEntries = useRef<Entry[]>([]);
  // tabs closed this session, for Ctrl+Shift+T
  const closedTabs = useRef<string[]>([]);
  const [closedCount, setClosedCount] = useState(0);
  const [showHidden, setShowHidden] = useState(false);
  const [search, setSearch] = useState("");
  const [ctx, setCtx] = useState<ContextMenuState | null>(null);
  const [propsFor, setPropsFor] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** What a custom action printed. */
  const [actionOut, setActionOut] = useState<{ title: string; text: string } | null>(null);
  const [favorites, setFavorites] = useState<string[]>(loadFavorites);
  const [openWithApps, setOpenWithApps] = useState<AppInfo[] | null>(null);
  const [chooseFor, setChooseFor] = useState<string[] | null>(null);
  const appsCache = useRef(new Map<string, AppInfo[]>());
  const [detailsOpen, setDetailsOpen] = useState(() => loadFlag(DETAILS_KEY));
  const [transferring, setTransferring] = useState(false);
  const [undoStack, setUndoStack] = useState<UndoOp[]>([]);
  const [searchResults, setSearchResults] = useState<Entry[] | null>(null);
  /** Filter bar (Ctrl/⌘+I): null when closed. Cleared on leaving the folder. */
  const [quick, setQuick] = useState<string | null>(null);
  const quickTest = useMemo(() => (quick ? quickMatcher(quick) : null), [quick]);
  /** Group by sections the user closed. */
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  /** For searches inside files: the matching line of each result. */
  const [snippets, setSnippets] = useState<Record<string, string>>({});
  const [searchBusy, setSearchBusy] = useState(false);
  const [searchTruncated, setSearchTruncated] = useState(false);
  const [searchNonce, setSearchNonce] = useState(0);
  const pendingSelect = useRef<string | null>(null);
  const pushUndo = (op: UndoOp) => setUndoStack((s) => [...s.slice(-49), op]);
  const [ghost, setGhost] = useState<DragGhost | null>(null);
  const drag = useRef<{ x: number; y: number; paths: string[]; active: boolean; singleOnUp: string | null; prep?: Promise<string[]>; out?: boolean } | null>(null);
  const dropEl = useRef<HTMLElement | null>(null);
  /** Paths currently being dragged out of the window (so a drop back into Pane moves them). */
  const nativeOut = useRef<string[] | null>(null);
  const addressRef = useRef<AddressRowHandle>(null);
  const loadSeq = useRef(0);
  const clipHandledAt = useRef(0);

  const tab = tabs.find((t) => t.id === activeId);
  const path = tab?.path ?? "";
  const atPC = path === THIS_PC;
  const [vols, setVols] = useState<Volume[]>([]);

  // ---------- views: one view everywhere, or remembered per folder ----------
  useEffect(() => {
    setViewState(settings.viewPerFolder && path ? folderView(path) ?? settings.defaultView : settings.defaultView);
  }, [path, settings.viewPerFolder, settings.defaultView]);
  const setView = (v: ViewMode) => {
    setViewState(v);
    if (settings.viewPerFolder && path && !atPC) saveFolderView(path, v);
    else setSettings({ defaultView: v });
  };

  // ---------- startup ----------
  useEffect(() => {
    (async () => {
      const h = await api.homeDir();
      setHome(h);
      setLocations(await api.locations());
      // A new window opens where it was asked to, or on This PC.
      if (!isMainWindow) {
        const start = await api.windowStart().catch(() => null);
        const t = newTab(start ?? THIS_PC);
        setTabs([t]);
        setActiveId(t.id);
        api.devApps().then(setDevApps).catch(() => {});
        return;
      }
      // Reopen last session's tabs; otherwise open on This PC, like Windows.
      const saved = settings.reopenTabs ? loadTabs() : null;
      const restored: Tab[] = [];
      for (const p of saved?.paths ?? []) {
        if (p === THIS_PC || (await api.pathExists(p).catch(() => false))) restored.push(newTab(p));
      }
      const ts = restored.length ? restored : [newTab(THIS_PC)];
      setTabs(ts);
      setActiveId(ts[Math.min(Math.max(0, saved?.active ?? 0), ts.length - 1)].id);
      api.devApps().then(setDevApps).catch(() => {});
    })();
  }, []);

  useEffect(() => {
    if (tabs.length && isMainWindow) saveTabs(tabs.map((t) => t.path), Math.max(0, tabs.findIndex((t) => t.id === activeId)));
  }, [tabs, activeId]);

  // ---------- loading ----------
  const load = useCallback(async (dir: string, selectPath?: string, rename?: boolean) => {
    const seq = ++loadSeq.current;
    try {
      const list = dir === RECENTS ? await api.recentFiles()
        : dir.startsWith(TAG_PREFIX) ? await api.taggedFiles(dir.slice(TAG_PREFIX.length))
        : dir.startsWith(ARCH_PREFIX) ? await archiveEntries(dir)
        : await api.listDir(dir);
      if (seq !== loadSeq.current) return;
      const sig = (l: Entry[]) => l.map((e) => `${e.path}|${e.size}|${e.modified}|${e.hidden}|${(e.tags ?? []).map((t) => t.name).join(",")}`).join("\n");
      setEntries((old) => (old.length === list.length && sig(old) === sig(list) ? old : list));
      setLoadError(null);
      if (restoreSel.current && !selectPath) {
        const have = new Set(list.map((e) => e.path));
        const keep = restoreSel.current.filter((p) => have.has(p));
        if (keep.length) setSelected(new Set(keep));
        if (!restoreForSearch.current) restoreSel.current = null;
      }
      if (selectPath) {
        setSelected(new Set([selectPath]));
        setRenaming(rename ? selectPath : null);
      }
    } catch (e) {
      if (seq !== loadSeq.current) return;
      setEntries([]);
      setLoadError(String(e));
    }
  }, []);

  // Each tab remembers its search, filters and selection for the folders it has shown, so switching
  // tabs or going Back returns to the same view (like Windows Explorer).
  const viewLive = useRef({ search, filters, filtersOpen, selected, searchResults, searchTruncated, searchBusy, showHidden, flat });
  viewLive.current = { search, filters, filtersOpen, selected, searchResults, searchTruncated, searchBusy, showHidden, flat };
  type ViewMemo = { search: string; filters: SearchFilters; filtersOpen: boolean; selected: string[]; scroll: number;
    results: Entry[] | null; truncated: boolean; key: string; flat: boolean };
  const viewMemo = useRef(new Map<string, ViewMemo>());
  /** A search restored from memory: the search effect keeps these results instead of searching again. */
  const keepSearch = useRef<string | null>(null);
  const restoreScroll = useRef<number | null>(null);
  /** How far the main list is scrolled; kept as you scroll, since it's gone by the time a tab switch is noticed. */
  const lastScroll = useRef(0);
  useEffect(() => {
    const onScroll = (e: Event) => { if (e.target === mainScroller()) lastScroll.current = (e.target as HTMLElement).scrollTop; };
    document.addEventListener("scroll", onScroll, true);
    return () => document.removeEventListener("scroll", onScroll, true);
  }, []);
  const mainScroller = () => document.querySelector<HTMLElement>(".content-col .details-body") ?? document.querySelector<HTMLElement>(".content-col > .file-area");
  const shown = useRef<{ tab: number; path: string } | null>(null);
  const historyNav = useRef(false);
  const restoreSel = useRef<string[] | null>(null);
  /** The selection being restored belongs to search results, so it waits for them. */
  const restoreForSearch = useRef(false);

  useEffect(() => {
    if (!path) return;
    // Remember the view we are leaving.
    const prev = shown.current;
    if (prev && (prev.tab !== activeId || prev.path !== path)) {
      const l = viewLive.current;
      const q = l.search.trim() || (l.flat ? FLAT_QUERY : "");
      viewMemo.current.set(`${prev.tab}|${prev.path}`, {
        search: l.search, filters: l.filters, filtersOpen: l.filtersOpen, selected: [...l.selected],
        scroll: lastScroll.current,
        // Finished results are kept as they were; a search still running is run again.
        results: q && l.searchResults && !l.searchBusy ? l.searchResults : null,
        truncated: l.searchTruncated,
        key: searchKey(q, prev.path, l.showHidden, l.filters.contents),
        flat: l.flat,
      });
    }
    const switchedTab = !!prev && prev.tab !== activeId;
    const memo = (switchedTab || historyNav.current) ? viewMemo.current.get(`${activeId}|${path}`) : undefined;
    historyNav.current = false;
    shown.current = { tab: activeId, path };
    lastScroll.current = 0;
    setSelected(new Set());
    setAnchor(null);
    setFocusIdx(null);
    setRenaming(null);
    // Opening a saved search: its words and filters come along; otherwise start clean.
    const ps = pendingSearch.current;
    pendingSearch.current = null;
    restoreSel.current = null;
    if (ps && ps.root === path) { setSearch(ps.query); setFilters(ps.filters); setFiltersOpen(true); }
    else if (memo) {
      setSearch(memo.search); setFilters(memo.filters); setFiltersOpen(memo.filtersOpen); setFlat(memo.flat);
      restoreScroll.current = memo.scroll;
      if (memo.results) {
        // Same results, same selection, no new search.
        keepSearch.current = memo.key;
        setSearchResults(memo.results); setSearchTruncated(memo.truncated); setSearchBusy(false);
        setSelected(new Set(memo.selected));
      } else {
        restoreSel.current = memo.selected.length ? memo.selected : null;
        restoreForSearch.current = !!memo.search.trim();
      }
    }
    else { setSearch(""); setFlat(false); if (!filtersOpen) setFilters(NO_FILTERS); }
    setQuick(null);
    addRecent(path);
    if (path === THIS_PC) { setEntries([]); setLoadError(null); pendingSelect.current = null; return; }
    load(path, pendingSelect.current ?? undefined);
    pendingSelect.current = null;
  }, [path, activeId, load]);

  const lastSearch = useRef("");
  // Search the current folder and every subfolder (like Windows Explorer), streaming results in.
  useEffect(() => {
    // Flat view (no search words): every file in this folder and its subfolders.
    const q = search.trim() || (flat || view === "gallery" ? FLAT_QUERY : "");
    // (a search being restored arrives on the next render; don't wipe its results meanwhile)
    if ((!q || !path || isVirtual(path)) && keepSearch.current) return;
    if (!q || !path || isVirtual(path)) { setSearchResults(null); setSearchBusy(false); setSearchTruncated(false); lastSearch.current = ""; return; }
    const key = searchKey(q, path, showHidden, filters.contents);
    if (keepSearch.current === key) { keepSearch.current = null; lastSearch.current = key; return; }
    keepSearch.current = null;
    // The same search run again after a change: keep showing the old results until the new ones arrive.
    const again = lastSearch.current === key;
    lastSearch.current = key;
    let cancel: (() => void) | null = null;
    let fresh = true;
    const pending: Entry[] = [];
    const t = window.setTimeout(() => {
      if (!again) { setSearchResults([]); setSelected(new Set()); }
      setSearchBusy(true);
      setSearchTruncated(false);
      setSnippets({});
      // "Search inside files": the plain words become content:"..." (keywords still narrow it down)
      let sq = q;
      if (filters.contents && q !== FLAT_QUERY && !/(^|\s)content:/i.test(q)) {
        const toks = q.match(/"[^"]+"|\S+/g) ?? [];
        const isPlain = (t: string) => !/^[a-z]+:/i.test(t) && !/^[-!|/]/.test(t) && !/^(OR|AND|NOT)$/.test(t);
        const plain = toks.filter(isPlain).join(" ").replace(/"/g, "");
        if (plain) sq = `content:"${plain}" ${toks.filter((t) => !isPlain(t)).join(" ")}`.trim();
      }
      cancel = startSearch(path, sq, showHidden, (items, done, truncated, snips) => {
        if (snips && Object.keys(snips).length) setSnippets((cur) => ({ ...cur, ...snips }));
        if (again) {
          // Re-running the same search after a change: collect quietly, then swap the list in one go,
          // so it doesn't shrink and fill up again.
          pending.push(...items);
          if (done) setSearchResults(pending);
        } else if (items.length || (done && fresh)) {
          const first = fresh;
          fresh = false;
          setSearchResults((r) => (first ? items : [...(r ?? []), ...items]));
        }
        if (done) {
          setSearchBusy(false); setSearchTruncated(truncated);
          if (q !== FLAT_QUERY) rememberSearch(q);
          const want = restoreSel.current;
          restoreSel.current = null;
          if (want) setSelected(new Set(want));
        }
      }, settings.searchSkipJunk);
    }, 250);
    return () => { window.clearTimeout(t); cancel?.(); };
  }, [search, path, showHidden, searchNonce, filters.contents, flat, settings.searchSkipJunk, view === "gallery"]);

  // Clicking into another app closes an open right-click menu, like a native menu.
  useEffect(() => {
    const onBlur = () => setCtx(null);
    window.addEventListener("blur", onBlur);
    return () => window.removeEventListener("blur", onBlur);
  }, []);

  // Refresh when the window regains focus, so changes made elsewhere show up.
  useEffect(() => {
    const onFocus = () => { if (path && path !== THIS_PC && !renaming) load(path); };
    // (tag lists reload too: Spotlight may have caught up)
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [path, renaming, load]);

  const refresh = async (selectPath?: string, rename?: boolean) => {
    if (path === THIS_PC) { await refreshVolumes(); return; }
    if (search.trim()) setSearchNonce((n) => n + 1); // re-run the search after changes
    await load(path, selectPath, rename);
  };

  // ---------- drives: noticed within a few seconds of being plugged in or unlocked ----------
  const refreshVolumes = useCallback(async () => {
    try {
      const v = await api.volumes();
      const boot = v.find((x) => x.is_boot);
      if (boot) setBootName(boot.name);
      setVols((old) => (JSON.stringify(old) === JSON.stringify(v) ? old : v));
    } catch { /* keep the last list */ }
  }, []);

  // ---------- live auto-refresh: folders on screen update when files change on disk ----------
  const [splitLive, setSplitLive] = useState(0);
  const liveRef = useRef({ path, splitPath, split: settings.split, searching: false, load, refreshVolumes });
  liveRef.current = { path, splitPath, split: settings.split, searching: searchResults != null, load, refreshVolumes };
  useEffect(() => {
    if (!inTauri) return;
    const dirs = [path, settings.split ? splitPath : ""].filter((d) => d && !isVirtual(d));
    api.watchDirs(dirs).catch(() => {});
  }, [path, splitPath, settings.split]);
  useEffect(() => {
    if (!inTauri) return;
    const a = listen<string>("dir-changed", (ev) => {
      const l = liveRef.current;
      // The list only redraws if something actually changed (no flicker), and keeps the selection.
      if (ev.payload === l.path && !l.searching) l.load(l.path);
      if (l.split && ev.payload === l.splitPath) setSplitLive((t) => t + 1);
    });
    const b = listen("volumes-changed", () => { liveRef.current.refreshVolumes(); });
    return () => { a.then((f) => f()); b.then((f) => f()); };
  }, []);

  useEffect(() => {
    refreshVolumes();
    const t = window.setInterval(refreshVolumes, 3000);
    window.addEventListener("focus", refreshVolumes);
    return () => { window.clearInterval(t); window.removeEventListener("focus", refreshVolumes); };
  }, [refreshVolumes]);

  const eject = (v: Volume) => guard(async () => {
    await api.ejectVolume(v.path);
    // tabs showing the drive go back to This PC
    const inside = (p: string) => p === v.path || p.startsWith(v.path + "/");
    setTabs((ts) => ts.map((t) => (inside(t.path) ? { ...t, path: THIS_PC, back: [], forward: [] } : t)));
    await refreshVolumes();
  });

  // ---------- visible, sorted items ----------
  const sorted = useMemo(() => {
    const source = searchResults ?? entries;
    const now = Date.now();
    const filtering = filtersActive({ ...filters, contents: false });
    const galleryOnly = view === "gallery";
    const list = source.filter((e) => (showHidden || !e.hidden) && (!filtering || passes(e, filters, now)) && (!galleryOnly || (!e.is_dir && GALLERY_EXT.has(e.extension))) && (!quickTest || quickTest(e.name)));
    const folderOf = (e: Entry) => e.path.slice(0, Math.max(e.path.lastIndexOf("/"), e.path.lastIndexOf("\\")));
    const dir = sortAsc ? 1 : -1;
    const sizeOf = (e: Entry) => (e.is_dir ? dirSizes.get(e.path) ?? 0 : e.size);
    const cmp = (a: Entry, b: Entry): number => {
      switch (sortKey) {
        case "modified": return ((a.modified ?? 0) - (b.modified ?? 0)) * dir;
        case "size": return (sizeOf(a) - sizeOf(b)) * dir;
        case "type": return typeLabel(a.is_dir, a.extension).localeCompare(typeLabel(b.is_dir, b.extension)) * dir;
        case "folder": return folderOf(a).localeCompare(folderOf(b), undefined, { numeric: true }) * dir;
        case "created": return ((a.created ?? 0) - (b.created ?? 0)) * dir;
        case "tags": return ((a.tags?.[0]?.name ?? "\uffff").localeCompare(b.tags?.[0]?.name ?? "\uffff")) * dir;
        case "dimensions": return (((media[a.path]?.width ?? 0) * (media[a.path]?.height ?? 0)) - ((media[b.path]?.width ?? 0) * (media[b.path]?.height ?? 0))) * dir;
        case "duration": return ((media[a.path]?.duration ?? 0) - (media[b.path]?.duration ?? 0)) * dir;
        default: return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" }) * dir;
      }
    };
    // Group by: sections in their own order (the gallery always goes by month, newest first)
    const by = galleryOnly ? "month" : settings.groupBy === "folder" && !searchResults ? "none" : settings.groupBy;
    const gOf = by === "none" ? null : (e: Entry) => groupOf(e, by, now, sizeOf, folderOf);
    // Windows keeps folders together, before files.
    const byName = (a: Entry, b: Entry) => (a.is_dir !== b.is_dir ? (a.is_dir ? -1 : 1) : cmp(a, b) || a.name.localeCompare(b.name));
    if (!gOf) return { list: list.sort(byName), groups: null as Group[] | null };
    const keyed = list.map((e) => ({ e, g: gOf(e) }));
    keyed.sort((a, b) => (a.g.order - b.g.order) || a.g.key.localeCompare(b.g.key, undefined, { numeric: true }) || (galleryOnly ? (b.e.modified ?? 0) - (a.e.modified ?? 0) : byName(a.e, b.e)));
    return { list: keyed.map((k) => k.e), keyed };
  }, [entries, searchResults, showHidden, sortKey, sortAsc, sortKey === "size" || settings.groupBy === "size" ? dirSizes : null, filters,
    sortKey === "dimensions" || sortKey === "duration" ? media : null, settings.groupBy, view === "gallery", quickTest]);
  // sections, with closed ones left out of the list (so keyboard moves skip them)
  const { visible, groups } = useMemo(() => {
    if (!("keyed" in sorted) || !sorted.keyed) return { visible: sorted.list, groups: null as Group[] | null };
    const out: Entry[] = [];
    const gs: Group[] = [];
    for (const { e, g } of sorted.keyed) {
      let cur = gs[gs.length - 1];
      if (!cur || cur.key !== g.key) { cur = { key: g.key, label: g.label, count: 0, collapsed: collapsed.has(g.key), start: out.length, len: 0 }; gs.push(cur); }
      cur.count++;
      if (!cur.collapsed) { out.push(e); cur.len++; }
    }
    return { visible: out, groups: gs };
  }, [sorted, collapsed]);

  /** Column view needs real folders around it; search results and virtual places show as a list. */
  const fileViewMode: ViewMode = view === "columns" && (searchResults != null || isVirtual(path)) ? "list" : view;
  const selectedEntries = visible.filter((e) => selected.has(e.path));
  const isApp = selectedEntries.length === 1 && selectedEntries[0].is_dir && selectedEntries[0].extension === "app";
  const selectedPaths = selectedEntries.map((e) => e.path);

  // ---------- navigation ----------
  const updateTab = (fn: (t: Tab) => Tab) => setTabs((ts) => ts.map((t) => (t.id === activeId ? fn(t) : t)));

  const navigate = useCallback(async (target: string, validate = true): Promise<boolean> => {
    if (!tab || !target) return false;
    if (target === tab.path) { load(target); return true; }
    if (validate && target !== THIS_PC && !(await api.pathExists(target))) return false;
    updateTab((t) => ({ ...t, path: target, back: [...t.back, t.path], forward: [] }));
    return true;
  }, [tab, activeId, load]);

  const goBack = () => tab?.back.length && (historyNav.current = true) && updateTab((t) => ({
    ...t, path: t.back[t.back.length - 1], back: t.back.slice(0, -1), forward: [t.path, ...t.forward],
  }));
  const goForward = () => tab?.forward.length && (historyNav.current = true) && updateTab((t) => ({
    ...t, path: t.forward[0], forward: t.forward.slice(1), back: [...t.back, t.path],
  }));
  /**
   * Go to a typed or pasted location: a folder opens, a file opens its folder with the file selected.
   * Quotes, ~, file:// links and a missing leading / are all fine.
   */
  const goToPath = async (typed: string): Promise<boolean> => {
    const t = typed.trim();
    if (!t) return false;
    if (/^this ?pc$/i.test(t)) return navigate(THIS_PC);
    const p = cleanPath(t, home);
    if (!p.startsWith("/")) return false;
    const kind = await api.pathKind(p).catch(() => "none" as const);
    if (kind === "folder") return navigate(p, false);
    if (kind === "file") {
      const parent = parentOf(p) ?? "/";
      if (parent === path) { setSearch(""); setSelected(new Set([p])); return true; }
      pendingSelect.current = p;
      return navigate(parent, false);
    }
    return false;
  };
  /** Opens the item's folder in a new tab with the item selected. */
  const openLocationInNewTab = (target: string) => {
    const parent = parentOf(target);
    if (!parent) return;
    pendingSelect.current = target;
    openTab(parent);
  };
  const goUp = () => { const p = parentOf(path); if (p) navigate(p, false); };

  const openTab = (p = THIS_PC) => { const t = newTab(p); setTabs((ts) => [...ts, t]); setActiveId(t.id); };
  const closeTab = (id: number) => {
    setTabs((ts) => {
      if (ts.length === 1) return ts; // keep at least one tab
      const i = ts.findIndex((t) => t.id === id);
      closedTabs.current = [...closedTabs.current.slice(-19), ts[i].path];
      setClosedCount(closedTabs.current.length);
      const rest = ts.filter((t) => t.id !== id);
      if (id === activeId) setActiveId(rest[Math.max(0, i - 1)].id);
      return rest;
    });
  };

  const reopenClosedTab = () => {
    const p = closedTabs.current.pop();
    setClosedCount(closedTabs.current.length);
    if (p) openTab(p);
  };

  // ---------- actions ----------
  const guard = async (fn: () => Promise<unknown>) => {
    try { await fn(); } catch (e) { setError(String(e)); }
  };

  const inArchive = path.startsWith(ARCH_PREFIX);
  const curArchive = archParts(path)?.archive ?? null;
  // one .zip selected: is it password-protected? (shows Decrypt... in the right-click menu)
  const [selEncrypted, setSelEncrypted] = useState(false);
  const oneZip = selectedEntries.length === 1 && !inArchive && /\.zip$/i.test(selectedEntries[0].name) ? selectedEntries[0].path : null;
  useEffect(() => {
    setSelEncrypted(false);
    if (!oneZip) return;
    let on = true;
    api.zipInfo(oneZip).then((i) => on && setSelEncrypted(i.encrypted)).catch(() => {});
    return () => { on = false; };
  }, [oneZip]);
  useEffect(() => {
    setZipEditable(false);
    if (!curArchive) return;
    let on = true;
    api.zipInfo(curArchive)
      .then((i) => on && setZipEditable(i.zip && !i.encrypted && !/\.(\d{3}|z\d\d)$/i.test(curArchive) && !curArchive.includes("/Caches/Pane/")))
      .catch(() => {});
    return () => { on = false; };
  }, [curArchive]);
  /** Runs an archive step, asking for the password (with its hint) when the archive needs one. */
  const withPw: PwRunner = async (archive, run) => {
    let pw = archPw.get(archive);
    let wrong = false;
    for (;;) {
      try {
        const r = await run(pw);
        if (pw) archPw.set(archive, pw);
        return r;
      } catch (e) {
        const msg = String(e);
        if (!/^__(wrong_)?password__/.test(msg)) throw e;
        if (pw) { archPw.delete(archive); wrong = true; }
        setBusyNote(null);
        const info = await api.zipInfo(archive).catch(() => null);
        const next = await ask({
          title: "Password needed",
          message: wrong || msg.startsWith("__wrong") ? <>That password didn't work for <b>{baseName(archive)}</b>. Try again:</> : <><b>{baseName(archive)}</b> is protected with a password.</>,
          note: info?.hint ? `Hint: ${info.hint}` : undefined,
          okLabel: "OK",
          password: true,
        });
        if (next == null) return null;
        pw = next;
      }
    }
  };
  /** Opens an archive like a folder, asking for its password first if its list of contents is locked. */
  const browseArchive = (file: string, newTab = false) => guard(async () => {
    if (!archCache.has(file)) {
      setBusyNote(`Opening ${baseName(file)}…`);
      try {
        const items = await withPw(file, (pw) => api.archiveList(file, pw));
        if (items == null) return;
        archCache.set(file, items);
      } finally { setBusyNote(null); }
    }
    if (newTab) openTab(archPath(file)); else navigate(archPath(file), false);
  });
  const openEntry = (e: Entry) => {
    if (e.is_dir && e.extension !== "app") navigate(e.path, false);
    // Zip, 7z, RAR, tar, ISO...: open like a folder, as Windows does with zip files.
    else if (!e.is_dir && isBrowsableArchive(e.name) && !e.path.startsWith(ARCH_PREFIX)) browseArchive(e.path);
    else if (e.path.startsWith(ARCH_PREFIX)) {
      const a = archParts(e.path)!;
      guard(async () => {
        const real = await withPw(a.archive, (pw) => api.archiveOpen(a.archive, archRaw.get(e.path) ?? a.inner, pw));
        if (real == null) return;
        // an archive inside an archive opens like a folder too
        if (isBrowsableArchive(e.name)) { setArchiveAlias(real, e.path); browseArchive(real); }
        else await api.open(real);
      });
    }
    // no extension: look at the contents, in case it's an archive with its name cut short
    else if (!e.is_dir && !e.extension) guard(async () => {
      const kind = await api.sniffArchive(e.path).catch(() => null);
      if (kind && !/^(gz|bz2|xz|zst)$/.test(kind)) browseArchive(e.path); else await api.open(e.path);
    });
    else guard(() => api.open(e.path));
  };
  /** Quick Look, also for items inside an archive (they're extracted for the preview). */
  const quickLookPaths = async (paths: string[]) => {
    if (!paths.length) return;
    const real = await Promise.all(paths.map(async (p) => {
      const a = archParts(p);
      return a ? (await withPw(a.archive, (pw) => api.archiveOpen(a.archive, archRaw.get(p) ?? a.inner, pw))) ?? "" : p;
    }));
    if (real.some(Boolean)) await api.quickLook(real.filter(Boolean));
  };
  const readOnlyNote = () => setError(zipEditable
    ? "Items inside a zip can't be renamed or cut here. Copy them out, or use Extract all."
    : "Items inside this archive can't be changed. Copy or drag them out, or use Extract all. (Pane can add and remove items in .zip files that aren't password-protected.)");
  const openSelected = () => {
    if (selectedEntries.length === 1) openEntry(selectedEntries[0]);
    else selectedEntries.filter((e) => !e.is_dir).forEach(openEntry);
  };

  const cut = () => { if (inArchive) return readOnlyNote(); if (selectedPaths.length) setClipboard({ mode: "cut", paths: selectedPaths }); };
  const copy = () => selectedPaths.length && setClipboard({ mode: "copy", paths: selectedPaths });
  // ---------- copy / move queue ----------
  const live = useRef({ refresh: async () => {} });
  const syncWaiting = () => setWaiting(queueRef.current.map((j) => ({ label: jobLabel(j) })));
  /** Runs queued copies and moves one after another. A failed item doesn't stop the others. */
  const pump = async () => {
    if (runningRef.current) return;
    runningRef.current = true;
    setTransferring(true);
    const failures: [string, string][] = [];
    try {
      while (queueRef.current.length) {
        const job = queueRef.current.shift()!;
        syncWaiting();
        try {
          const r = job.move ? await api.move(job.paths, job.dest, job.policy) : await api.copy(job.paths, job.dest, job.policy);
          if (r.pairs.length) pushUndo(job.move ? { kind: "move", pairs: r.pairs } : { kind: "copy", created: r.pairs.map((x) => x[1]) });
          failures.push(...r.failed);
        } catch (e) {
          if (String(e) !== "__cancelled__") failures.push([job.paths.length === 1 ? job.paths[0] : `${job.paths.length} items`, String(e)]);
        }
        setRefreshTick((t) => t + 1);
        await live.current.refresh();
      }
    } finally {
      runningRef.current = false;
      setTransferring(false);
      setPaused(false);
    }
    if (failures.length) {
      setError(`${failures.length === 1 ? "1 item" : `${failures.length} items`} couldn't be copied or moved. Everything else finished.\n\n`
        + failures.slice(0, 6).map(([p, why]) => `• ${baseName(p)}: ${why}`).join("\n")
        + (failures.length > 6 ? `\n…and ${failures.length - 6} more` : ""));
    }
  };
  const pauseTransfers = (v: boolean) => { setPaused(v); api.pauseTransfer(v).catch(() => {}); };
  const cancelTransfer = () => { setPaused(false); api.cancelTransfer(); };
  const cancelAllTransfers = () => { queueRef.current = []; syncWaiting(); cancelTransfer(); };

  /**
   * Copies or moves items: asks first if names are already taken at the destination,
   * then adds the job to the queue.
   */
  const transfer = async (paths: string[], dest: string, move: boolean) => {
    if (!paths.length) return;
    // Dropped on Trash in the sidebar: delete (recoverable from the Trash).
    if (dest === "::trash") {
      await guard(() => api.trash(paths));
      await refresh();
      setRefreshTick((t) => t + 1);
      return;
    }
    if (dest === "::stack") { addToStack(paths); return; }
    // Into a zip: add (replacing items with the same name); a move then puts the originals in the Trash.
    const into = archParts(dest);
    if (into) {
      if (!zipEditable || into.archive !== curArchive) { readOnlyNote(); return; }
      if (paths.some((p) => archParts(p)?.archive === into.archive)) return;
      let sources = paths;
      if (paths.some((p) => p.startsWith(ARCH_PREFIX))) {
        try { sources = await extractArchiveItems(paths, withPw); } catch (e) { if (String(e) !== "__cancelled__") setError(String(e)); return; }
        move = false;
      }
      setBusyNote(`Adding to ${baseName(archPath(into.archive))}…`);
      try {
        await api.archiveAdd(into.archive, into.inner, sources);
        if (move) await api.trash(sources);
      } catch (e) { setError(String(e)); }
      finally { setBusyNote(null); }
      archCache.delete(into.archive);
      await refresh();
      return;
    }
    if (isVirtual(dest)) return;
    if (paths.some((p) => p.startsWith(ARCH_PREFIX))) {
      setBusyNote("Extracting…");
      let temps: string[] = [];
      try { temps = await extractArchiveItems(paths, withPw); } catch (e) { setBusyNote(null); if (String(e) !== "__cancelled__") setError(String(e)); return; }
      setBusyNote(null);
      return transfer(temps, dest, true);
    }
    let policy: Record<string, ConflictChoice> | undefined;
    try {
      const conflicts = await api.findConflicts(paths, dest);
      if (conflicts.length) {
        const answer = await new Promise<Record<string, ConflictChoice> | null>((resolve) => setConflictAsk({ conflicts, dest, move, resolve }));
        if (!answer) return;
        policy = answer;
      }
    } catch { /* couldn't check: copy with the usual "name - Copy" */ }
    queueRef.current.push({ paths, dest, move, policy });
    syncWaiting();
    pump();
  };
  const dropInto = transfer;
  const paste = async () => {
    if (!clipboard || path === THIS_PC || path === RECENTS || path.startsWith(TAG_PREFIX)) return;
    const { mode, paths } = clipboard;
    if (mode === "cut") setClipboard(null);
    await transfer(paths, path, mode === "cut");
  };
  const deleteFromZip = () => guard(async () => {
    const a = archParts(path);
    if (!a || !selectedPaths.length) return;
    const n = selectedPaths.length;
    const ok = await confirm("Delete from zip", `Remove ${n === 1 ? `"${baseName(selectedPaths[0])}"` : `${n} items`} from ${baseName(archPath(a.archive))}? This can't be undone.`, "Delete");
    if (!ok) return;
    setBusyNote("Removing…");
    try { await api.archiveDelete(a.archive, selectedPaths.map((p) => archParts(p)!.inner)); }
    finally { setBusyNote(null); }
    archCache.delete(a.archive);
    setSelected(new Set());
    await refresh();
  });
  const del = () => inArchive ? (zipEditable ? deleteFromZip() : readOnlyNote()) : selectedPaths.length && guard(async () => {
    // Deleting one app: offer to remove the files it left behind too (Options can turn this off).
    if (settings.uninstallOnDelete && isApp) { setUninstallApp(selectedPaths[0]); return; }
    await api.trash(selectedPaths);
    setClipboard((c) => (c && c.paths.some((p) => selectedPaths.includes(p)) ? null : c));
    await refresh();
    setSelected(new Set());
    setRefreshTick((t) => t + 1);
  });
  /** One item: rename in place. Several: the batch rename window. */
  const startRename = () => {
    if (inArchive) return readOnlyNote();
    if (selectedPaths.length === 1) setRenaming(selectedPaths[0]);
    else if (selectedPaths.length > 1) setRenameItems(selectedEntries);
  };
  const applyBatchRename = (pairs: [string, string][]) => guard(async () => {
    const done = await api.batchRename(pairs);
    setRenameItems(null);
    if (done.length) pushUndo({ kind: "renames", pairs: done });
    await refresh();
    setSelected(new Set(done.map((d) => d[1])));
  });
  const commitRename = (e: Entry, name: string) => {
    setRenaming(null);
    if (!name.trim() || name === e.name) return;
    const oldPath = e.path;
    guard(async () => {
      const np = await api.rename(oldPath, name);
      if (np !== oldPath) pushUndo({ kind: "rename", from: oldPath, to: np });
      await refresh(np);
    });
  };
  const newFolder = () => path !== THIS_PC && path !== RECENTS && !path.startsWith(TAG_PREFIX) && guard(async () => {
    setSearch(""); const p = await api.createFolder(path); pushUndo({ kind: "create", path: p, folder: true }); await load(path, p, true);
  });
  /** New ▸ Word document, Excel worksheet, text file... named like Windows, ready to rename. */
  const newKind = (kind: NewFileKind) => path !== THIS_PC && path !== RECENTS && !path.startsWith(TAG_PREFIX) && guard(async () => {
    setSearch(""); const p = await api.createNewFile(path, kind); pushUndo({ kind: "create", path: p, folder: false }); await load(path, p, true);
  });
  const newFile = () => newKind("txt");

  // ---------- open in Terminal / VS Code ----------
  const openIn = (app: "terminal" | "iterm" | "vscode") => {
    const target = ctx?.onItem && selectedPaths.length === 1 ? selectedPaths[0] : path;
    if (target && target !== THIS_PC) guard(() => api.openIn(target, app));
  };

  // ---------- archives ----------
  const ask = (a: Omit<PromptAsk, "resolve">) => new Promise<string | null>((resolve) => setPromptAsk({ ...a, resolve }));
  const confirm = (title: string, message: string, okLabel: string) =>
    new Promise<boolean>((resolve) => setConfirmAsk({ title, message, okLabel, resolve }));
  const extractSelected = () => { if (selectedEntries[0]) extractPath(selectedEntries[0].path); };
  const extractPath = async (file: string) => {
    const e = { path: file, name: baseName(file) };
    try {
      const out = await withPw(e.path, (pw) => { setBusyNote(`Extracting ${e.name}…`); return api.extract(e.path, pw); });
      setBusyNote(null);
      if (out) await refresh(out);
    } catch (err) {
      setBusyNote(null);
      setError(String(err));
    }
  };
  const askSecure = (a: Omit<SecureZipAsk, "resolve">) => new Promise<SecureZipResult | null>((resolve) => setSecureAsk({ ...a, resolve }));
  const packLabel = (items: string[]) => items.length === 1 ? `"${baseName(items[0])}"` : `${items.length} items`;
  const zipName = (items: string[]) => items.length === 1 ? baseName(items[0]).replace(/\.[^.]+$/, "") || baseName(items[0]) : "Archive";
  const compressSelected = () => compressPaths(selectedPaths);
  const compressPaths = async (items: string[]) => {
    if (!items.length) return;
    if (inArchive) return readOnlyNote();
    const r = await askSecure({ mode: "compress", label: packLabel(items), name: zipName(items) });
    if (!r) return;
    setBusyNote("Compressing…");
    try {
      const out = await api.compressZip(items, { password: r.password || undefined, hint: r.hint || undefined, name: r.name, strong: r.strong });
      setBusyNote(null);
      pushUndo({ kind: "create", path: out.path, folder: false });
      await refresh(out.path);
      if (r.password && r.strong && !out.aes) setError("This Mac's zip tool couldn't use AES-256, so the zip uses the standard zip password instead.");
    } catch (e) {
      setBusyNote(null);
      setError(String(e));
    }
  };
  /** Encrypto-style: a password-protected AES-256 zip, with an optional readable hint. */
  const encryptSelected = () => encryptPaths(selectedPaths);
  const encryptPaths = async (items: string[]) => {
    if (!items.length) return;
    if (inArchive) return readOnlyNote();
    const r = await askSecure({ mode: "encrypt", label: packLabel(items), name: `${zipName(items)} (Encrypted)` });
    if (!r) return;
    setBusyNote("Encrypting…");
    try {
      const out = await api.compressZip(items, { password: r.password, hint: r.hint || undefined, name: r.name, strong: true });
      if (!out.aes) {
        await api.trash([out.path]).catch(() => {});
        throw "This Mac's zip tool can't make AES-256 files, so nothing was encrypted.";
      }
      if (r.trashOriginals) await api.trash(items);
      setBusyNote(null);
      pushUndo({ kind: "create", path: out.path, folder: false });
      await refresh(out.path);
    } catch (e) {
      setBusyNote(null);
      setError(String(e));
    }
  };
  /** Checks an archive for damage without extracting it. */
  const testArchive = (file: string) => guard(async () => {
    setBusyNote(`Checking ${baseName(file)}…`);
    try {
      const n = await withPw(file, (pw) => api.archiveTest(file, pw));
      if (n != null) setError(`No problems found in ${baseName(file)} (${n.toLocaleString()} file${n === 1 ? "" : "s"} checked).`);
    } finally { setBusyNote(null); }
  });
  const isArchive = selectedEntries.length === 1 && !selectedEntries[0].is_dir && isArchiveName(selectedEntries[0].name);

  // ---------- drives: remove .DS_Store and "._" files ----------
  const cleanDrive = async (v: Volume) => {
    const ok = await confirm(
      `Remove Mac clutter from ${v.name}?`,
      `This permanently deletes the hidden .DS_Store and "._" files that Macs leave on ${v.name}. They only store Finder view settings and copies of Mac file details, so nothing you made is removed. They can't be restored from the Trash.`,
      "Remove",
    );
    if (!ok) return;
    setBusyNote(`Cleaning ${v.name}…`);
    try {
      const n = await api.cleanMacClutter(v.path);
      setError(n === 0 ? `${v.name} has no Mac clutter files.` : `Removed ${n.toLocaleString()} Mac clutter ${n === 1 ? "file" : "files"} from ${v.name}.`);
    } catch (e) { setError(String(e)); }
    setBusyNote(null);
  };

  // ---------- Trash ----------
  const trashPath = home ? `${home}/.Trash` : "";
  const atTrash = !!trashPath && path === trashPath;
  const putBack = () => guard(async () => {
    const failed = await api.putBack(selectedPaths);
    await refresh();
    setRefreshTick((t) => t + 1);
    if (failed.length) setError(`Couldn't put back ${failed.length === 1 ? "1 item" : `${failed.length} items`}:\n\n` + failed.slice(0, 5).map(([p, why]) => `• ${baseName(p)}: ${why}`).join("\n"));
  });
  const emptyTrash = async () => {
    const ok = await confirm("Empty the Trash?", "Everything in the Trash is deleted for good. This can't be undone.", "Empty Trash");
    if (!ok) return;
    setBusyNote("Emptying the Trash…");
    await guard(() => api.emptyTrash());
    setBusyNote(null);
    await refresh();
  };

  // ---------- Share and Send to ----------
  const share = (service?: string) => selectedPaths.length && guard(() => api.shareFiles(selectedPaths, service));
  const sendTo = async (where: SendTo) => {
    const items = selectedPaths;
    if (!items.length) return;
    const place = (kind: string) => locations.find((l) => l.kind === kind)?.path;
    if (where === "zip") {
      setBusyNote("Compressing…");
      try { const out = await api.compressZip(items); pushUndo({ kind: "create", path: out.path, folder: false }); await refresh(out.path); }
      catch (e) { setError(String(e)); }
      setBusyNote(null);
    } else if (where === "desktop-alias") {
      await guard(() => api.aliasOnDesktop(items));
    } else if (where === "mail") {
      share("mail");
    } else {
      const dest = place(where);
      if (dest) await transfer(items, dest, false);
    }
  };

  // ---------- Image and PDF tools ----------
  const imagesOnly = selectedEntries.length > 0 && selectedEntries.every((e) => !e.is_dir && IMAGE_EXT.has(e.extension));
  const pdfOrImage = (e: Entry) => !e.is_dir && (e.extension === "pdf" || IMAGE_EXT.has(e.extension));
  const canCombinePdf = selectedEntries.length > 0 && selectedEntries.every(pdfOrImage) && (selectedEntries.length > 1 || selectedEntries[0].extension !== "pdf");
  const canSplitPdf = selectedEntries.length === 1 && selectedEntries[0].extension === "pdf";
  const imageAction = async (op: ImageOp, format?: string) => {
    const items = selectedPaths;
    let size: number | undefined;
    if (op === "resize") {
      const answer = await ask({ title: "Resize", message: "Longest side, in pixels. Copies are made; the originals stay as they are.", okLabel: "Resize" });
      if (answer == null) return;
      size = parseInt(answer, 10);
      if (!size || size < 16 || size > 20000) { setError("Type a size between 16 and 20000 pixels, for example 1600."); return; }
    }
    setBusyNote(op === "strip-location" ? "Removing location data…" : "Working on the pictures…");
    try {
      const made = await api.imageTool(items, op, size, format);
      made.forEach((m) => pushUndo({ kind: "create", path: m, folder: false }));
      await refresh(made[0]);
      if (op === "strip-location") setError(made.length
        ? `Location data removed. ${made.length === 1 ? "A JPEG copy without it was made" : `${made.length} JPEG copies without it were made`} for pictures that aren't JPEGs.`
        : "Location data removed from the selected pictures.");
    } catch (e) { setError(String(e)); }
    setBusyNote(null);
  };
  const combinePdf = async () => {
    setBusyNote("Making the PDF…");
    try { const out = await api.pdfCombine(selectedPaths); pushUndo({ kind: "create", path: out, folder: false }); await refresh(out); }
    catch (e) { setError(String(e)); }
    setBusyNote(null);
  };
  const splitPdf = async () => {
    setBusyNote("Splitting the PDF…");
    try { const made = await api.pdfSplit(selectedPaths[0]); await refresh(made[0]); setError(`Saved ${made.length} pages as separate PDFs.`); }
    catch (e) { setError(String(e)); }
    setBusyNote(null);
  };

  // ---------- Tags ----------
  const tagState: Record<string, "all" | "some"> = {};
  {
    const counts = new Map<string, number>();
    selectedEntries.forEach((e) => (e.tags ?? []).forEach((t) => counts.set(t.name, (counts.get(t.name) ?? 0) + 1)));
    counts.forEach((n, name) => { tagState[name] = n === selectedEntries.length ? "all" : "some"; });
  }
  const setTag = (tag: Tag, on: boolean) => guard(async () => { await api.setTag(selectedPaths, tag, on); await refresh(); });
  const newTag = async () => {
    const name = (await ask({ title: "New tag", message: "Name for the tag:", okLabel: "Add tag" }))?.trim();
    if (name) setTag({ name, color: TAG_COLORS.find((t) => t.name.toLowerCase() === name.toLowerCase())?.color ?? 0 }, true);
  };

  // ---------- Organise, compare, saved searches ----------
  const organise = async (groups: { folder: string; paths: string[] }[]) => {
    setOrganiseOpen(false);
    for (const g of groups) {
      try { await api.ensureDir(g.folder); } catch (e) { setError(String(e)); return; }
      await transfer(g.paths, g.folder, true);
    }
  };
  /** Copies from Compare: replaces older versions without asking (they go to the Trash). */
  const copyAcross = async (items: { src: string; destDir: string }[]) => {
    const byDir = new Map<string, string[]>();
    items.forEach((i) => byDir.set(i.destDir, [...(byDir.get(i.destDir) ?? []), i.src]));
    for (const [dir, paths] of byDir) {
      try { await api.ensureDir(dir); } catch (e) { setError(String(e)); return; }
      queueRef.current.push({ paths, dest: dir, move: false, policy: Object.fromEntries(paths.map((p) => [p, "replace" as ConflictChoice])) });
    }
    syncWaiting();
    pump();
  };
  const saveSearch = async () => {
    const name = (await ask({ title: "Save search", message: <>Name for “{search}” in <b>{baseName(path)}</b>:</>, okLabel: "Save" }))?.trim();
    if (!name) return;
    setSaved([...saved, { id: String(Date.now()), name, root: path, query: search, filters }]);
  };
  const openSaved = (sv: SavedSearch) => {
    if (sv.root === path) { setSearch(sv.query); setFilters(sv.filters); setFiltersOpen(true); return; }
    pendingSearch.current = sv;
    navigate(sv.root);
  };

  // Put the list back where it was scrolled to, once there is something to scroll.
  useEffect(() => {
    const y = restoreScroll.current;
    if (y == null || !visible.length) return;
    restoreScroll.current = null;
    requestAnimationFrame(() => { const el = mainScroller(); if (el) el.scrollTop = y; });
  }, [visible]);

  // ---------- picture sizes and running times for the extra columns ----------
  const wantMedia = view === "details" && (settings.columns.includes("dimensions") || settings.columns.includes("duration"));
  useEffect(() => {
    if (!wantMedia || !inTauri) return;
    const need = visible.filter((e) => !e.is_dir && MEDIA_EXT.has(e.extension) && !(e.path in media)).slice(0, 400).map((e) => e.path);
    if (!need.length) return;
    let alive = true;
    api.mediaInfo(need).then((m) => {
      if (!alive) return;
      // Remember the ones without details too, so they aren't asked for again.
      setMedia((old) => ({ ...old, ...Object.fromEntries(need.map((p) => [p, m[p] ?? {}])) }));
    }).catch(() => {});
    return () => { alive = false; };
  }, [wantMedia, visible]);

  // ---------- global shortcut, staying in the background, starting hidden at login ----------
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  useEffect(() => {
    if (!inTauri) return;
    const w = getCurrentWindow();
    if (!isMainWindow) return; // other windows just close
    api.launchedInBackground().then((bg) => { if (bg) w.hide(); }).catch(() => {});
    // The first window stays (hidden) while other windows are open, since it runs folder rules,
    // Finder requests and the global shortcut for all of them.
    const others = async () => (await getAllWindows()).filter((x) => x.label !== w.label).length;
    const un = w.onCloseRequested(async (e) => {
      if (settingsRef.current.keepRunning || (await others()) > 0) { e.preventDefault(); await w.hide(); }
    });
    // ...and when the last of the others closes, Pane quits unless it's meant to keep running.
    const un2 = listen("pane-window-closed", async () => {
      if (!settingsRef.current.keepRunning && !(await w.isVisible()) && (await others()) === 0) await w.destroy();
    });
    return () => { un.then((f) => f()); un2.then((f) => f()); };
  }, []);
  useEffect(() => {
    const key = settings.globalShortcut;
    if (!inTauri || !key || !isMainWindow) return;
    const w = getCurrentWindow();
    registerShortcut(key, async (ev) => {
      if (ev.state !== "Pressed") return;
      await w.show(); await w.unminimize(); await w.setFocus();
    }).catch(() => setError(`Pane couldn't use that shortcut; another app may already use it. Pick a different one in Options.`));
    return () => { unregisterShortcut(key).catch(() => {}); };
  }, [settings.globalShortcut]);

  // ---------- duplicate and big-file finders ----------
  const showItem = (p: string) => {
    setScan(null);
    const parent = parentOf(p);
    if (!parent) return;
    if (parent === path) { setSearch(""); setSelected(new Set([p])); return; }
    pendingSelect.current = p;
    navigate(parent, false);
  };

  /** Ctrl+Z / Cmd+Z: reverse the last move, copy, rename or new item. */
  const undo = async () => {
    const op = undoStack[undoStack.length - 1];
    if (!op || transferring) return;
    setUndoStack((s) => s.slice(0, -1));
    try {
      if (op.kind === "move") {
        setTransferring(true);
        try { await api.undoMove(op.pairs); } finally { setTransferring(false); }
      } else if (op.kind === "copy") {
        await api.trash(op.created); // copies go to the Trash, so this is recoverable too
      } else if (op.kind === "rename") {
        await api.rename(op.to, baseName(op.from));
      } else if (op.kind === "renames") {
        await api.batchRename(op.pairs.map(([from, to]) => [to, baseName(from)] as [string, string]));
      } else {
        await api.trash([op.path]);
      }
    } catch (e) {
      if (String(e) !== "__cancelled__") setError(String(e));
    }
    await refresh(op.kind === "rename" ? op.from : undefined);
  };
  const copyPath = () => {
    // Plain paths (like Finder's Copy as Pathname), so they paste anywhere, including Pane's address bar.
    const text = (selectedPaths.length ? selectedPaths : [path]).join("\n");
    navigator.clipboard?.writeText(text).catch(() => {});
  };
  const showProperties = () => {
    if (archParts(path)) { setError("Extract items from the archive to see their properties."); return; }
    if (!selectedPaths.length && isVirtual(path)) return;
    setPropsFor(selectedPaths.length ? [...selectedPaths] : [path]);
  };
  const renameFromProps = async (p: string, name: string) => {
    const np = await api.rename(p, name);
    if (np !== p) pushUndo({ kind: "rename", from: p, to: np });
    await refresh(np);
    return np;
  };
  const selectAll = () => setSelected(new Set(visible.map((e) => e.path)));

  // ---------- favourites ----------
  useEffect(() => {
    try { localStorage.setItem(FAV_KEY, JSON.stringify(favorites)); } catch { /* storage unavailable */ }
  }, [favorites]);
  const addFavorite = (p: string) => setFavorites((f) => (f.includes(p) ? f : [...f, p]));
  const removeFavorite = (p: string) => setFavorites((f) => f.filter((x) => x !== p));
  const toggleFavorite = (p: string) => (favorites.includes(p) ? removeFavorite(p) : addFavorite(p));
  const moveFavorite = (p: string, delta: number) => setFavorites((f) => {
    const i = f.indexOf(p), j = i + delta;
    if (i < 0 || j < 0 || j >= f.length) return f;
    const next = [...f];
    [next[i], next[j]] = [next[j], next[i]];
    return next;
  });

  // ---------- open with ----------
  const loadOpenWith = async (filePath: string) => {
    const cached = appsCache.current.get(filePath);
    if (cached) { setOpenWithApps(cached); return; }
    setOpenWithApps(null);
    let apps: AppInfo[] = [];
    try { apps = await api.appsForFile(filePath); } catch { /* show only "Choose another app" */ }
    appsCache.current.set(filePath, apps);
    setOpenWithApps(apps);
  };
  const filePaths = () => selectedEntries.filter((e) => !e.is_dir).map((e) => e.path);
  const openWith = (app: string) => guard(() => api.openWith(filePaths(), app));
  const chooseApp = () => setChooseFor(filePaths());

  // ---------- selection with the mouse ----------
  const onItemMouseDown = (e: React.MouseEvent, i: number) => {
    const p = visible[i].path;
    if (e.button === 2) { if (!selected.has(p)) { setSelected(new Set([p])); setAnchor(i); setFocusIdx(i); } return; }
    if (e.button !== 0) return;
    if (e.shiftKey && anchor != null) {
      const [a, b] = [Math.min(anchor, i), Math.max(anchor, i)];
      const range = visible.slice(a, b + 1).map((x) => x.path);
      setSelected(new Set(e.ctrlKey || e.metaKey ? [...selected, ...range] : range));
    } else if (e.ctrlKey || e.metaKey) {
      const s = new Set(selected);
      s.has(p) ? s.delete(p) : s.add(p);
      setSelected(s);
      setAnchor(i);
    } else {
      // Click on an already-selected single item: slow second click renames, like Windows.
      if (selected.size === 1 && selected.has(p) && e.detail === 1) {
        const t = window.setTimeout(() => { if (!drag.current?.active) setRenaming(p); }, 600);
        const cancel = () => window.clearTimeout(t);
        window.addEventListener("mousedown", cancel, { once: true });
        window.addEventListener("dblclick", cancel, { once: true });
      }
      // Pressing on part of a multi-selection keeps it, so the whole group can be dragged.
      const keep = selected.has(p) && selected.size > 1;
      const paths = keep ? visible.filter((x) => selected.has(x.path)).map((x) => x.path) : [p];
      if (!keep) setSelected(new Set([p]));
      setAnchor(i);
      if (renaming !== p) drag.current = { x: e.clientX, y: e.clientY, paths, active: false, singleOnUp: keep ? p : null };
    }
    setFocusIdx(i);
    setRenaming((r) => (r && r !== p ? null : r));
  };

  // ---------- drag and drop ----------
  const searching = searchResults != null || path.startsWith(TAG_PREFIX) || path === RECENTS;
  const dragApi = useRef({ dropInto, addFavorite, refresh, entries: visible, path, searching });
  dragApi.current = { dropInto, addFavorite, refresh, entries: visible, path, searching };

  /** An item being dragged, from either side of split view. */
  const findEntry = (p: string) => dragApi.current.entries.find((x) => x.path === p) ?? splitEntries.current.find((x) => x.path === p);
  /** Split view's right side starts drags through here, so they work like the main side's. */
  const startDragFromSplit = (e: React.MouseEvent, paths: string[], entries: Entry[]) => {
    splitEntries.current = entries;
    drag.current = { x: e.clientX, y: e.clientY, paths, active: false, singleOnUp: null };
  };

  /** Finds the drop target under the pointer and whether dropping there makes sense. */
  const findTarget = (x: number, y: number, paths: string[]) => {
    const el = (document.elementFromPoint(x, y) as HTMLElement | null)?.closest<HTMLElement>("[data-drop],[data-drop-fav]") ?? null;
    if (!el) return { el: null, dest: null as string | null, fav: false };
    if (el.dataset.dropFav) return { el, dest: null, fav: true };
    const dest = el.dataset.drop!;
    const sepRe = /[\\/]$/;
    const bad = paths.some((p) => dest === p || dest.startsWith(p.replace(sepRe, "") + "/") || dest.startsWith(p.replace(sepRe, "") + "\\"));
    return bad ? { el: null, dest: null, fav: false } : { el, dest, fav: false };
  };
  const highlight = (el: HTMLElement | null) => {
    if (dropEl.current === el) return;
    dropEl.current?.classList.remove("drop-hover");
    el?.classList.add("drop-hover");
    dropEl.current = el;
  };

  /** Option/Ctrl copies, Cmd moves; otherwise copy across drives and move on the same drive, like Finder. */
  const isCopy = (e: { altKey: boolean; ctrlKey: boolean; metaKey: boolean }, paths: string[], dest: string | null) =>
    e.altKey || e.ctrlKey || (!e.metaKey && dest != null && crossesDrives(paths, dest));
  const ghostIconAsked = useRef(false);

  /** Hands the dragged files to macOS so they can be dropped into Finder, Mail, a browser and so on. */
  const dragOut = (paths: string[], move: boolean) => {
    // Items inside an archive: hand over the copies extracted when the drag began (if the mouse is
    // still held by then), so they can be dropped in Finder, Mail and other apps.
    if (paths.some((p) => p.startsWith(ARCH_PREFIX))) {
      const d = drag.current;
      if (!d || d.out) return;
      d.out = true;
      const first = findEntry(paths[0]);
      (d.prep ?? extractArchiveItems(paths)).then((temps) => {
        if (drag.current !== d || !temps.length || !first) return;
        drag.current = null;
        highlight(null);
        setGhost(null);
        nativeOut.current = temps;
        return api.startDragOut(temps, dragImage(first, temps.length), false);
      }).catch((err) => {
        const m = String(err);
        setError(/^__(wrong_)?password__/.test(m) ? "Open one of the files first to type the archive's password, then drag again." : m);
      });
      return;
    }
    const first = findEntry(paths[0]);
    drag.current = null;
    ghostIconAsked.current = false;
    highlight(null);
    setGhost(null);
    if (!first) return;
    nativeOut.current = paths;
    api.startDragOut(paths, dragImage(first, paths.length), move)
      .catch((err) => { nativeOut.current = null; console.error("drag out failed", err); });
  };

  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      const d = drag.current;
      if (!d) return;
      if (!d.active) {
        if (Math.hypot(e.clientX - d.x, e.clientY - d.y) < 6) return;
        d.active = true;
        // items inside an archive are extracted as soon as a drag starts, so they're ready
        // to hand to Finder or other apps if the pointer leaves the window
        if (d.paths.some((p) => p.startsWith(ARCH_PREFIX))) { d.prep = extractArchiveItems(d.paths); d.prep.catch(() => {}); }
      }
      // Leaving the window hands the files to macOS, so they can be dropped in Finder, Mail and other apps.
      if (inTauri && (e.clientX < 0 || e.clientY < 0 || e.clientX >= window.innerWidth || e.clientY >= window.innerHeight)) {
        dragOut(d.paths, e.metaKey);
        return;
      }
      const { el, dest, fav } = findTarget(e.clientX, e.clientY, d.paths);
      const copyMode = isCopy(e, d.paths, dest);
      // Over the folder the items are already in, a drop does nothing: don't light it up.
      const stays = dest != null && !copyMode && d.paths.every((p) => parentOf(p) === dest);
      highlight(stays ? null : el);
      const label = fav ? "Add to Favourites"
        : dest == null || stays ? null
        : dest === "::trash" ? "Move to Trash"
        : `${copyMode ? "Copy" : "Move"} to ${baseName(dest)}`;
      const first = findEntry(d.paths[0]);
      if (first && !ghostIconAsked.current) { ghostIconAsked.current = true; getIcon(first.path); } // ready for a drag out
      if (first) setGhost({ x: e.clientX, y: e.clientY, count: d.paths.length, first, label });
    };
    const onUp = (e: MouseEvent) => {
      const d = drag.current;
      drag.current = null;
      if (!d) { highlight(null); return; }
      if (!d.active) {
        if (d.singleOnUp) setSelected(new Set([d.singleOnUp])); // plain click inside a multi-selection
        return;
      }
      const { dest, fav } = findTarget(e.clientX, e.clientY, d.paths);
      highlight(null);
      setGhost(null);
      ghostIconAsked.current = false;
      const api2 = dragApi.current;
      if (fav) {
        d.paths.forEach((p) => { if (findEntry(p)?.is_dir) api2.addFavorite(p); });
        return;
      }
      if (!dest) return;
      const copyMode = isCopy(e, d.paths, dest);
      if (!copyMode && d.paths.every((p) => parentOf(p) === dest)) return; // dropped where it already is
      api2.dropInto(d.paths, dest, !copyMode);
    };
    // Some WebKit versions stop sending mousemove at the edge; leaving the page also starts the drag out.
    const onLeave = (e: MouseEvent) => {
      const d = drag.current;
      if (d?.active && inTauri && e.buttons & 1) dragOut(d.paths, e.metaKey);
    };
    // Any click clears a drop outline that outlived its drag.
    const onDown = () => { if (!drag.current?.active) highlight(null); };
    window.addEventListener("mousedown", onDown, true);
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    document.documentElement.addEventListener("mouseleave", onLeave);
    return () => {
      window.removeEventListener("mousedown", onDown, true);
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      document.documentElement.removeEventListener("mouseleave", onLeave);
    };
  }, []);

  // When a drag out of Pane ends, forget it and refresh in case the files were moved away.
  useEffect(() => {
    if (!inTauri) return;
    const un = listen<boolean>("drag-out-ended", (ev) => {
      highlight(null);
      window.setTimeout(() => { nativeOut.current = null; }, 300);
      const out = nativeOut.current;
      if (ev.payload && out) {
        // Dropped back onto Pane or a copy elsewhere: nothing changed here, so don't reload.
        Promise.all(out.map((p) => api.pathExists(p))).then((exist) => { if (exist.some((x) => !x)) dragApi.current.refresh(); });
      }
    });
    return () => { un.then((f) => f()); };
  }, []);

  // Files dragged in from Finder or other apps are copied into the folder under the pointer.
  useEffect(() => {
    if (!inTauri) return;
    // macOS keeps sending "over" while a drag is above the window; if they stop without a drop or
    // leave (it happens when a drag ends elsewhere), clear the outline instead of leaving it stuck.
    let stale = 0;
    const un = getCurrentWebview().onDragDropEvent((ev) => {
      const pl = ev.payload;
      window.clearTimeout(stale);
      if (pl.type === "over" || pl.type === "enter") stale = window.setTimeout(() => highlight(null), 600);
      const pos = "position" in pl ? pl.position : null;
      const x = pos ? pos.x / window.devicePixelRatio : 0, y = pos ? pos.y / window.devicePixelRatio : 0;
      if (pl.type === "over" || pl.type === "enter") {
        const t = findTarget(x, y, []);
        // Pane's own files coming back over the folder they came from: nothing would happen there.
        const back = nativeOut.current != null && t.dest != null && nativeOut.current.every((p) => parentOf(p) === t.dest);
        highlight(back ? null : t.el);
      } else if (pl.type === "drop") {
        const t = findTarget(x, y, pl.paths);
        highlight(null);
        if (!t.dest && !t.fav && dragApi.current.searching) return; // empty space in search results
        const dest = t.dest ?? dragApi.current.path;
        if (dest === THIS_PC || dest === RECENTS) return;
        if (t.fav) { pl.paths.forEach((p) => dragApi.current.addFavorite(p)); return; }
        if (pl.paths.every((p) => parentOf(p) === dest)) return;
        // Our own files dragged out and back in move on the same drive; files from other apps are copied.
        const own = nativeOut.current != null && nativeOut.current.length === pl.paths.length && pl.paths.every((p) => nativeOut.current!.includes(p));
        dragApi.current.dropInto(pl.paths, dest, own && !crossesDrives(pl.paths, dest));
      } else {
        highlight(null);
      }
    });
    return () => { un.then((f) => f()); };
  }, []);

  const toggleDetails = () => setDetailsOpen((v) => { saveFlag(DETAILS_KEY, !v); return !v; });
  const toggleSplit = () => {
    if (!settings.split && !splitPath) setSplitPath(path && path !== THIS_PC ? path : home || "/");
    setSettings({ split: !settings.split });
  };

  // ---------- folder sizes, worked out in the background ----------
  const sizesFor = useRef("");
  useEffect(() => {
    if (!inTauri) return;
    let buf: [string, number][] = [];
    let timer = 0;
    const un = listen<{ id: number; path: string; size: number }>("folder-size", (ev) => {
      if (ev.payload.id !== sizeSeq.current) return;
      buf.push([ev.payload.path, ev.payload.size]);
      if (!timer) timer = window.setTimeout(() => {
        const b = buf; buf = []; timer = 0;
        setDirSizes((m) => { const n = new Map(m); b.forEach(([p, s]) => n.set(p, s)); return n; });
      }, 150);
    });
    return () => { un.then((f) => f()); window.clearTimeout(timer); };
  }, []);
  useEffect(() => {
    const id = ++sizeSeq.current;
    if (sizesFor.current !== path) { sizesFor.current = path; setDirSizes(new Map()); }
    const onNetwork = vols.some((v) => v.kind === "network" && (path === v.path || path.startsWith(v.path + "/")));
    const wanted = settings.folderSizes && !atPC && searchResults == null && !onNetwork && (view === "details" || detailsOpen);
    const dirs = wanted ? entries.filter((e) => e.is_dir && (showHidden || !e.hidden)).map((e) => e.path) : [];
    if (inTauri) api.folderSizes(dirs, id).catch(() => {});
  }, [entries, settings.folderSizes, view, path, searchResults == null, showHidden, detailsOpen]);

  // ---------- keyboard ----------
  const moveFocus = (to: number, extend: boolean) => {
    if (!visible.length) return;
    const i = Math.max(0, Math.min(visible.length - 1, to));
    if (extend && anchor != null) {
      const [a, b] = [Math.min(anchor, i), Math.max(anchor, i)];
      setSelected(new Set(visible.slice(a, b + 1).map((x) => x.path)));
    } else {
      setSelected(new Set([visible[i].path]));
      setAnchor(i);
    }
    setFocusIdx(i);
    document.querySelectorAll(".row, .tile")[i]?.scrollIntoView({ block: "nearest" });
  };

  // ---------- Tools ▸: view, edit, compare, checksums, split and join ----------
  const files = selectedEntries.filter((x) => !x.is_dir || x.extension === "app" ? !x.is_dir : false);
  const oneFile = selectedEntries.length === 1 && !selectedEntries[0].is_dir ? selectedEntries[0] : null;
  const QL_FIRST = /^(jpe?g|png|gif|heic|heif|webp|tiff?|bmp|psd|raw|cr2|nef|arw|dng|mp4|mov|m4v|avi|mkv|webm|mp3|m4a|wav|aac|flac|pdf|key|pages|numbers|docx?|xlsx?|pptx?)$/;
  const tools = {
    view: !!oneFile,
    edit: !!oneFile && !QL_FIRST.test(oneFile.extension) && !/^(zip|dmg|7z|rar|iso|app|pkg|exe)$/.test(oneFile.extension),
    compare: selectedEntries.length === 2 && selectedEntries.every((x) => !x.is_dir),
    checksums: files.length > 0 && files.length === selectedEntries.length,
    verify: !!oneFile && /^(md5|sha1|sha256|sha512)$/.test(oneFile.extension),
    split: !!oneFile && oneFile.size > 1024 * 1024,
    join: !!oneFile && /\.001$/.test(oneFile.name) && !isBrowsableArchive(oneFile.name),
    test: !!oneFile && !inArchive && isArchiveName(oneFile.name) && !/\.(gz|bz2|xz|zst|lz4|lzma|z)$/i.test(oneFile.name.replace(/\.tar\.[a-z0-9]+$/i, ".tar")),
    browse: !!oneFile && !inArchive && !isBrowsableArchive(oneFile.name),
  };
  const runTool = async (tool: keyof typeof tools) => {
    const f = oneFile ?? selectedEntries.find((x) => !x.is_dir);
    switch (tool) {
      case "view":
        if (!f) return;
        // Pictures, video, PDFs and Office files look best in Quick Look; everything else opens in the viewer.
        if (QL_FIRST.test(f.extension)) api.quickLook([f.path]).catch(() => {});
        else setViewerJob({ path: f.path, mode: "view" });
        return;
      case "edit": if (f) setViewerJob({ path: f.path, mode: "edit" }); return;
      case "test": if (f) testArchive(f.path); return;
      case "browse": if (f) browseArchive(f.path); return;
      case "compare": if (selectedEntries.length === 2) setDiffPair([selectedEntries[0].path, selectedEntries[1].path]); return;
      case "checksums": setChecksumJob({ kind: "make", paths: files.map((x) => x.path) }); return;
      case "verify": if (f) setChecksumJob({ kind: "verify", path: f.path }); return;
      case "split": {
        if (!f) return;
        const answer = await ask({ title: "Split into parts", message: "Size of each part, in MB. For example 100, or 4000 for a USB drive formatted as FAT32 (its limit is 4 GB per file).", okLabel: "Split", initial: "100" });
        if (answer == null) return;
        const mb = parseFloat(String(answer).replace(",", "."));
        if (!(mb > 0)) { setError("Type a size in MB, for example 100."); return; }
        setBusyNote("Splitting…");
        try { const parts = await api.splitFile(f.path, Math.round(mb * 1024 * 1024)); await refresh(parts[0]); setError(`Made ${parts.length} parts (${baseName(parts[0])} …). To put them back together, right-click the .001 part → Tools → Join parts.`); }
        catch (e) { setError(String(e)); }
        setBusyNote(null);
        return;
      }
      case "join": {
        if (!f) return;
        setBusyNote("Joining parts…");
        try { const out = await api.joinParts(f.path); await refresh(out); }
        catch (e) { setError(String(e)); }
        setBusyNote(null);
        return;
      }
    }
  };

  // What each shortcut does. Kept in a ref so menu-driven clipboard events use the same code.
  const toOther = (move: boolean) => {
    if (!selectedPaths.length) return;
    if (!settings.split || !splitPath) { toggleSplit(); setError("Split view is open now: pick the folder on the right, then press the key again to " + (move ? "move" : "copy") + " there."); return; }
    transfer(selectedPaths, splitPath, move);
  };
  const switchTab = (step: number) => {
    const i = tabs.findIndex((t) => t.id === activeId);
    if (i >= 0 && tabs.length > 1) setActiveId(tabs[(i + step + tabs.length) % tabs.length].id);
  };
  async function runAction(id: string) {
    const a = settings.actions.find((x) => x.id === id);
    if (!a) return;
    const paths = selectedPaths.slice();
    const dir = searchResults != null || isVirtual(path) ? parentOf(paths[0] ?? home) ?? home : path;
    setBusyNote(`${a.name || "Action"}…`);
    try {
      const r = await api.runAction(a.command, dir, paths);
      if (!r.ok) setActionOut({ title: `${a.name || "The action"} didn't work`, text: r.output.trim() || "The command failed and printed nothing." });
      else if (a.output) setActionOut({ title: a.name || "Output", text: r.output.trim() || "(Nothing was printed.)" });
      void refresh();
    } catch (e) { setError(String(e)); }
    finally { setBusyNote(null); }
  }

  const actions: Record<ActionId, () => void> = {
    palette: () => setPaletteOpen(true),
    connect: () => setConnectOpen(true),
    terminal: () => setSettings({ terminal: !settings.terminal }),
    quicklook: () => { quickLookPaths(selectedPaths).catch((e) => setError(String(e))); },
    newFolder: () => newFolder(),
    copyPath: () => copyPath(),
    selectAll: () => selectAll(),
    undo: () => undo(),
    copy: () => copy(),
    cut: () => cut(),
    paste: () => paste(),
    reopenTab: () => reopenClosedTab(),
    newTab: () => openTab(),
    split: () => toggleSplit(),
    closeTab: () => closeTab(activeId),
    editAddress: () => addressRef.current?.editAddress(),
    search: () => addressRef.current?.focusSearch(),
    refresh: () => refresh(),
    delete: () => del(),
    properties: () => showProperties(),
    detailsPane: () => toggleDetails(),
    back: () => goBack(),
    forward: () => goForward(),
    up: () => goUp(),
    open: () => openSelected(),
    rename: () => startRename(),
    activityLog: () => setLogOpen(true),
    copyToOther: () => toOther(false),
    moveToOther: () => toOther(true),
    view: () => runTool("view"),
    edit: () => runTool("edit"),
    flatView: () => setFlat((v) => !v),
    filterBar: () => setQuick((q) => (q == null ? "" : q)),
    fullscreen: () => { void toggleFullscreen(); },
    newWindow: () => { void api.newWindow().catch((e) => setError(String(e))); },
    nextTab: () => switchTab(1),
    prevTab: () => switchTab(-1),
  };
  const actionsRef = useRef(actions);
  actionsRef.current = actions;

  const keyHandler = useRef<(e: KeyboardEvent) => void>(() => {});
  keyHandler.current = (e: KeyboardEvent) => {
    const t = e.target as HTMLElement;
    // Keys typed in the terminal panel belong to the terminal (its input is a hidden text box).
    if (t.closest?.(".terminal-panel")) {
      if (e.ctrlKey && e.key === "`") { e.preventDefault(); setSettings({ terminal: false }); }
      return;
    }
    if (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable || renaming || ctx || propsFor || error || chooseFor
      || optionsOpen || conflictAsk || promptAsk || confirmAsk || renameItems || scan || uninstallApp
      || paletteOpen || connectOpen || orphansOpen || organiseOpen || comparePair || logOpen || viewerJob || diffPair || checksumJob) return;
    const mod = e.ctrlKey || e.metaKey;
    const k = e.key.toLowerCase();
    // Items per row (icon views) and per column (List), measured from the layout on screen.
    const items = Array.from(document.querySelectorAll<HTMLElement>(".file-area [data-path]"));
    const across = items.length ? items.filter((x) => x.offsetTop === items[0].offsetTop).length : 1;
    const down = items.length ? items.filter((x) => x.offsetLeft === items[0].offsetLeft).length : 1;
    const isGrid = view === "xl" || view === "large" || view === "medium" || view === "small" || view === "gallery";
    const columns = fileViewMode === "columns";
    const perRow = isGrid ? Math.max(1, across) : 1;
    const sideStep = view === "list" ? Math.max(1, down) : 1;
    let handled = true;

    // Shortcuts the user can change (Options > Keyboard shortcuts).
    const action = actionFor(e);
    if (action) {
      if (action === "copy" || action === "cut" || action === "paste") clipHandledAt.current = Date.now();
      actionsRef.current[action]();
    }
    // Fixed keys: moving around the list, like Windows.
    else if (e.key === "ArrowDown") moveFocus((focusIdx ?? -1) + perRow, e.shiftKey);
    else if (e.key === "ArrowUp") moveFocus((focusIdx ?? perRow) - perRow, e.shiftKey);
    else if (columns && e.key === "ArrowRight") {
      const f = focusIdx != null ? visible[focusIdx] : undefined;
      if (f?.is_dir && f.extension !== "app") navigate(f.path, false);
    }
    else if (columns && e.key === "ArrowLeft") { const up = parentOf(path); if (up && up !== path) { pendingSelect.current = path; navigate(up, false); } }
    else if (e.key === "ArrowRight" && view !== "details") moveFocus((focusIdx ?? -1) + sideStep, e.shiftKey);
    else if (e.key === "ArrowLeft" && view !== "details") moveFocus((focusIdx ?? sideStep) - sideStep, e.shiftKey);
    else if (e.key === "Home") moveFocus(0, e.shiftKey);
    else if (e.key === "End") moveFocus(visible.length - 1, e.shiftKey);
    else if (e.key === "Escape") setSelected(new Set());
    else if (!mod && !e.altKey && e.key.length === 1 && /\S/.test(e.key)) {
      // type a letter to jump to the next item starting with it
      const start = (focusIdx ?? -1) + 1;
      const order = [...visible.slice(start), ...visible.slice(0, start)];
      const hit = order.find((x) => x.name.toLowerCase().startsWith(k));
      if (hit) moveFocus(visible.indexOf(hit), false);
    }
    else handled = false;

    if (handled) e.preventDefault();
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => keyHandler.current(e);
    // On macOS, Cmd+C / X / V may arrive through the app menu as clipboard events instead of key presses.
    const onClip = (kind: "copy" | "cut" | "paste") => (e: ClipboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.tagName === "INPUT" || t.tagName === "TEXTAREA") return;
      e.preventDefault();
      if (Date.now() - clipHandledAt.current < 300) return;
      // The app menu's Cut/Copy/Paste always work, whatever keys are set for them.
      const t2 = document.activeElement as HTMLElement | null;
      if (t2?.closest?.(".terminal-panel")) return;
      actionsRef.current[kind]();
    };
    const onMouse = (e: MouseEvent) => { if (e.button === 3) goBackRef.current(); if (e.button === 4) goFwdRef.current(); };
    const handlers = { copy: onClip("copy"), cut: onClip("cut"), paste: onClip("paste") };
    window.addEventListener("keydown", onKey);
    window.addEventListener("mouseup", onMouse);
    (Object.keys(handlers) as (keyof typeof handlers)[]).forEach((k) => document.addEventListener(k, handlers[k]));
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("mouseup", onMouse);
      (Object.keys(handlers) as (keyof typeof handlers)[]).forEach((k) => document.removeEventListener(k, handlers[k]));
    };
  }, []);
  const goBackRef = useRef(goBack); goBackRef.current = goBack;
  const goFwdRef = useRef(goForward); goFwdRef.current = goForward;

  // ---------- ⌘K: commands and places ----------
  const realFolder = !!path && !isVirtual(path) && !atTrash;
  finderRef.current = async (r) => {
    const paths = r.paths;
    if (!paths.length) return;
    const parent = parentOf(paths[0]);
    if (r.action === "open") {
      for (const p of paths) {
        const info = await api.itemInfo(p).catch(() => null);
        if (info?.is_dir && !info.is_package) openTab(p); else openLocationInNewTab(p);
      }
      return;
    }
    if (parent && parent !== path) navigate(parent, false);
    if (r.action === "compress") await compressPaths(paths);
    else if (r.action === "encrypt") await encryptPaths(paths);
    else if (r.action === "extract") {
      const archives = paths.filter((p) => isArchiveName(baseName(p)));
      if (!archives.length) setError("Those items aren't archives Pane can extract.");
      for (const a of archives) await extractPath(a);
    }
  };
  const paletteActions: PaletteAction[] = [
    { id: "newfolder", label: "New folder", shortcut: keyLabel("newFolder"), run: () => newFolder() },
    { id: "newdocx", label: "New Word document", keywords: "microsoft docx", run: () => newKind("docx") },
    { id: "newxlsx", label: "New Excel worksheet", keywords: "microsoft spreadsheet xlsx", run: () => newKind("xlsx") },
    { id: "newpptx", label: "New PowerPoint presentation", keywords: "microsoft slides pptx", run: () => newKind("pptx") },
    { id: "newtxt", label: "New text document", keywords: "txt note", run: () => newKind("txt") },
    { id: "quicklook", label: "Quick Look selected items", keywords: "preview peek space", shortcut: keyLabel("quicklook"), run: () => { quickLookPaths(selectedPaths).catch(() => {}); } },
    { id: "split", label: settings.split ? "Close split view" : "Split view", shortcut: keyLabel("split"), run: toggleSplit },
    { id: "term", label: settings.terminal ? "Hide terminal" : "Show terminal", keywords: "shell command line console", shortcut: keyLabel("terminal"), run: () => setSettings({ terminal: !settings.terminal }) },
    { id: "openterm", label: "Open in Terminal app", keywords: "shell", run: () => realFolder && guard(() => api.openIn(path, "terminal")) },
    ...(devApps.vscode ? [{ id: "vscode", label: "Open in VS Code", keywords: "code editor", run: () => realFolder && guard(() => api.openIn(path, "vscode")) }] : []),
    { id: "filters", label: "Filter by kind, size or date", keywords: "search find", run: () => setFiltersOpen(true) },
    { id: "flat", label: flat ? "Turn off flat view" : "Show files from subfolders (flat view)", keywords: "branch all recursive", shortcut: keyLabel("flatView"), run: () => setFlat((v) => !v) },
    { id: "hidden", label: showHidden ? "Hide hidden items" : "Show hidden items", keywords: "dotfiles", run: () => setShowHidden((v) => !v) },
    { id: "details", label: "Details pane", keywords: "preview info", run: toggleDetails },
    { id: "dropstack", label: "Drop Stack", keywords: "shelf collect gather basket", run: () => showStack(!stackOpen) },
    { id: "dropstack-add", label: "Add selection to Drop Stack", keywords: "shelf collect", run: () => selectedPaths.length && addToStack(selectedPaths) },
    { id: "connect", label: "Connect to server…", keywords: "smb sftp network nas ftp", shortcut: keyLabel("connect"), run: () => setConnectOpen(true) },
    { id: "organise", label: "Organise this folder…", keywords: "tidy sort downloads clean", run: () => realFolder && setOrganiseOpen(true) },
    { id: "dupes", label: "Find duplicate files…", keywords: "same copies", run: () => realFolder && setScan({ mode: "duplicates", root: path }) },
    { id: "space", label: "What's taking up space…", keywords: "disk usage size big map", run: () => realFolder && setScan({ mode: "biggest", root: path }) },
    { id: "rules", label: "Folder rules", keywords: "hazel automate tidy organize organise downloads", run: () => setRulesOpen(true) },
    { id: "log", label: "Activity log", keywords: "history operations undo errors", shortcut: keyLabel("activityLog"), run: () => setLogOpen(true) },
    { id: "orphans", label: "Leftovers of deleted apps…", keywords: "clean uninstall junk", run: () => setOrphansOpen(true) },
    { id: "trash", label: "Open Trash", keywords: "bin deleted", run: () => trashPath && navigate(trashPath, false) },
    { id: "emptytrash", label: "Empty Trash…", keywords: "bin", run: emptyTrash },
    { id: "reopen", label: "Reopen closed tab", shortcut: keyLabel("reopenTab"), run: reopenClosedTab },
    { id: "new-window", label: "New window", keywords: "window open another", run: () => { void api.newWindow(); } },
    { id: "options", label: "Options…", keywords: "settings preferences glass theme", run: () => setOptionsOpen(true) },
    { id: "updates", label: "Check for updates…", run: updater.checkNow },
    ...TAG_COLORS.map((t) => ({ id: "tag" + t.name, label: `Show items tagged ${t.name}`, keywords: "tag label colour", run: () => navigate(TAG_PREFIX + t.name, false) })),
  ];
  const palettePlaces = [
    ...favorites.map((f) => ({ path: f, kind: "favorite" as const })),
    ...locations.filter((l) => l.kind !== "drive").map((l) => ({ path: l.path, kind: "place" as const, label: l.name })),
    ...vols.map((v) => ({ path: v.path, kind: "drive" as const, label: v.name })),
    ...(paletteOpen ? loadRecent() : []).map((r) => ({ path: r, kind: "recent" as const })),
    ...entries.filter((e) => e.is_dir && e.extension !== "app" && !e.hidden).map((e) => ({ path: e.path, kind: "here" as const })),
  ];

  // ---------- render ----------
  const tabTitle = (p: string) => (p === home ? "Home" : baseName(p));
  const selBytes = selectedEntries.some((e) => e.is_dir && !dirSizes.has(e.path)) ? null
    : selectedEntries.reduce((s, e) => s + (e.is_dir ? dirSizes.get(e.path)! : e.size), 0);
  live.current.refresh = () => refresh();

  if (!tab) return <div className="app" />;

  return (
    <div className="app">
      <TitleBar
        tabs={tabs.map((t) => ({ id: t.id, title: tabTitle(t.path) }))}
        active={activeId}
        onSelect={setActiveId}
        onClose={closeTab}
        onNew={() => openTab()}
      />
      <div className="chrome">
        <AddressRow
          ref={addressRef}
          path={path}
          canBack={tab.back.length > 0}
          canForward={tab.forward.length > 0}
          canUp={parentOf(path) != null}
          onBack={goBack}
          onForward={goForward}
          onUp={goUp}
          onRefresh={() => refresh()}
          onNavigate={goToPath}
          search={search}
          onSearch={setSearch}
          searchDisabled={atPC}
        />
        <CommandBar
          hasSelection={selectedPaths.length > 0}
          singleSelection={selectedPaths.length === 1}
          canPaste={!!clipboard}
          sortKey={sortKey}
          sortAsc={sortAsc}
          view={view}
          showHidden={showHidden}
          onNewFolder={newFolder}
          onNewFile={newFile}
          onCut={cut}
          onCopy={copy}
          onPaste={paste}
          onRename={startRename}
          onDelete={del}
          onSort={(k, asc) => { setSortKey(k); setSortAsc(asc); }}
          onView={setView}
          onToggleHidden={() => setShowHidden((v) => !v)}
          onSelectAll={selectAll}
          onProperties={showProperties}
          detailsOpen={detailsOpen}
          canUndo={undoStack.length > 0}
          canCreate={realFolder}
          onUndo={undo}
          onToggleDetails={toggleDetails}
          stackOpen={stackOpen}
          groupBy={settings.groupBy}
          onGroupBy={(g) => { setSettings({ groupBy: g }); setCollapsed(new Set()); }}
          searching={searchResults != null}
          onToggleStack={() => showStack(!stackOpen)}
          onNewKind={newKind}
          split={settings.split}
          onToggleSplit={toggleSplit}
          canReopenTab={closedCount > 0}
          onReopenTab={reopenClosedTab}
          canScan={realFolder}
          onDuplicates={() => setScan({ mode: "duplicates", root: path })}
          onBigFiles={() => setScan({ mode: "biggest", root: path })}
          onCheckUpdates={updater.checkNow}
          onOptions={() => setOptionsOpen(true)}
          onNewWindow={() => { void api.newWindow().catch((e) => setError(String(e))); }}
          terminal={settings.terminal}
          onToggleTerminal={() => setSettings({ terminal: !settings.terminal })}
          filters={filtersOpen || filtersActive(filters)}
          onToggleFilters={() => { if (filtersOpen) { setFiltersOpen(false); setFilters(NO_FILTERS); } else setFiltersOpen(true); }}
          onOrganise={() => setOrganiseOpen(true)}
          onOrphans={() => setOrphansOpen(true)}
          onActivityLog={() => setLogOpen(true)}
          onRules={() => setRulesOpen(true)}
          flat={flat}
          onToggleFlat={() => setFlat((v) => !v)}
          onConnect={() => setConnectOpen(true)}
          onPalette={() => setPaletteOpen(true)}
          columns={settings.columns}
          onToggleColumn={(c: ExtraColumn) => setSettings({ columns: settings.columns.includes(c) ? settings.columns.filter((x) => x !== c) : [...settings.columns, c] })}
        />
        {(filtersOpen || filtersActive(filters)) && !isVirtual(path) && (
          <FilterBar
            filters={filters}
            onChange={setFilters}
            canSave={!!search.trim()}
            onSave={saveSearch}
            onClose={() => { setFiltersOpen(false); setFilters(NO_FILTERS); }}
          />
        )}
      </div>
      <div className="main">
        <Sidebar
          locations={locations}
          volumes={vols}
          onEject={eject}
          favorites={favorites}
          current={path}
          onNavigate={(p) => navigate(p, !(p === trashPath || isVirtual(p)))}
          onOpenInNewTab={(p) => openTab(p)}
          onOpenInNewWindow={(p) => { void api.newWindow(p).catch((e) => setError(String(e))); }}
          onAddFavorite={addFavorite}
          onRemoveFavorite={removeFavorite}
          onMoveFavorite={moveFavorite}
          showHidden={showHidden}
          onCleanDrive={cleanDrive}
          trashPath={trashPath}
          onOpenTag={(name) => navigate(TAG_PREFIX + name, false)}
          savedSearches={saved}
          onOpenSaved={openSaved}
          onRemoveSaved={(id) => setSaved(saved.filter((x) => x.id !== id))}
          onConnect={() => setConnectOpen(true)}
          cloud={cloud}
        />
        {atPC ? (
          <ThisPCView
            folders={locations.filter((l) => l.kind !== "drive" && l.kind !== "home")}
            home={locations.find((l) => l.kind === "home")}
            volumes={vols}
            favorites={favorites}
            onOpen={(p) => navigate(p, false)}
            onOpenInNewTab={(p) => openTab(p)}
          onOpenInNewWindow={(p) => { void api.newWindow(p).catch((e) => setError(String(e))); }}
            onEject={eject}
            onAddFavorite={addFavorite}
            onCleanDrive={cleanDrive}
          />
        ) : (
        <div className="content-col">
        {inArchive && (() => {
          const a = archParts(path)!;
          return (
            <div className="trash-bar">
              <span>Inside <b>{baseName(archPath(a.archive))}</b> · {zipEditable
                ? "drop or paste files here to add them; Delete removes items from the zip."
                : "read-only. Open, preview, copy or drag items out."}</span>
              <span className="cmd-spacer" />
              <button className="cmd" onClick={() => testArchive(a.archive)}>Test</button>
              {/* an archive opened from inside another one lives in Pane's cache: copy items out instead */}
              {!a.archive.includes("/Caches/Pane/") && <button className="cmd" onClick={() => guard(async () => {
                setBusyNote("Extracting…");
                try { const out = await withPw(a.archive, (pw) => api.extract(a.archive, pw)); if (out) navigate(out, false); } finally { setBusyNote(null); }
              })}>Extract all</button>}
            </div>
          );
        })()}
        {atTrash && (
          <div className="trash-bar">
            <span>Items in the Trash. Right-click one to <b>Put back</b>.</span>
            {loadError && /not permitted|denied/i.test(loadError) && (
              <button className="link-btn" onClick={() => api.open("x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles").catch(() => {})}>
                Allow Full Disk Access…
              </button>
            )}
            <span className="cmd-spacer" />
            <button className="cmd" onClick={emptyTrash} disabled={!visible.length}>Empty Trash</button>
          </div>
        )}
        {quick != null && (
          <QuickFilter value={quick} onChange={setQuick} onClose={() => setQuick(null)}
            shown={visible.length} total={(searchResults ?? entries).filter((e) => showHidden || !e.hidden).length} />
        )}
        <FileView
          entries={visible}
          currentPath={path}
          home={home}
          showHidden={showHidden}
          onGo={(dir, select) => { if (select) pendingSelect.current = select; navigate(dir, false); }}
          searchRoot={searchResults != null ? path : path.startsWith(TAG_PREFIX) || path === RECENTS ? home : null}
          extraCols={settings.columns}
          media={media}
          view={fileViewMode}
          selected={selected}
          cutPaths={new Set(clipboard?.mode === "cut" ? clipboard.paths : [])}
          renaming={renaming}
          sortKey={sortKey}
          sortAsc={sortAsc}
          emptyText={atTrash && loadError ? "macOS keeps the Trash private. To see it here, give Pane Full Disk Access (or Terminal, while testing from Terminal) in System Settings → Privacy & Security → Full Disk Access."
            : path === RECENTS && !loadError && !visible.length ? "Files you open will show up here."
            : path.startsWith(TAG_PREFIX) && !loadError && !visible.length ? "Nothing has this tag yet. Right-click files and choose Tags."
            : atTrash && !loadError ? "The Trash is empty."
            : loadError ? `Can't open this folder. ${loadError}`
            : search.trim() ? (searchBusy || searchResults == null ? "Searching…" : "No items match your search.")
            : "This folder is empty."}
          onSort={(k) => { if (k === sortKey) setSortAsc(!sortAsc); else { setSortKey(k); setSortAsc(true); } }}
          onItemMouseDown={onItemMouseDown}
          onOpen={openEntry}
          onBackgroundClick={() => { setSelected(new Set()); setRenaming(null); }}
          onMarqueeSelect={(s) => { setSelected(s); setRenaming(null); setAnchor(null); }}
          onView={setView}
          onContextMenu={(e, entry) => {
            e.preventDefault();
            if (!entry) setSelected(new Set());
            if (entry && !entry.is_dir) loadOpenWith(entry.path);
            setCtx({ x: e.clientX, y: e.clientY, onItem: !!entry });
          }}
          onRenameCommit={commitRename}
          onRenameCancel={() => setRenaming(null)}
          dirSizes={dirSizes}
          groups={groups}
          onToggleGroup={(k) => setCollapsed((c) => { const n = new Set(c); if (n.has(k)) n.delete(k); else n.add(k); return n; })}
          highlight={searchResults != null && search.trim() ? highlightWords(search) : undefined}
          snippets={snippets}
        />
        </div>
        )}
        {settings.split && splitPath && (
          <SplitPane
            path={splitPath}
            showHidden={showHidden}
            refreshTick={refreshTick}
            liveTick={splitLive}
            onPath={setSplitPath}
            onClose={toggleSplit}
            onStartDrag={startDragFromSplit}
            onOpenInMain={(p) => navigate(p)}
            onCompare={() => realFolder && setComparePair({ left: path, right: splitPath })}
          />
        )}
        {detailsOpen && !atPC && <DetailsPane selected={selectedEntries} folderPath={path} folderCount={visible.length} dirSizes={dirSizes} />}
        {stackOpen && (
          <DropStack
            items={stack}
            target={realFolder ? path : null}
            targetName={baseName(path)}
            onCopyHere={() => { if (realFolder) transfer(stack, path, false); }}
            onMoveHere={() => { if (realFolder) { const moving = stack; setStack(() => []); transfer(moving, path, true); } }}
            onRemove={(ps) => setStack((cur) => cur.filter((p) => !ps.includes(p)))}
            onClear={() => setStack(() => [])}
            onClose={() => showStack(false)}
            onReveal={(p) => openLocationInNewTab(p)}
            onStartDrag={startDragFromSplit}
          />
        )}
      </div>
      {settings.terminal && (
        <TerminalPanel
          cwd={realFolder ? path : home}
          follow={settings.terminalFollow}
          onFollow={(v) => setSettings({ terminalFollow: v })}
          height={settings.terminalHeight}
          onHeight={(h) => setSettings({ terminalHeight: h })}
          onClose={() => setSettings({ terminal: false })}
        />
      )}
      <StatusBar
        count={atPC ? locations.filter((l) => l.kind !== "drive").length + vols.length : visible.length}
        selectedCount={selectedPaths.length}
        selectedBytes={selBytes}
        note={busyNote ?? (searchResults == null ? null
          : flat && !search.trim() ? (searchBusy ? `Listing every file in ${baseName(path)} and subfolders…` : searchTruncated ? "Showing the first 10,000 files" : `Every file in ${baseName(path)} and its subfolders (flat view)`)
          : searchBusy ? `Searching ${baseName(path)} and subfolders…`
          : searchTruncated ? "Showing the first 10,000 results"
          : `Search results in ${baseName(path)} and subfolders`)}
        view={view}
        onView={setView}
      />

      <ContextMenu
        state={ctx}
        canPaste={!!clipboard}
        single={selectedPaths.length === 1}
        filesOnly={selectedEntries.length > 0 && selectedEntries.every((e) => !e.is_dir)}
        singleFolder={selectedEntries.length === 1 && selectedEntries[0].is_dir && selectedEntries[0].extension !== "app"}
        isFavorite={selectedPaths.length === 1 && favorites.includes(selectedPaths[0])}
        currentIsFavorite={favorites.includes(path)}
        undoLabel={undoStack.length ? undoLabel(undoStack[undoStack.length - 1]) : null}
        inSearch={searching}
        onOpenLocation={() => {
          const target = selectedPaths[0];
          const parent = target ? parentOf(target) : null;
          if (!target || !parent) return;
          if (parent === path) { setSearch(""); setSelected(new Set([target])); return; }
          pendingSelect.current = target;
          navigate(parent, false);
        }}
        onUndo={undo}
        openWithApps={openWithApps}
        onClose={() => setCtx(null)}
        onOpen={openSelected}
        onOpenWith={openWith}
        onChooseApp={chooseApp}
        onOpenInNewTab={() => selectedPaths[0] && openTab(selectedPaths[0])}
        onOpenInNewWindow={() => selectedPaths[0] && void api.newWindow(selectedPaths[0]).catch((e) => setError(String(e)))}
        onQuickLook={() => { quickLookPaths(selectedPaths).catch((e) => setError(String(e))); }}
        onOpenLocationInNewTab={() => selectedPaths[0] && openLocationInNewTab(selectedPaths[0])}
        onToggleFavorite={() => selectedPaths[0] && toggleFavorite(selectedPaths[0])}
        onToggleCurrentFavorite={() => toggleFavorite(path)}
        onCut={cut}
        onCopy={copy}
        onPaste={paste}
        onRename={startRename}
        onDelete={del}
        onCopyPath={copyPath}
        onProperties={showProperties}
        onNewFolder={newFolder}
        onNewFile={newFile}
        onRefresh={() => refresh()}
        onNewKind={newKind}
        devApps={devApps}
        onOpenIn={openIn}
        isArchive={isArchive}
        isApp={isApp}
        onUninstall={() => setUninstallApp(selectedPaths[0])}
        onExtract={extractSelected}
        onCompress={compressSelected}
        onEncrypt={encryptSelected}
        onAddToStack={() => addToStack(selectedPaths)}
        canDecrypt={selEncrypted}
        onDecrypt={extractSelected}
        inTrash={atTrash}
        onPutBack={putBack}
        onEmptyTrash={emptyTrash}
        onShare={share}
        onSendTo={sendTo}
        imagesOnly={imagesOnly}
        onImage={imageAction}
        canCombinePdf={canCombinePdf}
        canSplitPdf={canSplitPdf}
        onCombinePdf={combinePdf}
        onSplitPdf={splitPdf}
        tagState={tagState}
        onTag={setTag}
        onNewTag={newTag}
        onOrganise={() => setOrganiseOpen(true)}
        realFolder={realFolder}
        tools={tools}
        onTool={(t) => { void runTool(t); }}
        actions={settings.actions.filter((a) => actionFits(a, selectedEntries))}
        onAction={(id) => { void runAction(id); }}
      />
      {viewerJob && <Suspense fallback={null}><FileViewer job={viewerJob} onClose={() => setViewerJob(null)} onSaved={() => { void refresh(); }} confirm={confirm} /></Suspense>}
      {diffPair && <Suspense fallback={null}><DiffDialog pair={diffPair} onClose={() => setDiffPair(null)} /></Suspense>}
      <ChecksumDialog job={checksumJob} onClose={() => setChecksumJob(null)} onSaved={(p) => { setChecksumJob(null); void refresh(p); }} />
      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} actions={paletteActions} places={palettePlaces} home={home}
        onGo={(p) => { goToPath(p).then((ok) => { if (!ok) setError(`Can't find ${p}.`); }); }} />
      <ConnectDialog open={connectOpen} onClose={() => setConnectOpen(false)}
        onConnected={(p, url) => {
          setConnectOpen(false);
          if (p) navigate(p, false);
          else setError(`Connecting to ${url}. macOS will ask for your name and password if the server needs them; it then appears under This PC.`);
          window.setTimeout(refreshVolumes, 2500);
        }} />
      <ActivityLog open={logOpen} onClose={() => setLogOpen(false)} onShow={(p) => { goToPath(p); }} />
      <OrphansDialog open={orphansOpen} home={home} onClose={() => setOrphansOpen(false)}
        onDone={(msg) => { setOrphansOpen(false); setError(msg); }} />
      <OrganiseDialog folder={organiseOpen && realFolder ? path : null} entries={entries} onClose={() => setOrganiseOpen(false)} onOrganise={organise} />
      <CompareDialog pair={comparePair} onClose={() => setComparePair(null)} onCopy={copyAcross}
        onTrash={async (paths) => { await guard(() => api.trash(paths)); await refresh(); setSplitLive((t) => t + 1); }} />
      <PropertiesDialog
        paths={propsFor}
        onClose={() => setPropsFor(null)}
        onRename={renameFromProps}
        onReveal={openLocationInNewTab}
        onChooseApp={(p) => { loadOpenWith(p).catch(() => {}); setChooseFor([p]); }}
        onChanged={() => refresh()}
      />
      <TransferDialog
        active={transferring}
        waiting={waiting}
        paused={paused}
        onPause={pauseTransfers}
        onCancel={cancelTransfer}
        onCancelAll={cancelAllTransfers}
      />
      <ConflictDialog ask={conflictAsk} onClose={() => setConflictAsk(null)} />
      <UpdateDialog
        state={updater.state}
        open={updater.open}
        auto={updater.auto}
        onInstall={updater.install}
        onRestart={updater.restart}
        onClose={updater.close}
        onSkip={updater.skip}
      />
      <UninstallDialog
        app={uninstallApp}
        home={home}
        onClose={() => setUninstallApp(null)}
        onDone={async (summary) => { setUninstallApp(null); setSelected(new Set()); await refresh(); setRefreshTick((t) => t + 1); setError(summary); }}
      />
      <PromptDialog ask={promptAsk} onClose={() => setPromptAsk(null)} />
      <SecureZipDialog ask={secureAsk} onClose={() => setSecureAsk(null)} />
      <RulesDialog open={rulesOpen} rules={rules} onChange={setRules} currentFolder={realFolder ? path : null} home={home}
        onRunNow={(rs) => runRules(rs)} onClose={() => setRulesOpen(false)} />
      <BatchRenameDialog items={renameItems} onClose={() => setRenameItems(null)} onApply={applyBatchRename} />
      <ScanDialog
        scan={scan}
        onClose={() => setScan(null)}
        onShow={showItem}
        onTrash={async (paths) => { await guard(() => api.trash(paths)); await refresh(); }}
      />
      <OptionsDialog
        open={optionsOpen}
        settings={settings}
        onChange={setSettings}
        autoUpdate={updater.auto}
        onAutoUpdate={updater.setAuto}
        onCheckUpdates={() => { setOptionsOpen(false); updater.checkNow(); }}
        onClose={() => setOptionsOpen(false)}
        onError={setError}
      />
      {ghost && (
        <div className="drag-ghost" style={{ left: ghost.x + 14, top: ghost.y + 14 }}>
          <div className="drag-icon">
            <FileIcon isDir={ghost.first.is_dir} ext={ghost.first.extension} size={40} path={ghost.first.path} />
            {ghost.count > 1 && <span className="drag-count">{ghost.count}</span>}
          </div>
          {ghost.label && <div className="drag-label">{ghost.label}</div>}
        </div>
      )}
      <Dialog open={!!actionOut} onOpenChange={(_, d) => { if (!d.open) setActionOut(null); }}>
        <DialogSurface style={{ maxWidth: 640 }}>
          <DialogBody>
            <DialogTitle>{actionOut?.title}</DialogTitle>
            <DialogContent><pre className="action-out">{actionOut?.text}</pre></DialogContent>
            <DialogActions>
              <Button onClick={() => { void navigator.clipboard?.writeText(actionOut?.text ?? ""); }}>Copy</Button>
              <Button appearance="primary" onClick={() => setActionOut(null)}>Close</Button>
            </DialogActions>
          </DialogBody>
        </DialogSurface>
      </Dialog>
      <OpenWithDialog
        files={chooseFor}
        suggested={chooseFor?.[0] ? appsCache.current.get(chooseFor[0]) ?? [] : []}
        onClose={() => setChooseFor(null)}
        onOpen={(app) => { const files = chooseFor ?? []; setChooseFor(null); guard(() => api.openWith(files, app)); }}
      />
      <Dialog open={!!confirmAsk} onOpenChange={(_, d) => { if (!d.open) { confirmAsk?.resolve(false); setConfirmAsk(null); } }}>
        <DialogSurface style={{ maxWidth: 440 }}>
          <DialogBody>
            <DialogTitle>{confirmAsk?.title}</DialogTitle>
            <DialogContent>{confirmAsk?.message}</DialogContent>
            <DialogActions>
              <Button appearance="primary" onClick={() => { confirmAsk?.resolve(true); setConfirmAsk(null); }}>{confirmAsk?.okLabel}</Button>
              <Button onClick={() => { confirmAsk?.resolve(false); setConfirmAsk(null); }}>Cancel</Button>
            </DialogActions>
          </DialogBody>
        </DialogSurface>
      </Dialog>
      <Dialog open={!!error} onOpenChange={(_, d) => { if (!d.open) setError(null); }}>
        <DialogSurface style={{ maxWidth: 420 }}>
          <DialogBody>
            <DialogTitle>Pane</DialogTitle>
            <DialogContent className="pre-line">{error}</DialogContent>
            <DialogActions><Button appearance="primary" onClick={() => setError(null)}>OK</Button></DialogActions>
          </DialogBody>
        </DialogSurface>
      </Dialog>
    </div>
  );
}
