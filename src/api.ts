import { getCurrentWindow } from "@tauri-apps/api/window";
// Thin wrapper over the Rust commands. When opened in a normal browser
// (npm run dev without Tauri) it falls back to fake data so you can work on the UI.
import { logged } from "./oplog";
import { previewMatch } from "./searchQuery";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

/** A file Spotlight saw you open lately (This PC > Recent files). */
export interface RecentFile { path: string; name: string; extension: string; used: number }

export interface Entry {
  name: string;
  path: string;
  is_dir: boolean;
  size: number;
  modified: number | null;
  created: number | null;
  extension: string;
  hidden: boolean;
  readonly: boolean;
  /** Finder tags. Missing in older data, so treat as optional. */
  tags?: Tag[];
}

/** A Finder tag: colour 0 none, 1 grey, 2 green, 3 purple, 4 blue, 5 yellow, 6 red, 7 orange. */
export interface Tag { name: string; color: number }

export interface Location {
  name: string;
  path: string;
  kind: "home" | "desktop" | "downloads" | "documents" | "pictures" | "music" | "videos" | "applications" | "drive";
}

export interface Properties {
  name: string;
  path: string;
  is_dir: boolean;
  size: number;
  files: number;
  folders: number;
  created: number | null;
  modified: number | null;
  accessed: number | null;
  readonly: boolean;
  hidden: boolean;
}

/** Properties window: facts about one item (quick; no folder walking). */
export interface ItemInfo {
  name: string; path: string; parent: string;
  is_dir: boolean; is_package: boolean; is_symlink: boolean; link_target: string | null;
  size: number; on_disk: number;
  created: number | null; modified: number | null; accessed: number | null;
  readonly: boolean; hidden: boolean; dot_hidden: boolean; locked: boolean;
  owner: string; group: string; mode: string;
  where_from: string[]; tags: Tag[]; version: string | null;
}

/** Running totals while the Properties window adds up sizes. */
export interface SizeProgress { id: number; size: number; on_disk: number; files: number; folders: number; done: boolean }

export interface Volume {
  name: string;
  path: string;
  total: number;
  free: number;
  kind: "internal" | "external" | "network";
  ejectable: boolean;
  is_boot: boolean;
}

/** Folder rules (Hazel-style). */
export type RuleCond =
  | { type: "ext"; values: string[] }
  | { type: "name_contains"; text: string }
  | { type: "kind"; kind: "image" | "video" | "audio" | "document" | "archive" | "installer" | "folder" }
  | { type: "older_than"; days: number; created: boolean }
  | { type: "larger_than"; mb: number }
  | { type: "smaller_than"; mb: number };
export type RuleAction =
  | { type: "move"; to: string }
  | { type: "copy"; to: string }
  | { type: "trash" }
  | { type: "tag"; tag: Tag }
  | { type: "date_prefix" };
export interface Rule { id: string; name: string; enabled: boolean; folder: string; match_all: boolean; conditions: RuleCond[]; action: RuleAction }
export interface RuleHit { rule: string; path: string; what: string; target: string | null; error: string | null }

/** A zip's details: can it be changed, is it encrypted, and its readable password hint. */
export interface ZipInfo { zip: boolean; encrypted: boolean; hint: string | null }
export interface ArcItem { inner: string; raw: string; is_dir: boolean; size: number; modified: number }

export interface VerifyRow {
  name: string;
  status: "ok" | "bad" | "missing" | "error";
  expected: string;
  actual: string | null;
}

export interface CloudPlace {
  name: string;
  path: string;
  kind: "icloud" | "gdrive" | "dropbox" | "onedrive" | "box" | "other";
}

export interface AppInfo {
  name: string;
  path: string;
  is_default: boolean;
}

/** Listens for size totals from propsSize. Resolves to a function that stops listening. */
export function onPropsSize(cb: (p: SizeProgress) => void): Promise<() => void> {
  if (!inTauriNow()) { mockSizeCb = cb; return Promise.resolve(() => { if (mockSizeCb === cb) mockSizeCb = null; }); }
  return listen<SizeProgress>("props-size", (e) => cb(e.payload));
}
let mockSizeCb: ((p: SizeProgress) => void) | null = null;
const inTauriNow = () => typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

export const inTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
/** The first window looks after the app-wide jobs (folder rules, Finder requests, updates,
 * the global shortcut, saving tabs). Windows from File > New Window are labelled "pane-N". */
export const isMainWindow: boolean = !inTauri || getCurrentWindow().label === "main";

function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  // Commands that change files are recorded in the operations log.
  return logged<T>(cmd, args, () => (inTauri ? invoke<T>(cmd, args) : (mock(cmd, args) as Promise<T>)));
}

