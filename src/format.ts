// Windows-style formatting for sizes, dates, file types and paths.

/** Explorer shows sizes in whole KB in the Details view: "1 KB", "2,048 KB". */
export function sizeKB(bytes: number): string {
  if (bytes === 0) return "0 KB";
  return `${Math.max(1, Math.ceil(bytes / 1024)).toLocaleString()} KB`;
}

/** Human size used in the status bar and Properties: "4.20 MB". */
export function sizeHuman(bytes: number): string {
  const units = ["bytes", "KB", "MB", "GB", "TB"];
  let v = bytes, i = 0;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  if (i === 0) return `${bytes.toLocaleString()} bytes`;
  return `${v.toFixed(v < 10 ? 2 : v < 100 ? 1 : 0)} ${units[i]}`;
}

export function dateTime(ms: number | null): string {
  if (ms == null) return "";
  const d = new Date(ms);
  return d.toLocaleDateString(undefined, { day: "2-digit", month: "2-digit", year: "numeric" }) +
    " " + d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
}

const TYPES: Record<string, string> = {
  txt: "Text Document", md: "Markdown File", pdf: "PDF Document", doc: "Word Document",
  docx: "Word Document", xls: "Excel Worksheet", xlsx: "Excel Worksheet", csv: "CSV File",
  ppt: "PowerPoint Presentation", pptx: "PowerPoint Presentation", jpg: "JPG File", jpeg: "JPEG File",
  png: "PNG File", gif: "GIF File", heic: "HEIC File", svg: "SVG Document", webp: "WEBP File",
  mp3: "MP3 File", wav: "WAV File", m4a: "M4A File", flac: "FLAC File", mp4: "MP4 File",
  mov: "MOV File", mkv: "MKV File", zip: "Compressed (zipped) Folder", rar: "RAR File",
  "7z": "7Z File", dmg: "Disk Image File", app: "Application", exe: "Application",
  html: "HTML Document", css: "CSS Source File", js: "JavaScript File", ts: "TypeScript File",
  tsx: "TSX File", json: "JSON File", py: "Python File", rs: "Rust Source File",
  dta: "Stata Data File", do: "Stata Do-file", sav: "SPSS Data File", rds: "R Data File", rdata: "R Workspace",
  sas7bdat: "SAS Data File", parquet: "Parquet File", ipynb: "Jupyter Notebook", r: "R Script",
};

export function typeLabel(isDir: boolean, ext: string): string {
  if (isDir) return ext === "app" ? "Application" : "File folder";
  if (!ext) return "File";
  return TYPES[ext] ?? `${ext.toUpperCase()} File`;
}

// ---------- Paths (works for both "/Users/x" and "C:\\Users\\x") ----------

export const isWinPath = (p: string) => /^[A-Za-z]:[\\/]/.test(p) || p.includes("\\");
export const sep = (p: string) => (isWinPath(p) ? "\\" : "/");

export interface Crumb { label: string; path: string }

/** The virtual "This PC" page (drives and main folders). */
export const THIS_PC = "::thispc";
/** Files you opened lately (sidebar > Recents). */
export const RECENTS = "::recents";
/** "::tag:Red" lists everything tagged Red. */
export const TAG_PREFIX = "::tag:";
/** Inside an archive: "::archive:/path/to/file.zip!/Folder/sub" (empty after "!/" for the top). */
export const ARCH_PREFIX = "::archive:";
export const archPath = (archive: string, inner = "") => `${ARCH_PREFIX}${archive}!/${inner}`;
export function archParts(path: string): { archive: string; inner: string } | null {
  if (!path.startsWith(ARCH_PREFIX)) return null;
  const rest = path.slice(ARCH_PREFIX.length);
  const i = rest.indexOf("!/");
  return i < 0 ? { archive: rest, inner: "" } : { archive: rest.slice(0, i), inner: rest.slice(i + 2).replace(/\/+$/, "") };
}
/** Archives Pane can open like folders (bsdtar reads them all), split ones ("x.zip.001") too. */
export const isBrowsableArchive = (name: string) =>
  /\.(zip|zipx|jar|war|apk|ipa|cbz|cbr|cb7|7z|rar|tar|tgz|tbz2?|txz|tzst|iso|cpio|xar|pkg|deb|rpm|cab|lzh|lha|tar\.(gz|bz2|xz|zst|lz4|lzma|z))(\.001)?$/i.test(name);
