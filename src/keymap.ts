// Keyboard shortcuts: every action Pane has a key for, its default keys, and the user's own
// choices (Options > Keyboard shortcuts). "Mod" means Ctrl or ⌘, so both work like they always have.

export type ActionId =
  | "palette" | "connect" | "terminal" | "quicklook" | "newFolder" | "copyPath" | "selectAll" | "undo"
  | "copy" | "cut" | "paste" | "reopenTab" | "newTab" | "split" | "closeTab" | "editAddress" | "search"
  | "refresh" | "delete" | "properties" | "detailsPane" | "back" | "forward" | "up" | "open" | "rename"
  | "activityLog" | "copyToOther" | "moveToOther" | "view" | "edit" | "flatView" | "nextTab" | "prevTab" | "filterBar" | "fullscreen" | "newWindow";

export const ACTIONS: { id: ActionId; label: string; keys: string[] }[] = [
  { id: "open", label: "Open", keys: ["Enter"] },
  { id: "rename", label: "Rename", keys: ["F2"] },
  { id: "delete", label: "Delete (to the Trash)", keys: ["Delete", "Mod+Backspace"] },
  { id: "copy", label: "Copy", keys: ["Mod+C"] },
  { id: "cut", label: "Cut", keys: ["Mod+X"] },
  { id: "paste", label: "Paste", keys: ["Mod+V"] },
  { id: "copyPath", label: "Copy as path", keys: ["Mod+Shift+C"] },
  { id: "selectAll", label: "Select all", keys: ["Mod+A"] },
  { id: "undo", label: "Undo", keys: ["Mod+Z"] },
  { id: "newFolder", label: "New folder", keys: ["Mod+Shift+N"] },
  { id: "properties", label: "Properties", keys: ["Alt+Enter"] },
  { id: "quicklook", label: "Quick Look", keys: ["Space"] },
  { id: "view", label: "View file (F3)", keys: [] },
  { id: "edit", label: "Edit file (F4)", keys: [] },
  { id: "copyToOther", label: "Copy to the other side of split view", keys: [] },
  { id: "moveToOther", label: "Move to the other side of split view", keys: [] },
  { id: "back", label: "Back", keys: ["Alt+ArrowLeft", "Backspace"] },
  { id: "forward", label: "Forward", keys: ["Alt+ArrowRight"] },
  { id: "up", label: "Up one folder", keys: ["Alt+ArrowUp"] },
  { id: "refresh", label: "Refresh", keys: ["Mod+R", "F5"] },
  { id: "editAddress", label: "Edit the address", keys: ["Mod+L", "Alt+D"] },
  { id: "search", label: "Search", keys: ["Mod+F", "Mod+E"] },
  { id: "filterBar", label: "Filter this folder by name", keys: ["Mod+I"] },
  { id: "fullscreen", label: "Full screen", keys: ["Ctrl+Cmd+F", "F11"] },
  { id: "newWindow", label: "New window", keys: ["Mod+N"] },
  { id: "palette", label: "Go to anything", keys: ["Mod+K"] },
  { id: "connect", label: "Connect to server", keys: ["Mod+Shift+K"] },
  { id: "newTab", label: "New tab", keys: ["Mod+T"] },
  { id: "closeTab", label: "Close tab", keys: ["Ctrl+W"] },
  { id: "reopenTab", label: "Reopen closed tab", keys: ["Mod+Shift+T"] },
  { id: "nextTab", label: "Next tab", keys: ["Ctrl+Tab"] },
  { id: "prevTab", label: "Previous tab", keys: ["Ctrl+Shift+Tab"] },
  { id: "split", label: "Split view", keys: ["Mod+\\"] },
  { id: "detailsPane", label: "Details pane", keys: ["Alt+Shift+P"] },
  { id: "terminal", label: "Terminal panel", keys: ["Ctrl+`"] },
  { id: "flatView", label: "Show files from subfolders (flat view)", keys: ["Mod+B"] },
  { id: "activityLog", label: "Activity log", keys: [] },
];

/** Total Commander / Double Commander function keys. */
export const COMMANDER: Partial<Record<ActionId, string[]>> = {
  view: ["F3"], edit: ["F4"], copyToOther: ["F5"], moveToOther: ["F6"], newFolder: ["F7", "Mod+Shift+N"], delete: ["F8", "Delete", "Mod+Backspace"],
  refresh: ["Mod+R"],
};

export type Overrides = Partial<Record<ActionId, string[]>>;

let overrides: Overrides = {};
let commander = false;
/** Called by the app whenever the settings change. */
export function setKeymap(o: Overrides | undefined, commanderKeys: boolean) {
  overrides = o ?? {};
  commander = commanderKeys;
  table = null;
}

export function defaultKeys(id: ActionId, withCommander = commander): string[] {
  return (withCommander && COMMANDER[id]) || ACTIONS.find((a) => a.id === id)?.keys || [];
}
export function keysFor(id: ActionId): string[] {
  return overrides[id] ?? defaultKeys(id);
}

let table: Map<string, ActionId> | null = null;
function lookup(): Map<string, ActionId> {
  if (table) return table;
  table = new Map();
  for (const a of ACTIONS) for (const k of keysFor(a.id)) if (!table.has(norm(k))) table.set(norm(k), a.id);
  return table;
}

const norm = (combo: string) => combo.toLowerCase();

/** The key name as stored: letters upper-case, Space for " ". */
function keyName(e: KeyboardEvent): string {
  if (e.key === " ") return "Space";
  if (e.key.length === 1) return e.key.toUpperCase();
  return e.key;
}

/** The ways this key press can be written: exact (Ctrl/Cmd) and with Mod. */
export function comboOf(e: KeyboardEvent, generic = true): string[] {
  const key = keyName(e);
  if (["Control", "Meta", "Alt", "Shift"].includes(key)) return [];
  const tail = [e.altKey ? "Alt" : "", e.shiftKey ? "Shift" : "", key].filter(Boolean);
  const out: string[] = [];
  const exact = [e.ctrlKey ? "Ctrl" : "", e.metaKey ? "Cmd" : "", ...tail].filter(Boolean).join("+");
  out.push(exact);
  if (generic && (e.ctrlKey !== e.metaKey)) out.push(["Mod", ...tail].join("+"));
  return out;
}

/** Which action this key press is bound to, if any. */
export function actionFor(e: KeyboardEvent): ActionId | null {
  const t = lookup();
  for (const c of comboOf(e)) {
    const hit = t.get(norm(c));
    if (hit) return hit;
  }
  return null;
}

/** For menus: "Ctrl+Shift+C", or "" when the action has no key. */
export function keyLabel(id: ActionId): string {
  const k = keysFor(id)[0];
  return k ? pretty(k) : "";
}
export function pretty(combo: string): string {
  return combo.replace(/^Mod\+/, "Ctrl+").replace(/\bCmd\+/, "⌘").replace("ArrowLeft", "←").replace("ArrowRight", "→")
    .replace("ArrowUp", "↑").replace("ArrowDown", "↓").replace("Backspace", "⌫");
}

/** Other actions already using this combo (for the editor's warning). */
export function usedBy(combo: string, except: ActionId): ActionId[] {
  const n = norm(combo);
  return ACTIONS.filter((a) => a.id !== except && keysFor(a.id).some((k) => norm(k) === n)).map((a) => a.id);
}
