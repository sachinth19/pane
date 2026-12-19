// Pane's options, remembered between launches (Options window: ⋯ → Options).
import { useState } from "react";
import type { ViewMode } from "./types";

export interface Settings {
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
}

const KEY = "pane.settings";
const DEFAULTS: Settings = { reopenTabs: true, uninstallOnDelete: true, folderSizes: true, viewPerFolder: false, defaultView: "details", split: false, theme: "system", glass: false, glassAlpha: 0.5, glassBlur: "frosted" };

/** Settings as saved; also used by the window frame for the theme before the app starts. */
export function loadSettings(): Settings { return load(); }
export const SETTINGS_EVENT = "pane-settings";

function load(): Settings {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    // Earlier versions stored only the view.
    const oldView = localStorage.getItem("pane.view") as ViewMode | null;
    return { ...DEFAULTS, ...(oldView ? { defaultView: oldView } : {}), ...saved };
  } catch {
    return DEFAULTS;
  }
}

export function useSettings() {
  const [settings, setState] = useState<Settings>(load);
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