export const api = {
  homeDir: () => call<string>("home_dir"),
  locations: () => call<Location[]>("locations"),
  listDir: (path: string) => call<Entry[]>("list_dir", { path }),
  pathExists: (path: string) => call<boolean>("path_exists", { path }),
  readForEdit: (path: string) => call<{ text: string; modified: number; size: number }>("read_for_edit", { path }),
  writeText: (path: string, text: string, expectedModified: number | null) => call<number>("write_text", { path, text, expectedModified }),
  readBytes: (path: string, offset: number, len: number) => call<{ data: string; size: number }>("read_bytes", { path, offset, len }),
  filesIdentical: (a: string, b: string) => call<boolean>("files_identical", { a, b }),
  archiveList: (path: string, password?: string) => call<ArcItem[]>("archive_list", { path, password: password ?? null }),
  archiveExtract: (archive: string, raws: string[], password?: string) => call<string[]>("archive_extract", { archive, raws, password: password ?? null }),
  archiveOpen: (archive: string, raw: string, password?: string) => call<string>("archive_open", { archive, raw, password: password ?? null }),
  /** Checks every item; resolves to the number of files checked. */
  newWindow: (path?: string) => (inTauri ? call<void>("new_window", { path: path ?? null }) : Promise.resolve(void window.open(location.href, "_blank"))),
  windowStart: () => call<string | null>("window_start"),
  recentFiles: (limit?: number) => call<Entry[]>("recent_files", { limit: limit ?? null }),
  runAction: (command: string, dir: string, paths: string[]) =>
    call<{ ok: boolean; output: string }>("run_custom_action", { command, dir, paths }),
  archiveTest: (path: string, password?: string) => call<number>("archive_test", { path, password: password ?? null }),
  zipInfo: (path: string) => call<ZipInfo>("zip_info", { path }),
  takeFinderRequests: () => call<{ action: "open" | "compress" | "extract" | "encrypt"; paths: string[] }[]>("take_finder_requests"),
  finderActionsInstalled: () => call<boolean>("finder_actions_installed"),
  setFinderActions: (on: boolean) => call<void>("set_finder_actions", { on }),
  rulePreview: (rule: Rule) => call<RuleHit[]>("rule_preview", { rule }),
  rulesRun: (rules: Rule[]) => call<RuleHit[]>("rules_run", { rules }),
  /** The archive type by the file's contents, or null. */
  sniffArchive: (path: string) => call<string | null>("sniff_archive", { path }),
  archiveAdd: (archive: string, inner: string, sources: string[]) => call<void>("archive_add", { archive, inner, sources }),
  archiveDelete: (archive: string, inners: string[]) => call<void>("archive_delete", { archive, inners }),
  checksums: (path: string, algos: string[]) => call<Record<string, string>>("checksums", { path, algos }),
  verifyChecksums: (path: string) => call<VerifyRow[]>("verify_checksums", { path }),
  saveChecksums: (paths: string[], algo: string) => call<string>("save_checksums", { paths, algo }),
  splitFile: (path: string, partSize: number) => call<string[]>("split_file", { path, partSize }),
  joinParts: (path: string) => call<string>("join_parts", { path }),
  cloudPlaces: () => call<CloudPlace[]>("cloud_places"),
  watchDirs: (paths: string[]) => call<void>("watch_dirs", { paths }),
  pathKind: (path: string) => call<"folder" | "file" | "none">("path_kind", { path }),
  open: (path: string) => call<void>("open_path", { path }),
  /** `policy`: per source path, what to do if the name is taken ("replace" | "skip" | "newer" | "keep"). */
  copy: (paths: string[], dest: string, policy?: Record<string, ConflictChoice>) => call<TransferResult>("copy_items", { paths, dest, policy }),
  move: (paths: string[], dest: string, policy?: Record<string, ConflictChoice>) => call<TransferResult>("move_items", { paths, dest, policy }),
  findConflicts: (paths: string[], dest: string) => call<Conflict[]>("find_conflicts", { paths, dest }),
  pauseTransfer: (paused: boolean) => call<void>("pause_transfer", { paused }),
  undoMove: (pairs: [string, string][]) => call<void>("undo_move", { pairs }),
  trash: (paths: string[]) => call<void>("trash_items", { paths }),
  rename: (path: string, newName: string) => call<string>("rename_item", { path, newName }),
  createFolder: (dir: string) => call<string>("create_folder", { dir }),
  createTextFile: (dir: string) => call<string>("create_text_file", { dir }),
  properties: (path: string) => call<Properties>("properties", { path }),
  itemInfo: (path: string) => call<ItemInfo>("item_info", { path }),
  /** Adds up sizes in the background; totals arrive through onPropsSize. */
  propsSize: (paths: string[], id: number) => call<void>("props_size", { paths, id }),
  propsCancel: () => call<void>("props_cancel"),
  setAttribute: (path: string, attr: "readonly" | "hidden" | "locked", on: boolean) => call<void>("set_attribute", { path, attr, on }),
  allApps: () => call<AppInfo[]>("all_apps"),
  appsForFile: (path: string) => call<AppInfo[]>("apps_for_file", { path }),
  openWith: (paths: string[], app: string) => call<void>("open_with", { paths, app }),
  cancelTransfer: () => call<void>("cancel_transfer"),
  /** Starts a system drag of the files (icon is a PNG data URL). */
  startDragOut: (paths: string[], icon: string, moveFiles: boolean) => call<void>("start_drag_out", { paths, icon, moveFiles }),
  volumes: () => call<Volume[]>("volumes"),
  ejectVolume: (path: string) => call<void>("eject_volume", { path }),
  folderSizes: (paths: string[], id: number) => call<void>("folder_sizes", { paths, id }),
  createNewFile: (dir: string, kind: NewFileKind) => call<string>("create_new_file", { dir, kind }),
  devApps: () => call<{ vscode: boolean; iterm: boolean }>("dev_apps"),
  openIn: (path: string, app: "terminal" | "iterm" | "vscode" | "editor") => call<void>("open_in", { path, app }),
  extract: (path: string, password?: string) => call<string>("extract_archive", { path, password: password ?? null }),
  compressZip: (paths: string[], opts: { password?: string; hint?: string; name?: string; strong?: boolean } = {}) =>
    call<{ path: string; aes: boolean }>("compress_zip", { paths, password: opts.password ?? null, hint: opts.hint ?? null, name: opts.name ?? null, strong: opts.strong ?? true }),
  /** (current path, new name) pairs; returns (old path, new path) pairs. */
  batchRename: (pairs: [string, string][]) => call<[string, string][]>("batch_rename", { pairs }),
  findDuplicates: (root: string, id: number) => call<FileInfo[][]>("find_duplicates", { root, id }),
  biggestFiles: (root: string, id: number) => call<{ files: FileInfo[]; children: FileInfo[] }>("biggest_files", { root, id }),
  cancelScan: () => call<void>("cancel_scan"),
  dsStoreSettings: () => call<{ network: boolean; usb: boolean }>("ds_store_settings"),
  setDsStore: (network: boolean, usb: boolean) => call<void>("set_ds_store", { network, usb }),
  cleanMacClutter: (root: string) => call<number>("clean_mac_clutter", { root }),
  scanApp: (path: string) => call<AppScan>("scan_app", { path }),
  /** Moves the items to the Trash; returns [item, reason] for any that failed. */
  uninstallApp: (paths: string[]) => call<[string, string][]>("uninstall_app", { paths }),
  findOrphans: () => call<Orphan[]>("find_orphans"),
  setTag: (paths: string[], tag: Tag, on: boolean) => call<void>("set_tag", { paths, tag, on }),
  taggedFiles: (name: string) => call<Entry[]>("tagged_files", { name }),
  trashInfo: () => call<{ path: string; origins: Record<string, string> }>("trash_info"),
  /** Returns [item, reason] for any that couldn't go back. */
  putBack: (paths: string[]) => call<[string, string][]>("put_back", { paths }),
  emptyTrash: () => call<void>("empty_trash"),
  /** Opens (or closes) Quick Look; returns whether it's showing. */
  quickLook: (paths: string[]) => call<boolean>("quick_look", { paths }),
  aliasOnDesktop: (paths: string[]) => call<void>("alias_on_desktop", { paths }),
  imageTool: (paths: string[], op: ImageOp, size?: number, format?: string) =>
    call<string[]>("image_tool", { paths, op, size: size ?? null, format: format ?? null }),
  pdfCombine: (paths: string[]) => call<string>("pdf_combine", { paths }),
  pdfSplit: (path: string) => call<string[]>("pdf_split", { path }),
  spotlightSearch: (root: string, query: string) => call<Entry[]>("spotlight_search", { root, query }),
  mediaInfo: (paths: string[]) => call<Record<string, MediaInfo>>("media_info", { paths }),
  compareFolders: (left: string, right: string, deep: boolean, content = false) => call<Diff[]>("compare_folders", { left, right, deep, content }),
  ensureDir: (path: string) => call<void>("ensure_dir", { path }),
  /** Returns the folder to open (SFTP), or null when macOS mounts it (it appears under This PC). */
  connectServer: (url: string, password?: string) => call<string | null>("connect_server", { url, password: password ?? null }),
  diskMap: (root: string, id: number) => call<MapNode>("disk_map", { root, id }),
  termOpen: (cwd: string, cols: number, rows: number) => call<number>("term_open", { cwd, cols, rows }),
  termWrite: (id: number, data: string) => call<void>("term_write", { id, data }),
  termResize: (id: number, cols: number, rows: number) => call<void>("term_resize", { id, cols, rows }),
  /** Follows the folder open in Pane, only while the shell is at its prompt. */
  termCd: (id: number, path: string) => call<boolean>("term_cd", { id, path }),
  termClose: (id: number) => call<void>("term_close", { id }),
  /** service: "airdrop" | "mail" | "messages"; leave it out for the full Share menu. */
  shareFiles: (paths: string[], service?: string) => call<void>("share_files", { paths, service: service ?? null }),
  launchedInBackground: () => call<boolean>("launched_in_background"),
  readText: (path: string, max: number) => call<{ text: string; truncated: boolean; binary: boolean }>("read_text", { path, max }),
};

