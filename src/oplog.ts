// The operations log: every change Pane makes to files (copy, move, rename, delete, new items,
// compress, extract, put back, image and PDF tools...), with what happened and any errors.
// Kept on this Mac only (last 2000 entries).

export type LogEntry = {
  id: number;
  time: number;
  /** "Copied", "Moved", "Renamed"... */
  action: string;
  /** The items acted on. */
  items: string[];
  /** Where to (for copies and moves) or the new name/result. */
  target?: string;
  ok: boolean;
  /** Error message, or a note such as "2 of 5 failed". */
  detail?: string;
};

const KEY = "pane.oplog";
const MAX = 2000;
let entries: LogEntry[] = [];
try { entries = JSON.parse(localStorage.getItem(KEY) ?? "[]"); } catch { entries = []; }
const listeners = new Set<() => void>();
let saveTimer: number | undefined;

export function logEntries(): LogEntry[] { return entries; }
export function onLog(fn: () => void) { listeners.add(fn); return () => { listeners.delete(fn); }; }
export function clearLog() { entries = []; persist(); }

function persist() {
  window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => { try { localStorage.setItem(KEY, JSON.stringify(entries)); } catch { /* full or unavailable */ } }, 300);
  listeners.forEach((f) => f());
}

export function record(e: Omit<LogEntry, "id" | "time">) {
  entries = [{ ...e, id: Date.now() + Math.random(), time: Date.now() }, ...entries].slice(0, MAX);
  persist();
}

type Args = Record<string, unknown> | undefined;
const a_pw = (a: Args) => !!a?.password;
const list = (v: unknown): string[] => (Array.isArray(v) ? v.map((x) => (Array.isArray(x) ? String(x[0]) : String(x))) : v == null ? [] : [String(v)]);
type Describe = { action: string; items: (a: Args) => string[]; target?: (a: Args, result: unknown) => string | undefined; failed?: (result: unknown) => [string, string][] };

/** Commands that change files, and how to describe them in the log. */
const LOGGED: Record<string, Describe> = {
  copy_items: { action: "Copied", items: (a) => list(a?.paths), target: (a) => String(a?.dest), failed: (r) => (r as { failed?: [string, string][] })?.failed ?? [] },
  archive_add: { action: "Added to zip", items: (a) => list(a?.sources), target: (a) => `${String(a?.archive)}${a?.inner ? ` › ${String(a.inner)}` : ""}` },
  archive_delete: { action: "Removed from zip", items: (a) => list(a?.inners), target: (a) => String(a?.archive) },
  set_finder_actions: { action: "Finder menu", items: () => [], target: (a) => (a?.on ? "Added Pane's Quick Actions" : "Removed Pane's Quick Actions") },
  run_custom_action: { action: "Ran action", items: (a) => list(a?.paths), target: (a) => String(a?.command) },
  move_items: { action: "Moved", items: (a) => list(a?.paths), target: (a) => String(a?.dest), failed: (r) => (r as { failed?: [string, string][] })?.failed ?? [] },
  undo_move: { action: "Undid move", items: (a) => list((a?.pairs as [string, string][] | undefined)?.map((p) => p[1])) },
  trash_items: { action: "Moved to Trash", items: (a) => list(a?.paths) },
  rename_item: { action: "Renamed", items: (a) => list(a?.path), target: (a) => String(a?.newName) },
  batch_rename: { action: "Renamed (batch)", items: (a) => list(a?.pairs), target: (a) => `${(a?.pairs as unknown[] | undefined)?.length ?? 0} items` },
  create_folder: { action: "New folder", items: () => [], target: (_a, r) => (r ? String(r) : undefined) },
  create_new_file: { action: "New file", items: () => [], target: (_a, r) => (r ? String(r) : undefined) },
  compress_zip: { action: "Compressed", items: (a) => list(a?.paths), target: (_a, r) => (r ? String((r as { path?: string }).path ?? r) + (a_pw(_a) ? " (password-protected)" : "") : undefined) },
  extract_archive: { action: "Extracted", items: (a) => list(a?.path), target: (_a, r) => (r ? String(r) : undefined) },
  put_back: { action: "Put back", items: (a) => list(a?.paths), failed: (r) => (r as [string, string][]) ?? [] },
  empty_trash: { action: "Emptied the Trash", items: () => [] },
  uninstall_app: { action: "Uninstalled", items: (a) => list(a?.paths), failed: (r) => (r as [string, string][]) ?? [] },
  set_tag: { action: "Tagged", items: (a) => list(a?.paths), target: (a) => `${(a?.on ? "+" : "−")} ${(a?.tag as { name?: string } | undefined)?.name ?? ""}` },
  image_tool: { action: "Image", items: (a) => list(a?.paths), target: (a) => String(a?.op) },
  pdf_combine: { action: "Made PDF", items: (a) => list(a?.paths), target: (_a, r) => (r ? String(r) : undefined) },
  pdf_split: { action: "Split PDF", items: (a) => list(a?.path) },
  save_checksums: { action: "Saved checksums", items: (a) => list(a?.paths), target: (_a, r) => (r ? String(r) : undefined) },
  split_file: { action: "Split file", items: (a) => list(a?.path), target: (_a, r) => `${(r as string[] | undefined)?.length ?? 0} parts` },
  join_parts: { action: "Joined parts", items: (a) => list(a?.path), target: (_a, r) => (r ? String(r) : undefined) },
  write_text: { action: "Saved", items: (a) => list(a?.path) },
  set_attribute: { action: "Changed attribute", items: (a) => list(a?.path), target: (a) => `${a?.on ? "+" : "−"} ${String(a?.attr)}` },
  alias_on_desktop: { action: "Shortcut on Desktop", items: (a) => list(a?.paths) },
};

/** Wraps a command call so file changes land in the log, with their outcome. */
export function logged<T>(cmd: string, args: Args, run: () => Promise<T>): Promise<T> {
  const d = LOGGED[cmd];
  if (!d) return run();
  return run().then(
    (result) => {
      const failed = d.failed?.(result) ?? [];
      const items = d.items(args);
      record({
        action: d.action, items, target: d.target?.(args, result), ok: failed.length === 0,
        detail: failed.length ? `${failed.length} failed: ` + failed.slice(0, 3).map(([p, why]) => `${p.split("/").pop()} (${why})`).join("; ") : undefined,
      });
      return result;
    },
    (error) => {
      const msg = String(error);
      // Cancelled by the user: noted, not an error.
      const cancelled = msg.includes("__cancelled__");
      record({ action: d.action, items: d.items(args), target: d.target?.(args, undefined), ok: cancelled, detail: cancelled ? "Cancelled" : msg });
      throw error;
    },
  );
}
