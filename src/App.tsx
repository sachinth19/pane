import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Dialog, DialogSurface, DialogBody, DialogTitle, DialogContent, DialogActions, Button,
} from "@fluentui/react-components";
import { api, cachedIcon, cachedTypeIcon, getIcon, inTauri, startSearch } from "./api";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { listen } from "@tauri-apps/api/event";
import type { AppInfo, ConflictChoice, Entry, Location, NewFileKind, Properties, Volume } from "./api";
import type { Clipboard, SortKey, Tab, ViewMode } from "./types";
import { useSettings, folderView, saveFolderView, loadTabs, saveTabs } from "./settings";
import { useUpdater } from "./updater";
import { baseName, parentOf, typeLabel, THIS_PC, setBootName } from "./format";
import { TitleBar } from "./components/TitleBar";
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

/** Archives Pane can extract (with the bsdtar that comes with macOS). */
const isArchiveName = (name: string) => /\.(zip|rar|7z|tar|tgz|tbz2?|txz|cpio|xar|tar\.(gz|bz2|xz))$/i.test(name);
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
  const [uninstallApp, setUninstallApp] = useState<string | null>(null);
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
  const [props, setProps] = useState<Properties | "loading" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [favorites, setFavorites] = useState<string[]>(loadFavorites);
  const [openWithApps, setOpenWithApps] = useState<AppInfo[] | null>(null);
  const [chooseFor, setChooseFor] = useState<string[] | null>(null);
  const appsCache = useRef(new Map<string, AppInfo[]>());
  const [detailsOpen, setDetailsOpen] = useState(() => loadFlag(DETAILS_KEY));
  const [transferring, setTransferring] = useState(false);
  const [undoStack, setUndoStack] = useState<UndoOp[]>([]);
  const [searchResults, setSearchResults] = useState<Entry[] | null>(null);
  const [searchBusy, setSearchBusy] = useState(false);
  const [searchTruncated, setSearchTruncated] = useState(false);
  const [searchNonce, setSearchNonce] = useState(0);
  const pendingSelect = useRef<string | null>(null);
  const pushUndo = (op: UndoOp) => setUndoStack((s) => [...s.slice(-49), op]);
  const [ghost, setGhost] = useState<DragGhost | null>(null);
  const drag = useRef<{ x: number; y: number; paths: string[]; active: boolean; singleOnUp: string | null } | null>(null);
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
    if (tabs.length) saveTabs(tabs.map((t) => t.path), Math.max(0, tabs.findIndex((t) => t.id === activeId)));
  }, [tabs, activeId]);

  // ---------- loading ----------
  const load = useCallback(async (dir: string, selectPath?: string, rename?: boolean) => {
    const seq = ++loadSeq.current;
    try {
      const list = await api.listDir(dir);
      if (seq !== loadSeq.current) return;
      setEntries(list);
      setLoadError(null);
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

  useEffect(() => {
    if (!path) return;
    setSelected(new Set());
    setAnchor(null);
    setFocusIdx(null);
    setRenaming(null);
    setSearch("");
    if (path === THIS_PC) { setEntries([]); setLoadError(null); pendingSelect.current = null; return; }
    load(path, pendingSelect.current ?? undefined);
    pendingSelect.current = null;
  }, [path, activeId, load]);

  // Search the current folder and every subfolder (like Windows Explorer), streaming results in.
  useEffect(() => {
    const q = search.trim();
    if (!q || !path || path === THIS_PC) { setSearchResults(null); setSearchBusy(false); setSearchTruncated(false); return; }
    let cancel: (() => void) | null = null;
    const t = window.setTimeout(() => {
      setSearchResults([]);
      setSearchBusy(true);
      setSearchTruncated(false);
      setSelected(new Set());
      cancel = startSearch(path, q, showHidden, (items, done, truncated) => {
        if (items.length) setSearchResults((r) => [...(r ?? []), ...items]);
        if (done) { setSearchBusy(false); setSearchTruncated(truncated); }
      });
    }, 250);
    return () => { window.clearTimeout(t); cancel?.(); };
  }, [search, path, showHidden, searchNonce]);

  // Refresh when the window regains focus, so changes made elsewhere show up.
  useEffect(() => {
    const onFocus = () => { if (path && path !== THIS_PC && !renaming) load(path); };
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
  const visible = useMemo(() => {
    const source = searchResults ?? entries;
    const list = source.filter((e) => showHidden || !e.hidden);
    const folderOf = (e: Entry) => e.path.slice(0, Math.max(e.path.lastIndexOf("/"), e.path.lastIndexOf("\\")));
    const dir = sortAsc ? 1 : -1;
    const sizeOf = (e: Entry) => (e.is_dir ? dirSizes.get(e.path) ?? 0 : e.size);
    const cmp = (a: Entry, b: Entry): number => {
      switch (sortKey) {
        case "modified": return ((a.modified ?? 0) - (b.modified ?? 0)) * dir;
        case "size": return (sizeOf(a) - sizeOf(b)) * dir;
        case "type": return typeLabel(a.is_dir, a.extension).localeCompare(typeLabel(b.is_dir, b.extension)) * dir;
        case "folder": return folderOf(a).localeCompare(folderOf(b), undefined, { numeric: true }) * dir;
        default: return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" }) * dir;
      }
    };
    // Windows keeps folders together, before files.
    return list.sort((a, b) => (a.is_dir !== b.is_dir ? (a.is_dir ? -1 : 1) : cmp(a, b) || a.name.localeCompare(b.name)));
  }, [entries, searchResults, showHidden, sortKey, sortAsc, sortKey === "size" ? dirSizes : null]);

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

  const goBack = () => tab?.back.length && updateTab((t) => ({
    ...t, path: t.back[t.back.length - 1], back: t.back.slice(0, -1), forward: [t.path, ...t.forward],
  }));
  const goForward = () => tab?.forward.length && updateTab((t) => ({
    ...t, path: t.forward[0], forward: t.forward.slice(1), back: [...t.back, t.path],
  }));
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

  const openEntry = (e: Entry) => {
    if (e.is_dir && e.extension !== "app") navigate(e.path, false);
    else guard(() => api.open(e.path));
  };
  const openSelected = () => {
    if (selectedEntries.length === 1) openEntry(selectedEntries[0]);
    else selectedEntries.filter((e) => !e.is_dir).forEach(openEntry);
  };

  const cut = () => selectedPaths.length && setClipboard({ mode: "cut", paths: selectedPaths });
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
    if (!paths.length || dest === THIS_PC) return;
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
    if (!clipboard || path === THIS_PC) return;
    const { mode, paths } = clipboard;
    if (mode === "cut") setClipboard(null);
    await transfer(paths, path, mode === "cut");
  };
  const del = () => selectedPaths.length && guard(async () => {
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
  const newFolder = () => path !== THIS_PC && guard(async () => {
    setSearch(""); const p = await api.createFolder(path); pushUndo({ kind: "create", path: p, folder: true }); await load(path, p, true);
  });
  /** New ▸ Word document, Excel worksheet, text file… named like Windows, ready to rename. */
  const newKind = (kind: NewFileKind) => path !== THIS_PC && guard(async () => {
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
  const extractSelected = async () => {
    const e = selectedEntries[0];
    if (!e) return;
    let password: string | undefined;
    for (;;) {
      setBusyNote(`Extracting ${e.name}…`);
      try {
        const out = await api.extract(e.path, password);
        setBusyNote(null);
        await refresh(out);
        return;
      } catch (err) {
        setBusyNote(null);
        const msg = String(err);
        if (msg !== "__password__" && msg !== "__wrong_password__") { setError(msg); return; }
        const pw = await ask({
          title: "Password needed",
          message: msg === "__wrong_password__" ? <>That password didn't work for <b>{e.name}</b>. Try again:</> : <><b>{e.name}</b> is protected with a password.</>,
          okLabel: "Extract",
          password: true,
        });
        if (pw == null) return;
        password = pw;
      }
    }
  };
  const compressSelected = async () => {
    const items = selectedPaths;
    if (!items.length) return;
    const pw = await ask({
      title: "Compress to ZIP file",
      message: <>Make a .zip of {items.length === 1 ? <b>{baseName(items[0])}</b> : `${items.length} items`}. Add a password if you like:</>,
      note: "Leave it empty for no password. Zip passwords use the standard zip protection, which Mac and Windows can open but which isn't strong; don't rely on it for very sensitive files.",
      okLabel: "Compress",
      password: true,
      allowEmpty: true,
      confirm: true,
    });
    if (pw == null) return;
    setBusyNote("Compressing…");
    try {
      const out = await api.compressZip(items, pw || undefined);
      setBusyNote(null);
      pushUndo({ kind: "create", path: out, folder: false });
      await refresh(out);
    } catch (e) {
      setBusyNote(null);
      setError(String(e));
    }
  };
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
    const text = (selectedPaths.length ? selectedPaths : [path]).map((p) => `"${p}"`).join("\n");
    navigator.clipboard?.writeText(text).catch(() => {});
  };
  const showProperties = async () => {
    const target = selectedPaths.length === 1 ? selectedPaths[0] : path;
    setProps("loading");
    try { setProps(await api.properties(target)); }
    catch (e) { setProps(null); setError(String(e)); }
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
  const dragApi = useRef({ dropInto, addFavorite, refresh, entries: visible, path });
  dragApi.current = { dropInto, addFavorite, refresh, entries: visible, path };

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
      }
      // Leaving the window hands the files to macOS, so they can be dropped in Finder, Mail and other apps.
      if (inTauri && (e.clientX < 0 || e.clientY < 0 || e.clientX >= window.innerWidth || e.clientY >= window.innerHeight)) {
        dragOut(d.paths, e.metaKey);
        return;
      }
      const { el, dest, fav } = findTarget(e.clientX, e.clientY, d.paths);
      highlight(el);
      const copyMode = isCopy(e, d.paths, dest);
      const parent = d.paths[0] ? parentOf(d.paths[0]) : null;
      const label = fav ? "Add to Favourites"
        : dest == null ? null
        : !copyMode && dest === parent ? null
        : `${copyMode ? "Copy" : "Move"} to ${baseName(dest)}`;
      const first = findEntry(d.paths[0]);
      if (first && !ghostIconAsked.current) { ghostIconAsked.current = true; getIcon(first.path); } // ready for a drag out
      if (first) setGhost({ x: e.clientX, y: e.clientY, count: d.paths.length, first, label });
    };
    const onUp = (e: MouseEvent) => {
      const d = drag.current;
      drag.current = null;
      if (!d) return;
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
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    document.documentElement.addEventListener("mouseleave", onLeave);
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      document.documentElement.removeEventListener("mouseleave", onLeave);
    };
  }, []);

  // When a drag out of Pane ends, forget it and refresh in case the files were moved away.
  useEffect(() => {
    if (!inTauri) return;
    const un = listen<boolean>("drag-out-ended", (ev) => {
      window.setTimeout(() => { nativeOut.current = null; }, 300);
      if (ev.payload) dragApi.current.refresh();
    });
    return () => { un.then((f) => f()); };
  }, []);

  // Files dragged in from Finder or other apps are copied into the folder under the pointer.
  useEffect(() => {
    if (!inTauri) return;
    const un = getCurrentWebview().onDragDropEvent((ev) => {
      const pl = ev.payload;
      const pos = "position" in pl ? pl.position : null;
      const x = pos ? pos.x / window.devicePixelRatio : 0, y = pos ? pos.y / window.devicePixelRatio : 0;
      if (pl.type === "over" || pl.type === "enter") {
        highlight(findTarget(x, y, []).el);
      } else if (pl.type === "drop") {
        const t = findTarget(x, y, pl.paths);
        highlight(null);
        const dest = t.dest ?? dragApi.current.path;
        if (dest === THIS_PC) return;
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

  const keyHandler = useRef<(e: KeyboardEvent) => void>(() => {});
  keyHandler.current = (e: KeyboardEvent) => {
    const t = e.target as HTMLElement;
    if (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || renaming || ctx || props || error || chooseFor
      || optionsOpen || conflictAsk || promptAsk || confirmAsk || renameItems || scan || uninstallApp) return;
    const mod = e.ctrlKey || e.metaKey;
    const k = e.key.toLowerCase();
    // Items per row (icon views) and per column (List), measured from the layout on screen.
    const items = Array.from(document.querySelectorAll<HTMLElement>(".file-area [data-path]"));
    const across = items.length ? items.filter((x) => x.offsetTop === items[0].offsetTop).length : 1;
    const down = items.length ? items.filter((x) => x.offsetLeft === items[0].offsetLeft).length : 1;
    const isGrid = view === "xl" || view === "large" || view === "medium" || view === "small";
    const perRow = isGrid ? Math.max(1, across) : 1;
    const sideStep = view === "list" ? Math.max(1, down) : 1;
    let handled = true;

    if (mod && e.shiftKey && k === "n") newFolder();
    else if (mod && e.shiftKey && k === "c") copyPath();
    else if (mod && k === "a") selectAll();
    else if (mod && !e.shiftKey && k === "z") undo();
    else if (mod && (k === "c" || k === "x" || k === "v")) {
      clipHandledAt.current = Date.now();
      k === "c" ? copy() : k === "x" ? cut() : paste();
    }
    else if (mod && e.shiftKey && k === "t") reopenClosedTab();
    else if (mod && k === "t") openTab();
    else if (mod && e.key === "\\") toggleSplit();
    else if (e.ctrlKey && k === "w") closeTab(activeId);
    else if ((mod && k === "l") || (e.altKey && k === "d")) addressRef.current?.editAddress();
    else if (mod && (k === "f" || k === "e")) addressRef.current?.focusSearch();
    else if (mod && k === "r") refresh();
    else if (mod && e.key === "Backspace") del();
    else if (e.altKey && e.key === "Enter") showProperties();
    else if (e.altKey && e.shiftKey && k === "p") toggleDetails();
    else if (e.altKey && e.key === "ArrowLeft") goBack();
    else if (e.altKey && e.key === "ArrowRight") goForward();
    else if (e.altKey && e.key === "ArrowUp") goUp();
    else if (e.key === "Backspace") goBack();
    else if (e.key === "Enter") openSelected();
    else if (e.key === "F2") startRename();
    else if (e.key === "F5") refresh();
    else if (e.key === "Delete") del();
    else if (e.key === "ArrowDown") moveFocus((focusIdx ?? -1) + perRow, e.shiftKey);
    else if (e.key === "ArrowUp") moveFocus((focusIdx ?? perRow) - perRow, e.shiftKey);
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
      keyHandler.current(new KeyboardEvent("keydown", { key: kind === "copy" ? "c" : kind === "cut" ? "x" : "v", ctrlKey: true }));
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
          onNavigate={(p) => navigate(p)}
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
          canCreate={!atPC}
          onUndo={undo}
          onToggleDetails={toggleDetails}
          onNewKind={newKind}
          split={settings.split}
          onToggleSplit={toggleSplit}
          canReopenTab={closedCount > 0}
          onReopenTab={reopenClosedTab}
          canScan={!atPC}
          onDuplicates={() => setScan({ mode: "duplicates", root: path })}
          onBigFiles={() => setScan({ mode: "biggest", root: path })}
          onCheckUpdates={updater.checkNow}
          onOptions={() => setOptionsOpen(true)}
        />
      </div>
      <div className="main">
        <Sidebar
          locations={locations}
          volumes={vols}
          onEject={eject}
          favorites={favorites}
          current={path}
          onNavigate={(p) => navigate(p)}
          onOpenInNewTab={(p) => openTab(p)}
          onAddFavorite={addFavorite}
          onRemoveFavorite={removeFavorite}
          onMoveFavorite={moveFavorite}
          showHidden={showHidden}
          onCleanDrive={cleanDrive}
        />
        {atPC ? (
          <ThisPCView
            folders={locations.filter((l) => l.kind !== "drive" && l.kind !== "home")}
            home={locations.find((l) => l.kind === "home")}
            volumes={vols}
            favorites={favorites}
            onOpen={(p) => navigate(p, false)}
            onOpenInNewTab={(p) => openTab(p)}
            onEject={eject}
            onAddFavorite={addFavorite}
            onCleanDrive={cleanDrive}
          />
        ) : (
        <FileView
          entries={visible}
          currentPath={path}
          searchRoot={searchResults != null ? path : null}
          view={view}
          selected={selected}
          cutPaths={new Set(clipboard?.mode === "cut" ? clipboard.paths : [])}
          renaming={renaming}
          sortKey={sortKey}
          sortAsc={sortAsc}
          emptyText={loadError ? `Can't open this folder. ${loadError}`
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
        />
        )}
        {settings.split && splitPath && (
          <SplitPane
            path={splitPath}
            showHidden={showHidden}
            refreshTick={refreshTick}
            onPath={setSplitPath}
            onClose={toggleSplit}
            onStartDrag={startDragFromSplit}
            onOpenInMain={(p) => navigate(p)}
          />
        )}
        {detailsOpen && !atPC && <DetailsPane selected={selectedEntries} folderPath={path} folderCount={visible.length} dirSizes={dirSizes} />}
      </div>
      <StatusBar
        count={atPC ? locations.filter((l) => l.kind !== "drive").length + vols.length : visible.length}
        selectedCount={selectedPaths.length}
        selectedBytes={selBytes}
        note={busyNote ?? (searchResults == null ? null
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
        inSearch={searchResults != null}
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
      />
      <PropertiesDialog props={props} onClose={() => setProps(null)} />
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