export interface Leftover {
  path: string;
  size: number;
  place: string;
  /** Carries the app's ID; otherwise only the name matched. */
  by_id: boolean;
  suggested: boolean;
  needs_admin: boolean;
}

export interface AppScan {
  path: string;
  name: string;
  bundle_id: string;
  version: string;
  size: number;
  leftovers: Leftover[];
  running: boolean;
  protected: string | null;
}

export type ImageOp = "rotate-left" | "rotate-right" | "flip" | "resize" | "convert" | "strip-location";

export interface Orphan {
  id: string;
  items: Leftover[];
  size: number;
  /** Another app from the same company is installed, so it may still be in use. */
  same_company: boolean;
}

export interface MediaInfo { width?: number | null; height?: number | null; duration?: number | null }

export interface Diff {
  rel: string;
  is_dir: boolean;
  status: "left" | "right" | "newer-left" | "newer-right" | "differs" | "same";
  left_size: number | null;
  right_size: number | null;
  left_modified: number | null;
  right_modified: number | null;
}

export interface MapNode { name: string; path: string; size: number; is_dir: boolean; children: MapNode[] }

export type ConflictChoice = "replace" | "skip" | "newer" | "keep";
export type NewFileKind = "txt" | "md" | "rtf" | "docx" | "xlsx" | "pptx";

export interface TransferResult {
  /** [original, new] for each item created, used for undo. */
  pairs: [string, string][];
  /** [item, reason] for items that couldn't be copied; the rest still finished. */
  failed: [string, string][];
}

export interface Conflict {
  src: string;
  name: string;
  src_is_dir: boolean;
  dst_is_dir: boolean;
  src_size: number;
  dst_size: number;
  src_modified: number | null;
  dst_modified: number | null;
}

export interface FileInfo {
  path: string;
  size: number;
  modified: number | null;
}

export interface TransferProgress {
  op: "copy" | "move";
  dest: string;
  done_bytes: number;
  total_bytes: number;
  done_files: number;
  total_files: number;
  current: string;
  finished: boolean;
}

// ---------- Search in this folder and all subfolders ----------

type SearchCallback = (items: Entry[], done: boolean, truncated: boolean, snippets?: Record<string, string>) => void;
const searchHandlers = new Map<number, SearchCallback>();
let searchSeq = 0;
let searchListening: Promise<void> | null = null;

/** Starts a search; `onItems` receives results in batches. Returns a function that cancels it. */
/** Search for this to list every file in a folder and its subfolders (flat view). */
export const FLAT_QUERY = "::flat::";

export function startSearch(root: string, query: string, showHidden: boolean, onItems: SearchCallback, skipJunk = true): () => void {
  const id = ++searchSeq;
  searchHandlers.set(id, onItems);
  if (!inTauri) {
    // browser preview: search the sample files
    setTimeout(() => {
      const q = query.trim();
      const out: Entry[] = [];
      const walk = (dir: string) => (mockFs[dir] ?? []).forEach((e) => {
        if (!showHidden && e.hidden) return;
        if (q === FLAT_QUERY ? !e.is_dir : previewMatch(e, q)) out.push(e);
        if (e.is_dir) walk(e.path);
      });
      walk(root);
      searchHandlers.get(id)?.(out, true, false);
    }, 50);
  } else {
    if (!searchListening) {
      searchListening = listen<{ id: number; items: Entry[]; done: boolean; truncated: boolean; snippets?: Record<string, string> }>("search-results", (e) => {
        const h = searchHandlers.get(e.payload.id);
        if (h) h(e.payload.items, e.payload.done, e.payload.truncated, e.payload.snippets);
        if (e.payload.done) searchHandlers.delete(e.payload.id);
      }).then(() => {});
    }
    // wait until the listener is ready, so a quick search can't finish unheard
    searchListening.then(() => invoke("search_start", { root, query, showHidden, id, skipJunk }))
      .catch(() => searchHandlers.get(id)?.([], true, false));
  }
  return () => {
    searchHandlers.delete(id);
    if (inTauri) invoke("search_cancel").catch(() => {});
  };
}