/** Archives opened from inside other archives: their temporary copy -> where they are in the outer one. */
const archAlias = new Map<string, string>();
export const setArchiveAlias = (real: string, virtual: string) => { archAlias.set(real, virtual); };
/** Pages that aren't real folders (This PC, tag lists): nothing can be created or dropped there. */
export const isVirtual = (path: string) => path.startsWith("::");
let bootName = "Macintosh HD";
export const setBootName = (name: string) => { bootName = name; };

/** Breadcrumbs, Windows style: This PC > Macintosh HD > Users > ..., or This PC > SanDisk > ... for drives. */
export function crumbs(path: string): Crumb[] {
  // A list of everything with one tag: no folders above it.
  if (path === RECENTS) return [{ label: "Recents", path }];
  if (path.startsWith(TAG_PREFIX)) return [{ label: `Tag: ${path.slice(TAG_PREFIX.length)}`, path }];
  // Inside an archive: the folders down to the archive, then the folders inside it.
  const arc = archParts(path);
  if (arc) {
    const outer = crumbs(archAlias.get(arc.archive) ?? arc.archive);
    outer[outer.length - 1] = { ...outer[outer.length - 1], path: archPath(arc.archive) };
    let acc = "";
    for (const part of arc.inner.split("/").filter(Boolean)) {
      acc = acc ? `${acc}/${part}` : part;
      outer.push({ label: part, path: archPath(arc.archive, acc) });
    }
    return outer;
  }
  const out: Crumb[] = [{ label: "This PC", path: THIS_PC }];
  if (path === THIS_PC || !path) return out;
  // The Trash shows by its name, not as ".Trash" inside your home folder.
  const trash = path.match(/^(\/Users\/[^/]+)\/\.Trash$/);
  if (trash) return [...out, { label: "Trash", path }];
  const parts = path.split(/[\\/]/).filter(Boolean);
  if (sep(path) === "/") {
    let acc = "", start = 0;
    if (parts[0] === "Volumes" && parts.length >= 2) {
      acc = "/Volumes/" + parts[1];
      out.push({ label: parts[1], path: acc });
      start = 2;
    } else {
      out.push({ label: bootName, path: "/" });
    }
    for (const p of parts.slice(start)) { acc += "/" + p; out.push({ label: p, path: acc }); }
  } else {
    let acc = "";
    parts.forEach((p, i) => {
      acc = i === 0 ? p + "\\" : acc.replace(/\\?$/, "\\") + p;
      out.push({ label: i === 0 ? `Local Disk (${p})` : p, path: acc });
    });
  }
  return out;
}

/** Drive capacities in decimal units, matching the drive's label and Finder ("1 TB"). */
export function sizeDrive(bytes: number): string {
  if (bytes >= 1e12) return `${(bytes / 1e12).toFixed(bytes >= 1e13 ? 0 : 2)} TB`;
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(bytes >= 1e11 ? 0 : 1)} GB`;
  return `${Math.round(bytes / 1e6)} MB`;
}

export function parentOf(path: string): string | null {
  const c = crumbs(path);
  return c.length > 1 ? c[c.length - 2].path : null;
}

export function baseName(path: string): string {
  const c = crumbs(path);
  return c[c.length - 1]?.label ?? path;
}

/**
 * Turns a pasted or typed location into a plain path: strips quotes (from "Copy as path" in Pane
 * or Windows), file:// links, Terminal-style escaped spaces, expands ~ to the home folder, and adds the
 * leading / that's often missing (Users/..., Volumes/...).
 */
export function cleanPath(input: string, home: string): string {
  let t = input.split(/\r?\n/).map((l) => l.trim()).find(Boolean) ?? "";
  for (let i = 0; i < 2; i++) {
    const m = t.match(/^(["'\u201C\u2018])(.*)(["'\u201D\u2019])$/s);
    if (m) t = m[2].trim();
  }
  if (/^file:\/\//i.test(t)) {
    try { t = decodeURIComponent(new URL(t).pathname); } catch { t = t.replace(/^file:\/\/(localhost)?/i, ""); }
  }
  if (!t.includes("/") ? false : /\\ /.test(t)) t = t.replace(/\\(.)/g, "$1");
  if (t === "~") t = home;
  else if (t.startsWith("~/")) t = home + t.slice(1);
  if (/^(Users|Volumes|Applications|System|Library|private|tmp|opt)\//.test(t)) t = "/" + t;
  if (t.length > 1) t = t.replace(/\/+$/, "");
  return t.normalize("NFC");
}
