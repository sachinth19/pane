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
}

const KEY = "pane.settings";
const DEFAULTS: Settings = { reopenTabs: true, uninstallOnDelete: true, folderSizes: true, viewPerFolder: false, defaultView: "details", split: false };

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