// ---------- Thumbnails, at most 4 at a time ----------
// Newest requests go first (they're what's on screen), and ones whose item scrolled away are dropped.

const THUMB_EXT = new Set(("jpg jpeg png gif heic heif webp bmp tiff tif svg ico psd raw cr2 cr3 nef arw dng orf rw2 pdf " +
  "mp4 mov m4v avi mkv webm 3gp mts txt md rtf docx doc pptx ppt xlsx xls pages key numbers epub html csv").split(" "));
export const hasThumbnail = (ext: string) => THUMB_EXT.has(ext);
const VIDEO_EXT = new Set("mp4 mov m4v avi mkv webm 3gp mts".split(" "));
export const isVideo = (ext: string) => VIDEO_EXT.has(ext);
const PHOTO_EXT = new Set("jpg jpeg png gif heic heif webp bmp tiff tif psd raw cr2 cr3 nef arw dng orf rw2".split(" "));
export const isPhoto = (ext: string) => PHOTO_EXT.has(ext);

type Job = { run: () => Promise<void>; wanted: () => boolean; skip: () => void };
const thumbCache = new Map<string, string | null>();
const thumbJobs: Job[] = [];
let thumbRunning = 0;
function pumpThumbs() {
  while (thumbRunning < 4 && thumbJobs.length) {
    const job = thumbJobs.pop()!;
    if (!job.wanted()) { job.skip(); continue; }
    thumbRunning++;
    job.run().finally(() => { thumbRunning--; pumpThumbs(); });
  }
}
export function cachedThumb(path: string, modified: number | null, size = 256) {
  return thumbCache.get(`${path}|${modified}|${size}`);
}
/** Thumbnail (PNG data URL) or null if the file has none. `wanted` says whether it's still on screen. */
export function getThumbnail(path: string, modified: number | null, size = 256, wanted: () => boolean = () => true): Promise<string | null> {
  const key = `${path}|${modified}|${size}`;
  if (thumbCache.has(key)) return Promise.resolve(thumbCache.get(key)!);
  if (!inTauri) return Promise.resolve(mockThumb(path));
  return new Promise((resolve) => {
    thumbJobs.push({
      wanted,
      skip: () => resolve(null),
      run: async () => {
        let v: string | null = null;
        try { v = await call<string | null>("thumbnail", { path, size }); } catch { /* no thumbnail */ }
        thumbCache.set(key, v);
        resolve(v);
      },
    });
    pumpThumbs();
  });
}

// ---------- What peeks out of folder icons ----------

export type Peek = { thumbs: string[]; files: { path: string; ext: string }[]; items: boolean };
const peekCache = new Map<string, Peek>();
let peekWaiting = new Map<string, { key: string; cbs: ((p: Peek) => void)[] }>();
let peekTimer: number | undefined;
export const cachedPeek = (path: string, modified: number | null) => peekCache.get(`${path}|${modified}`);
export function getPeek(path: string, modified: number | null): Promise<Peek> {
  const key = `${path}|${modified}`;
  const hit = peekCache.get(key);
  if (hit) return Promise.resolve(hit);
  if (!inTauri) return Promise.resolve(mockPeek(path));
  return new Promise((resolve) => {
    const w = peekWaiting.get(path) ?? { key, cbs: [] };
    w.cbs.push(resolve);
    peekWaiting.set(path, w);
    if (peekTimer === undefined) peekTimer = window.setTimeout(flushPeeks, 40);
  });
}
async function flushPeeks() {
  peekTimer = undefined;
  const batch = peekWaiting;
  peekWaiting = new Map();
  const paths = [...batch.keys()];
  for (let i = 0; i < paths.length; i += 8) {
    const part = paths.slice(i, i + 8);
    let res: Record<string, Peek> = {};
    try { res = await call<Record<string, Peek>>("folder_peek", { paths: part }); } catch { /* none */ }
    for (const p of part) {
      const v = res[p] ?? { thumbs: [], files: [], items: false };
      const w = batch.get(p)!;
      peekCache.set(w.key, v);
      w.cbs.forEach((cb) => cb(v));
    }
  }
}
/** Browser preview: folders peek at their pictures, or show paper sheets. */
function mockPeek(path: string): Peek {
  const list = (mockFs[path] ?? []).filter((e) => !e.hidden);
  const thumbs = list.map((e) => mockThumb(e.path)).filter((t): t is string => !!t).slice(0, 2);
  const files = list.filter((e) => !e.is_dir && !mockThumb(e.path)).slice(0, 2 - thumbs.length).map((e) => ({ path: e.path, ext: e.extension }));
  return { thumbs, files, items: list.length > 0 };
}
/** Browser preview: a simple drawn landscape stands in for photos and video frames. */
function mockThumb(path: string): string | null {
  const ext = path.split(".").pop()!.toLowerCase();
  if (!isPhoto(ext) && !isVideo(ext)) return null;
  let h = 0;
  for (const ch of path) h = (h * 31 + ch.charCodeAt(0)) % 360;
  const wide = isVideo(ext) || h % 3 !== 0;
  const [w, ht] = wide ? [160, 100] : [100, 140];
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${ht}" viewBox="0 0 ${w} ${ht}" preserveAspectRatio="xMidYMid slice">` +
    `<defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="hsl(${h},70%,72%)"/><stop offset="1" stop-color="hsl(${(h + 40) % 360},60%,88%)"/></linearGradient></defs>` +
    `<rect width="${w}" height="${ht}" fill="url(#g)"/><circle cx="${w * 0.72}" cy="${ht * 0.3}" r="${ht * 0.12}" fill="hsl(${(h + 180) % 360},90%,85%)"/>` +
    `<path d="M0 ${ht * 0.75} L${w * 0.3} ${ht * 0.45} L${w * 0.5} ${ht * 0.65} L${w * 0.7} ${ht * 0.4} L${w} ${ht * 0.7} V${ht} H0Z" fill="hsl(${(h + 200) % 360},35%,38%)"/>` +
    `<path d="M0 ${ht * 0.88} Q${w * 0.5} ${ht * 0.75} ${w} ${ht * 0.9} V${ht} H0Z" fill="hsl(${(h + 120) % 360},40%,30%)"/></svg>`;
  return "data:image/svg+xml;base64," + btoa(svg);
}

