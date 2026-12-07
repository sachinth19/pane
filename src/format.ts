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

export function crumbs(path: string, rootLabel = "This PC"): Crumb[] {
  const s = sep(path);
  const parts = path.split(/[\\/]/).filter(Boolean);
  const out: Crumb[] = [];
  if (s === "/") {
    out.push({ label: rootLabel, path: "/" });
    let acc = "";
    for (const p of parts) { acc += "/" + p; out.push({ label: p, path: acc }); }
  } else {
    let acc = "";
    parts.forEach((p, i) => {
      acc = i === 0 ? p + "\\" : acc.replace(/\\?$/, "\\") + p;
      out.push({ label: i === 0 ? `Local Disk (${p})` : p, path: acc });
    });
  }
  return out;
}

export function parentOf(path: string): string | null {
  const c = crumbs(path);
  return c.length > 1 ? c[c.length - 2].path : null;
}

export function baseName(path: string): string {
  const c = crumbs(path);
  return c[c.length - 1]?.label ?? path;
}
