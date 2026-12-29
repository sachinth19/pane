import type { GroupBy } from "./types";
// Pane's options, remembered between launches (Options window: ⋯ > Options).
import { useEffect, useState } from "react";
import type { ViewMode } from "./types";

/** A shell command on the right-click menu (Options > Custom actions). */
export interface CustomAction {
  id: string;
  name: string;
  command: string;
  appliesTo: "files" | "folders" | "both";
  /** Comma-separated; empty means any. */
  extensions: string;
  /** Show what the command printed, even when it worked. */
  output: boolean;
}

export interface Settings {
  /** Right-click > Actions. */
  actions: CustomAction[];
  /** Group by (View > Sort > Group by). */
  groupBy: GroupBy;
  /** Searches skip node_modules, .git, caches and similar folders. */
  searchSkipJunk: boolean;
  /** Open the same tabs as last time. */
  reopenTabs: boolean;
  /** Deleting an app opens the Uninstall window, to remove its leftover files too. */
  uninstallOnDelete: boolean;
  /** Work out folder sizes in Details view. */
  folderSizes: boolean;
  /** Each folder keeps its own view; otherwise every folder uses `defaultView`. */
  viewPerFolder: boolean;
  defaultView: ViewMode;
  /** Show two folders side by side. */
  split: boolean;
  /** Light, dark, black (dark with pure black instead of grey), or whatever macOS uses. */
  theme: "system" | "light" | "dark" | "black";
  /** See-through window with the desktop blurred behind it. */
  glass: boolean;
  /** How solid Pane's panels are in glass mode: 0.2 (very clear) to 0.9 (almost solid). */
  glassAlpha: number;
  /** Frosted: the desktop is blurred behind Pane. Clear: no blur, like a see-through Terminal. */
  glassBlur: "frosted" | "clear";
  /** Shortcut that brings Pane to the front from any app, e.g. "Alt+E"; empty for none. */
  globalShortcut: string;
  /** Keys the user changed (Options > Keyboard shortcuts); missing actions use the defaults. */
  shortcuts: import("./keymap").Overrides;
  /** Total/Double Commander function keys: F3 view, F4 edit, F5 copy, F6 move, F7 new folder, F8 delete. */
  commanderKeys: boolean;
  /** Closing the window hides Pane instead of quitting, so the shortcut keeps working. */
  keepRunning: boolean;
  /** Extra columns in Details view. */
  columns: ExtraColumn[];
  /** Terminal panel at the bottom: shown, its height, and whether it follows the folder. */
  terminal: boolean;
  terminalHeight: number;
  terminalFollow: boolean;
}

export type ExtraColumn = "created" | "tags" | "dimensions" | "duration";

const KEY = "pane.settings";
const DEFAULTS: Settings = { actions: [], groupBy: "none", searchSkipJunk: true, reopenTabs: true, uninstallOnDelete: true, folderSizes: true, viewPerFolder: false, defaultView: "large", split: false, theme: "black", glass: false, glassAlpha: 0.6, glassBlur: "frosted",
  globalShortcut: "Alt+E", shortcuts: {}, commanderKeys: false, keepRunning: true, columns: ["tags"], terminal: false, terminalHeight: 240, terminalFollow: true };

/** Settings as saved; also used by the window frame for the theme before the app starts. */
export function loadSettings(): Settings { return load(); }
export const SETTINGS_EVENT = "pane-settings";

function load(): Settings {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    // 1.1 switched everyone to the Black theme once (glass can still be turned on in Options).
    if (saved.lookVersion !== 2) {
      Object.assign(saved, { theme: "black", glass: false, lookVersion: 2 });
      try { localStorage.setItem(KEY, JSON.stringify(saved)); } catch { /* storage unavailable */ }
    }
    // Earlier versions stored only the view.
    const oldView = localStorage.getItem("pane.view") as ViewMode | null;
    return { ...DEFAULTS, ...(oldView ? { defaultView: oldView } : {}), ...saved };
  } catch {
    return DEFAULTS;
  }
}

export function useSettings() {
  const [settings, setState] = useState<Settings>(load);
  // A change made in another Pane window shows up here too.
  useEffect(() => {
    const on = (e: StorageEvent) => { if (e.key === KEY) setState(load()); };
    window.addEventListener("storage", on);
    return () => window.removeEventListener("storage", on);
  }, []);
  const set = (patch: Partial<Settings>) => setState((s) => {
    const next = { ...s, ...patch };
    try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* storage unavailable */ }
    // Let the window frame (theme, glass) follow along.
    window.setTimeout(() => window.dispatchEvent(new CustomEvent(SETTINGS_EVENT, { detail: next })), 0);
    return next;
  });
  return [settings, set] as const;
}

// ---------- per-folder views ----------
const VIEWS_KEY = "pane.folderViews";
let folderViews: Record<string, ViewMode> | null = null;
function views(): Record<string, ViewMode> {
  if (!folderViews) {
    try { folderViews = JSON.parse(localStorage.getItem(VIEWS_KEY) ?? "{}"); } catch { folderViews = {}; }
  }
  return folderViews!;
}
export const folderView = (path: string): ViewMode | undefined => views()[path];
export function saveFolderView(path: string, v: ViewMode) {
  const all = views();
  all[path] = v;
  // keep the list from growing forever
  const keys = Object.keys(all);
  if (keys.length > 2000) delete all[keys[0]];
  try { localStorage.setItem(VIEWS_KEY, JSON.stringify(all)); } catch { /* ignore */ }
}

// ---------- tabs ----------
const TABS_KEY = "pane.tabs";
export function loadTabs(): { paths: string[]; active: number } | null {
  try {
    const v = JSON.parse(localStorage.getItem(TABS_KEY) ?? "null");
    return v && Array.isArray(v.paths) && v.paths.length ? v : null;
  } catch {
    return null;
  }
}
export function saveTabs(paths: string[], active: number) {
  try { localStorage.setItem(TABS_KEY, JSON.stringify({ paths, active })); } catch { /* ignore */ }
}

// ---------- recent folders (command palette) ----------
const RECENT_KEY = "pane.recentFolders";
export function loadRecent(): string[] {
  try { const v = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]"); return Array.isArray(v) ? v : []; } catch { return []; }
}
export function addRecent(path: string) {
  if (!path || path.startsWith("::")) return;
  const next = [path, ...loadRecent().filter((p) => p !== path)].slice(0, 40);
  try { localStorage.setItem(RECENT_KEY, JSON.stringify(next)); } catch { /* ignore */ }
}

// ---------- saved searches ----------
export interface SavedSearch {
  id: string;
  name: string;
  root: string;
  query: string;
  filters: SearchFilters;
}
export interface SearchFilters {
  kind: "any" | "folder" | "image" | "video" | "audio" | "document" | "pdf" | "spreadsheet" | "presentation" | "archive" | "app" | "code";
  size: "any" | "small" | "medium" | "large" | "huge";
  date: "any" | "today" | "week" | "month" | "year" | "older";
  /** Search inside files with Spotlight, not just names. */
  contents: boolean;
}
export const NO_FILTERS: SearchFilters = { kind: "any", size: "any", date: "any", contents: false };
const SAVED_KEY = "pane.savedSearches";
export function loadSaved(): SavedSearch[] {
  try { const v = JSON.parse(localStorage.getItem(SAVED_KEY) ?? "[]"); return Array.isArray(v) ? v : []; } catch { return []; }
}
export function storeSaved(list: SavedSearch[]) {
  try { localStorage.setItem(SAVED_KEY, JSON.stringify(list)); } catch { /* ignore */ }
}