// ---------- App icons: cached, and fetched in small batches ----------

const iconCache = new Map<string, string | null>();
const waiting = new Map<string, ((v: string | null) => void)[]>();
let queued: string[] = [];
let timer: number | undefined;

async function flushIcons() {
  timer = undefined;
  const batch = queued;
  queued = [];
  for (let i = 0; i < batch.length; i += 30) {
    const chunk = batch.slice(i, i + 30);
    let result: Record<string, string> = {};
    try { result = await call<Record<string, string>>("file_icons", { paths: chunk }); } catch { /* fall back to generic icon */ }
    for (const p of chunk) {
      const v = result[p] ?? null;
      iconCache.set(p, v);
      (waiting.get(p) ?? []).forEach((cb) => cb(v));
      waiting.delete(p);
    }
  }
}

/** PNG data URL of a file's or app's macOS icon, or null if unavailable. */
export function getIcon(path: string): Promise<string | null> {
  if (iconCache.has(path)) return Promise.resolve(iconCache.get(path)!);
  return new Promise((resolve) => {
    if (!waiting.has(path)) { waiting.set(path, []); queued.push(path); }
    waiting.get(path)!.push(resolve);
    if (timer === undefined) timer = window.setTimeout(flushIcons, 25);
  });
}
export const cachedIcon = (path: string) => iconCache.get(path);

// ---------- Real macOS icons in file lists ----------
// Apps get their own icon. Documents get the icon of the app that opens them, looked up once
// per extension (all .docx files share Word's icon). Folders keep Pane's Windows-style folder.

const typeIcons = new Map<string, string | null>();
const typeWaits = new Map<string, Promise<string | null>>();
const typeKey = (path: string, isDir: boolean, ext: string) =>
  isDir ? (ext === "app" ? "app:" + path : null) : ext ? "ext:" + ext : null;

/** Cached system icon: a data URL, null if there's none, undefined if not looked up yet. */
export function cachedTypeIcon(path: string, isDir: boolean, ext: string): string | null | undefined {
  const k = typeKey(path, isDir, ext);
  return k ? typeIcons.get(k) : null;
}
export function getTypeIcon(path: string, isDir: boolean, ext: string): Promise<string | null> {
  const k = typeKey(path, isDir, ext);
  if (!k || !inTauri) return Promise.resolve(null);
  if (typeIcons.has(k)) return Promise.resolve(typeIcons.get(k)!);
  let w = typeWaits.get(k);
  if (!w) {
    w = getIcon(path).then((v) => { typeIcons.set(k, v); typeWaits.delete(k); return v; });
    typeWaits.set(k, w);
  }
  return w;
}

// ---------------- Browser preview data ----------------

const HOME = "/Users/you";
const now = Date.now();
const day = 86_400_000;
const mockFs: Record<string, Entry[]> = {};
let mockEjected = false;

function mk(dir: string, name: string, isDir: boolean, size = 0, ago = 1): Entry {
  const ext = !isDir && name.includes(".") ? name.split(".").pop()!.toLowerCase() : "";
  return {
    name, path: `${dir === "/" ? "" : dir}/${name}`, is_dir: isDir, size,
    modified: now - ago * day, created: now - ago * 2 * day, extension: ext,
    hidden: name.startsWith("."), readonly: false,
  };
}
function seed() {
  mockFs["/"] = [mk("/", "Users", true), mk("/", "Applications", true), mk("/", "Library", true)];
  mockFs["/Users"] = [mk("/Users", "you", true)];
  mockFs["/Applications"] = ["Slack.app", "Visual Studio Code.app", "Safari.app"].map((n) => ({ ...mk("/Applications", n, true, 0, 5), extension: "app" }));
  mockFs[HOME] = ["Desktop", "Documents", "Downloads", "Movies", "Music", "Pictures"].map((n, i) =>
    mk(HOME, n, true, 0, i + 1));
  mockFs[HOME + "/Documents"] = [
    mk(HOME + "/Documents", "Projects", true, 0, 3),
    mk(HOME + "/Documents", "Invoices", true, 0, 12),
    mk(HOME + "/Documents", "Resume.pdf", false, 184_320, 5),
    mk(HOME + "/Documents", "Budget 2026.xlsx", false, 48_200, 2),
    mk(HOME + "/Documents", "Notes.txt", false, 2_100, 0.2),
    mk(HOME + "/Documents", "Presentation.pptx", false, 5_400_000, 9),
    mk(HOME + "/Documents", "app.tsx", false, 9_800, 1),
  ];
  const F = HOME + "/Documents/Research data";
  mockFs[HOME + "/Documents"].push(mk(HOME + "/Documents", "Research data", true, 0, 1),
    mk(HOME + "/Documents", "Thesis draft.docx", false, 2_150_000, 0.6), mk(HOME + "/Documents", "Travel photos", true, 0, 6),
    mk(HOME + "/Documents", "Tax return 2025.pdf", false, 412_000, 15));
  const I = HOME + "/Documents/Invoices";
  mockFs[I] = [mk(I, "Invoice 0412.pdf", false, 88_000, 3), mk(I, "Invoice 0413.pdf", false, 91_000, 2), mk(I, "Clients.docx", false, 40_000, 9)];
  const T = HOME + "/Documents/Travel photos";
  mockFs[T] = ["Beach.jpg", "Sunset.heic", "Mountains.jpg", "Harbour.png", "Drone flight.mov"].map((n, i) => mk(T, n, false, 3_000_000 + i * 700_000, i + 1));
  // A few Finder tags, so tag dots show in the preview.
  const tag = (name: string, t: { name: string; color: number }[]) => {
    const e = mockFs[HOME + "/Documents"].find((x) => x.name === name);
    if (e) e.tags = t;
  };
  tag("Budget 2026.xlsx", [{ name: "Green", color: 2 }]);
  tag("Resume.pdf", [{ name: "Red", color: 6 }]);
  tag("Thesis draft.docx", [{ name: "Orange", color: 7 }, { name: "Blue", color: 4 }]);
  tag("Projects", [{ name: "Blue", color: 4 }]);
  mockFs[F] = [mk(F, "x1", true), mk(F, "x2", true), mk(F, "x3", true), mk(F, "summary.dta", false, 52_000, 2), mk(F, "readme.txt", false, 900, 3)];
  mockFs[F + "/x1"] = [mk(F + "/x1", "survey_2024.dta", false, 1_200_000, 4), mk(F + "/x1", "codebook.pdf", false, 300_000, 4)];
  mockFs[F + "/x2"] = [mk(F + "/x2", "panel.dta", false, 8_400_000, 6), mk(F + "/x2", "old", true, 0, 9)];
  mockFs[F + "/x2/old"] = [mk(F + "/x2/old", "panel_v1.dta", false, 7_900_000, 40)];
  mockFs[F + "/x3"] = [mk(F + "/x3", "analysis.do", false, 4_000, 1)];
  mockFs["/Volumes/SanDisk"] = [mk("/Volumes/SanDisk", "Photos 2025", true, 0, 20), mk("/Volumes/SanDisk", "thesis_backup.zip", false, 2_400_000_000, 3)];
  mockFs["/Volumes/Backup"] = [mk("/Volumes/Backup", "Time Machine", true, 0, 2)];
  mockFs[HOME + "/Downloads"] = [
    mk(HOME + "/Downloads", "holiday.jpg", false, 3_200_000, 1),
    mk(HOME + "/Downloads", "setup.dmg", false, 120_000_000, 4),
    mk(HOME + "/Downloads", "archive.zip", false, 22_000_000, 7),
    mk(HOME + "/Downloads", "Holiday photos.zip", false, 9_000_000, 3),
    mk(HOME + "/Downloads", "song.mp3", false, 6_100_000, 30),
    mk(HOME + "/Downloads", "clip.mp4", false, 88_000_000, 2),
  ];
}
seed();

async function mock(cmd: string, a: Record<string, any> = {}): Promise<unknown> {
  const parentOf = (p: string) => p.slice(0, p.lastIndexOf("/")) || "/";
  switch (cmd) {
    case "home_dir": return HOME;
    case "locations": return [
      { name: "Home", path: HOME, kind: "home" },
      { name: "Desktop", path: HOME + "/Desktop", kind: "desktop" },
      { name: "Downloads", path: HOME + "/Downloads", kind: "downloads" },
      { name: "Documents", path: HOME + "/Documents", kind: "documents" },
      { name: "Pictures", path: HOME + "/Pictures", kind: "pictures" },
      { name: "Music", path: HOME + "/Music", kind: "music" },
      { name: "Videos", path: HOME + "/Movies", kind: "videos" },
      { name: "Applications", path: "/Applications", kind: "applications" },
      { name: "Macintosh HD", path: "/", kind: "drive" },
    ];
    case "list_dir": return [...(mockFs[a.path] ?? [])];
    case "path_exists": return a.path in mockFs || a.path === "/";
    case "open_path": return;
    case "create_folder": case "create_text_file": {
      const base = cmd === "create_folder" ? "New folder" : "New Text Document";
      const ext = cmd === "create_folder" ? "" : ".txt";
      const list = (mockFs[a.dir] ??= []);
      let name = base + ext, n = 2;
      while (list.some((e) => e.name === name)) name = `${base} (${n++})${ext}`;
      const e = mk(a.dir, name, cmd === "create_folder", 0, 0);
      list.push(e);
      if (e.is_dir) mockFs[e.path] = [];
      return e.path;
    }
    case "rename_item": {
      const list = mockFs[parentOf(a.path)] ?? [];
      const e = list.find((x) => x.path === a.path);
      if (!e) throw "Not found";
      if (list.some((x) => x.name === a.newName && x !== e)) throw `There is already a file with the name "${a.newName}".`;
      const np = parentOf(a.path) + "/" + a.newName;
      Object.assign(e, mk(parentOf(a.path), a.newName, e.is_dir, e.size, 0));
      return np;
    }
    case "trash_items": {
      for (const p of a.paths) {
        const d = parentOf(p);
        mockFs[d] = (mockFs[d] ?? []).filter((x) => x.path !== p);
      }
      return;
    }
    case "undo_move": {
      for (const [orig, cur] of a.pairs as [string, string][]) {
        const from = parentOf(cur), to = parentOf(orig);
        const e = (mockFs[from] ?? []).find((x) => x.path === cur);
        if (!e) continue;
        mockFs[from] = mockFs[from].filter((x) => x !== e);
        (mockFs[to] ??= []).push(mk(to, orig.slice(to.length + 1), e.is_dir, e.size, 0));
      }
      return;
    }
    case "copy_items": case "move_items": {
      const pairs: [string, string][] = [];
      for (const p of a.paths) {
        const src = (mockFs[parentOf(p)] ?? []).find((x) => x.path === p);
        if (!src) continue;
        if (cmd === "move_items") mockFs[parentOf(p)] = mockFs[parentOf(p)].filter((x) => x !== src);
        const dest = (mockFs[a.dest] ??= []);
        let name = src.name;
        if (dest.some((x) => x.name === name)) {
          const dot = src.is_dir ? -1 : name.lastIndexOf(".");
          name = dot > 0 ? `${name.slice(0, dot)} - Copy${name.slice(dot)}` : `${name} - Copy`;
        }
        dest.push(mk(a.dest, name, src.is_dir, src.size, 0));
        pairs.push([p, `${a.dest}/${name}`]);
      }
      return { pairs, failed: [] };
    }
    case "find_conflicts": return [];
    case "trash_info": return { path: HOME + "/.Trash", origins: { "Old draft.docx": HOME + "/Documents/Old draft.docx" } };
    case "tagged_files": return (mockFs[HOME + "/Documents"] ?? []).slice(3, 5);
    case "media_info": return {};
    case "find_orphans": return [
      { id: "com.brave.Browser", size: 1_400_000_000, same_company: false, items: [
        { path: HOME + "/Library/Application Support/BraveSoftware", size: 1_380_000_000, place: "Application Support", by_id: true, suggested: true, needs_admin: false },
        { path: HOME + "/Library/Caches/com.brave.Browser", size: 20_000_000, place: "Caches", by_id: true, suggested: true, needs_admin: false } ] },
      { id: "com.google.Keystone", size: 12_000_000, same_company: true, items: [
        { path: HOME + "/Library/Caches/com.google.Keystone", size: 12_000_000, place: "Caches", by_id: true, suggested: false, needs_admin: false } ] },
    ];
    case "compare_folders": return [
      { rel: "Report.docx", is_dir: false, status: "newer-left", left_size: 48000, right_size: 41000, left_modified: Date.now(), right_modified: Date.now() - 86400000 },
      { rel: "Budget 2026.xlsx", is_dir: false, status: "same", left_size: 48000, right_size: 48000, left_modified: Date.now(), right_modified: Date.now() },
      { rel: "Photos/IMG_0001.jpg", is_dir: false, status: "left", left_size: 2400000, right_size: null, left_modified: Date.now(), right_modified: null },
      { rel: "Notes.txt", is_dir: false, status: "right", left_size: null, right_size: 3000, left_modified: null, right_modified: Date.now() },
      { rel: "Plan.md", is_dir: false, status: "differs", left_size: 1200, right_size: 1400, left_modified: Date.now(), right_modified: Date.now() },
    ];
    case "path_kind": { const pth = String(a.path ?? ""); const f = mockFs[pth]; if (f) return "folder";
      const par = pth.slice(0, pth.lastIndexOf("/")) || "/"; return (mockFs[par] ?? []).some((e: Entry) => e.path === pth) ? "file" : "none"; }
    case "archive_list": return [
      { inner: "Photos", raw: "Photos/", is_dir: true, size: 0, modified: now - 2 * day },
      { inner: "Photos/Beach.jpg", raw: "Photos/Beach.jpg", is_dir: false, size: 2_400_000, modified: now - 2 * day },
      { inner: "Photos/Harbour.png", raw: "Photos/Harbour.png", is_dir: false, size: 3_100_000, modified: now - 2 * day },
      { inner: "Read me.txt", raw: "Read me.txt", is_dir: false, size: 1_200, modified: now - 3 * day },
      { inner: "report.pdf", raw: "report.pdf", is_dir: false, size: 480_000, modified: now - 5 * day },
    ];
    case "archive_extract": return ((a.raws as string[]) ?? []).map((r) => "/tmp/pane-extract/" + r);
    case "archive_open": return "/tmp/pane-open/" + String(a.raw);
    case "archive_test": return 4;
    case "window_start": return null;
    case "recent_files": return [...(mockFs[HOME + "/Documents"] ?? []).filter((e) => !e.is_dir), ...(mockFs[HOME + "/Downloads"] ?? []).filter((e) => !e.is_dir)].slice(0, 9);
    case "run_custom_action": return { ok: true, output: `ran: ${a.command}\n${(a.paths as string[]).join("\n")}` };
    case "rule_preview": {
      const r = a.rule as { folder: string; name: string; action: { type: string; to?: string } };
      const files = (mockFs[r.folder] ?? []).filter((e) => !e.is_dir).slice(0, 3);
      return files.map((e) => ({ rule: r.name, path: e.path, what: r.action.type === "move" ? `Move to ${String(r.action.to).split("/").pop()}` : r.action.type, target: r.action.to ? `${r.action.to}/${e.name}` : null, error: null }));
    }
    case "rules_run": return [];
    case "take_finder_requests": return [];
    case "finder_actions_installed": return false;
    case "set_finder_actions": return;
    case "zip_info": return { zip: /\.zip$/i.test(String(a.path)), encrypted: /encrypted|locked/i.test(String(a.path)), hint: /encrypted|locked/i.test(String(a.path)) ? "Our first dog's name" : null };
    case "sniff_archive": return null;
    case "archive_add": case "archive_delete": return;
    case "compress_zip": {
      const first = String((a.paths as string[])[0]);
      const dir = parentOf(first);
      const name = (a.name as string | null) ?? (a.paths as string[]).length === 1 ? (a.name as string | null) ?? first.split("/").pop()!.replace(/\.[^.]+$/, "") : "Archive";
      const path = `${dir}/${name}.zip`;
      (mockFs[dir] ??= []).push({ name: `${name}.zip`, path, is_dir: false, size: 1_200_000, modified: now, created: now, extension: "zip", hidden: false, readonly: false });
      return { path, aes: !!a.password };
    }
    case "read_for_edit": {
      const name = String(a.path ?? "");
      if (/\.(jpg|png|pdf|zip|dmg|mp4|mov|heic)$/i.test(name)) throw "__binary__ This isn't a text file.";
      const sample = name.endsWith(".tsx") ? "import { useState } from \"react\";\n\nexport function Counter() {\n  const [n, setN] = useState(0);\n  return <button onClick={() => setN(n + 1)}>Clicked {n} times</button>;\n}\n"
        : "Shopping list\n\n- milk\n- bread\n- coffee\n";
      const alt = name.includes("2") ? sample.replace("bread", "sourdough bread").replace("coffee\n", "coffee\n- tea\n") : sample;
      return { text: alt, modified: now, size: alt.length };
    }
    case "write_text": return now;
    case "read_bytes": return { data: btoa("PK\u0003\u0004 sample bytes for the hex view ".repeat(8)), size: 312 };
    case "files_identical": return false;
    case "checksums": return { md5: "900150983cd24fb0d6963f7d28e17f72", sha1: "a9993e364706816aba3e25717850c26c9cd0d89d", sha256: "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad" };
    case "verify_checksums": return [{ name: "setup.dmg", status: "ok", expected: "ab12", actual: "ab12" }, { name: "archive.zip", status: "bad", expected: "cd34", actual: "ff00" }];
    case "save_checksums": return HOME + "/Downloads/setup.dmg.sha256";
    case "cloud_places": return [{ name: "iCloud Drive", path: HOME + "/Library/Mobile Documents/com~apple~CloudDocs", kind: "icloud" },
      { name: "Google Drive", path: HOME + "/Library/CloudStorage/GoogleDrive-you@gmail.com", kind: "gdrive" }];
    case "biggest_files": return { files: [{ path: HOME + "/Movies/Holiday.mov", size: 8.2e9, modified: Date.now(), is_dir: false }],
      children: [{ path: HOME + "/Library", size: 48e9, modified: Date.now(), is_dir: true }] };
    case "disk_map": return { name: "you", path: HOME, size: 120e9, is_dir: true, children: [
      { name: "Library", path: HOME + "/Library", size: 48e9, is_dir: true, children: [
        { name: "Application Support", path: "", size: 30e9, is_dir: true, children: [] }, { name: "Caches", path: "", size: 12e9, is_dir: true, children: [] } ] },
      { name: "Movies", path: HOME + "/Movies", size: 32e9, is_dir: true, children: [] },
      { name: "Documents", path: HOME + "/Documents", size: 22e9, is_dir: true, children: [
        { name: "Projects", path: "", size: 14e9, is_dir: true, children: [] } ] },
      { name: "Downloads", path: HOME + "/Downloads", size: 12e9, is_dir: true, children: [] },
      { name: "Pictures", path: HOME + "/Pictures", size: 6e9, is_dir: true, children: [] } ] };
    case "scan_app": {
      const lib = HOME + "/Library";
      return {
        path: String(a?.path), name: "Slack", bundle_id: "com.tinyspeck.slackmacgap", version: "4.41.105", size: 512_000_000, running: false, protected: null,
        leftovers: [
          { path: lib + "/Application Support/Slack", size: 1_240_000_000, place: "Application Support", by_id: false, suggested: true, needs_admin: false },
          { path: lib + "/Caches/com.tinyspeck.slackmacgap", size: 84_000_000, place: "Caches", by_id: true, suggested: true, needs_admin: false },
          { path: lib + "/Containers/com.tinyspeck.slackmacgap", size: 2_100_000, place: "Containers", by_id: true, suggested: true, needs_admin: false },
          { path: lib + "/Preferences/com.tinyspeck.slackmacgap.plist", size: 4_096, place: "Preferences", by_id: true, suggested: true, needs_admin: false },
          { path: lib + "/Saved Application State/com.tinyspeck.slackmacgap.savedState", size: 12_000, place: "Saved Application State", by_id: true, suggested: true, needs_admin: false },
          { path: "/Library/LaunchDaemons/com.tinyspeck.slackmacgap.helper.plist", size: 900, place: "LaunchDaemons", by_id: true, suggested: true, needs_admin: true },
        ],
      };
    }
    case "dev_apps": return { vscode: true, iterm: false };
    case "ds_store_settings": return { network: false, usb: false };
    case "all_apps": return ["Calculator", "Chess", "Google Chrome", "Preview", "QuickTime Player", "Safari", "TextEdit", "Visual Studio Code", "VLC"]
      .map((n) => ({ name: n, path: `/Applications/${n}.app`, is_default: false }));
    case "apps_for_file": {
      const ext = String(a.path).split(".").pop();
      const sets: Record<string, string[]> = {
        txt: ["TextEdit", "Visual Studio Code", "Pages"], pdf: ["Preview", "Google Chrome", "Safari"],
        jpg: ["Preview", "Photos"], xlsx: ["Numbers", "Microsoft Excel"], mp3: ["Music", "QuickTime Player", "VLC"],
      };
      return (sets[ext ?? ""] ?? ["TextEdit"]).map((n, i) => ({ name: n, path: `/Applications/${n}.app`, is_default: i === 0 }));
    }
    case "open_with": return;
    case "file_icons": return {};
    case "thumbnail": return null;
    case "volumes": return [
      { name: "Macintosh HD", path: "/", total: 494_000_000_000, free: 123_400_000_000, kind: "internal", ejectable: false, is_boot: true },
      ...(mockEjected ? [] : [{ name: "SanDisk", path: "/Volumes/SanDisk", total: 1_000_000_000_000, free: 604_200_000_000, kind: "external", ejectable: true, is_boot: false }]),
      { name: "Backup", path: "/Volumes/Backup", total: 2_000_000_000_000, free: 120_000_000_000, kind: "external", ejectable: true, is_boot: false },
    ];
    case "eject_volume": if (a.path === "/Volumes/SanDisk") mockEjected = true; return;
    case "cancel_transfer": return;
    case "item_info": {
      const e = (mockFs[parentOf(a.path)] ?? []).find((x) => x.path === a.path);
      const name = e?.name ?? a.path.split("/").pop();
      return {
        name, path: a.path, parent: parentOf(a.path), is_dir: e?.is_dir ?? true, is_package: name.endsWith(".app"), is_symlink: false, link_target: null,
        size: e?.is_dir ? 0 : e?.size ?? 0, on_disk: e?.is_dir ? 0 : Math.ceil((e?.size ?? 0) / 4096) * 4096,
        created: e?.created ?? now, modified: e?.modified ?? now, accessed: now,
        readonly: false, hidden: name.startsWith("."), dot_hidden: name.startsWith("."), locked: false,
        owner: "sachu", group: "staff", mode: e?.is_dir ? "rwxr-xr-x" : "rw-r--r--",
        where_from: e && !e.is_dir && a.path.includes("/Downloads/") ? ["https://example.com/files/" + name, "https://example.com/"] : [],
        tags: e?.tags ?? [], version: name.endsWith(".app") ? "1.4.2" : null,
      };
    }
    case "props_size": {
      const id = a.id as number;
      const sizes = (a.paths as string[]).map((p) => (mockFs[parentOf(p)] ?? []).find((x) => x.path === p));
      const files = sizes.reduce((n, e) => n + (e?.is_dir ? 23 : 1), 0), folders = sizes.reduce((n, e) => n + (e?.is_dir ? 4 : 0), 0);
      const total = sizes.reduce((n, e) => n + (e?.is_dir ? 48_200_000 : e?.size ?? 0), 0);
      [0.35, 0.7, 1].forEach((f, i) => setTimeout(() => mockSizeCb?.({ id, size: Math.round(total * f), on_disk: Math.round(total * f * 1.02), files: Math.round(files * f), folders: Math.round(folders * f), done: f === 1 }), 300 * (i + 1)));
      return;
    }
    case "props_cancel": return;
    case "set_attribute": return;
    case "properties": {
      const e = (mockFs[parentOf(a.path)] ?? []).find((x) => x.path === a.path);
      return {
        name: e?.name ?? a.path, path: a.path, is_dir: e?.is_dir ?? true, size: e?.size ?? 0,
        files: 3, folders: 1, created: e?.created ?? now, modified: e?.modified ?? now,
        accessed: now, readonly: false, hidden: false,
      };
    }
  }
  throw `Unknown command ${cmd}`;
}
