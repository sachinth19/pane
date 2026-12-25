// The search box's language (the matching itself happens in Rust, src-tauri/src/query.rs):
// suggestions while typing, recent searches, the words to highlight in results, and a small
// matcher for the browser preview.

import type { Entry } from "./api";

export interface Suggestion {
  /** What goes into the box. */
  insert: string;
  label: string;
  hint?: string;
}

const KEYWORDS: { key: string; hint: string; values: [string, string][] }[] = [
  { key: "kind:", hint: "picture, video, music, document, pdf, folder…", values: [
    ["picture", "Pictures"], ["video", "Videos"], ["music", "Music and audio"], ["document", "Documents"], ["pdf", "PDFs"],
    ["spreadsheet", "Spreadsheets"], ["presentation", "Presentations"], ["archive", "Archives"], ["app", "Apps"],
    ["code", "Code"], ["folder", "Folders"], ["file", "Files (not folders)"]] },
  { key: "ext:", hint: "file extension, e.g. ext:jpg;png", values: [["pdf", ".pdf"], ["docx", ".docx"], ["jpg;png", ".jpg or .png"], ["zip", ".zip"]] },
  { key: "size:", hint: ">10mb, <1mb, 1mb..50mb, large", values: [
    [">100mb", "Over 100 MB"], [">1gb", "Over 1 GB"], ["<1mb", "Under 1 MB"], ["empty", "Empty (0 bytes)"],
    ["small", "Small (16 KB – 1 MB)"], ["medium", "Medium (1 – 128 MB)"], ["large", "Large (128 MB – 1 GB)"], ["huge", "Huge (1 – 4 GB)"]] },
  { key: "date:", hint: "when it was last changed: today, lastweek, 2026…", values: [
    ["today", "Today"], ["yesterday", "Yesterday"], ["thisweek", "This week"], ["lastweek", "Last week"], ["thismonth", "This month"],
    ["lastmonth", "Last month"], ["thisyear", "This year"], ["lastyear", "Last year"], ["older", "Before this year"]] },
  { key: "created:", hint: "when it was made: today, 2025, >2026-03-01", values: [["today", "Today"], ["thisweek", "This week"], ["thismonth", "This month"], ["thisyear", "This year"]] },
  { key: "tag:", hint: "Finder tag, e.g. tag:red", values: [["red", "Red"], ["orange", "Orange"], ["yellow", "Yellow"], ["green", "Green"], ["blue", "Blue"], ["purple", "Purple"]] },
  { key: "in:", hint: "only inside folders with this in their path", values: [] },
  { key: "name:", hint: "only the name, e.g. name:invoice*", values: [] },
  { key: "content:", hint: "text inside files (Spotlight), e.g. content:\"total due\"", values: [] },
  { key: "regex:", hint: "a regular expression on the name", values: [] },
];

/** The word the cursor is in: where it starts and what it says. */
function currentWord(text: string, cursor: number): { start: number; word: string } {
  let start = cursor;
  let quoted = false;
  for (let i = 0; i < cursor; i++) if (text[i] === '"') quoted = !quoted;
  while (start > 0 && (quoted || !/\s/.test(text[start - 1]))) {
    start--;
    if (text[start] === '"') quoted = !quoted;
  }
  return { start, word: text.slice(start, cursor) };
}

/** Suggestions for what's being typed, and the range of text a pick replaces. */
export function suggest(text: string, cursor: number): { from: number; to: number; items: Suggestion[] } {
  const { start, word } = currentWord(text, cursor);
  const w = word.replace(/^[-!]/, "");
  const neg = word.length - w.length;
  const lw = w.toLowerCase();
  const colon = lw.indexOf(":");
  if (colon > 0) {
    const kw = KEYWORDS.find((k) => k.key === lw.slice(0, colon + 1));
    const typed = lw.slice(colon + 1);
    const items = (kw?.values ?? [])
      .filter(([v, l]) => v !== typed && (v.startsWith(typed) || l.toLowerCase().includes(typed)))
      .map(([v, l]) => ({ insert: word.slice(0, neg) + kw!.key + v + " ", label: kw!.key + v, hint: l }));
    return { from: start, to: cursor, items };
  }
  if (lw.length >= 1) {
    const items = KEYWORDS.filter((k) => k.key.startsWith(lw) && k.key !== lw)
      .map((k) => ({ insert: word.slice(0, neg) + k.key, label: k.key, hint: k.hint }));
    return { from: start, to: cursor, items };
  }
  return { from: cursor, to: cursor, items: [] };
}

/** Shown under an empty search box. */
export const SEARCH_TIPS: Suggestion[] = [
  { insert: "kind:", label: "kind:pdf", hint: "only one kind of file" },
  { insert: "size:>", label: "size:>100mb", hint: "by size" },
  { insert: "date:", label: "date:lastweek", hint: "by date changed" },
  { insert: "", label: "cat | dog  ·  report -draft", hint: "either word · without a word" },
];

// ---------- recent searches ----------

const RECENT_KEY = "pane.recentSearches";
export function recentSearches(): string[] {
  try { const v = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]"); return Array.isArray(v) ? v.slice(0, 10) : []; } catch { return []; }
}
export function rememberSearch(q: string) {
  const t = q.trim();
  if (t.length < 2 || t.startsWith("::")) return;
  const next = [t, ...recentSearches().filter((x) => x !== t)].slice(0, 10);
  try { localStorage.setItem(RECENT_KEY, JSON.stringify(next)); } catch { /* ignore */ }
}
export function forgetSearches() { try { localStorage.removeItem(RECENT_KEY); } catch { /* ignore */ } }

// ---------- highlighting ----------

/** Plain words searched for in names (not keywords, not excluded), lowercased, for highlighting. */
export function highlightWords(q: string): string[] {
  const out: string[] = [];
  const re = /"([^"]+)"|(\S+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(q))) {
    const t = m[1] ?? m[2];
    if (!m[1] && (/^[-!]/.test(t) || t === "|" || /^(OR|AND|NOT)$/.test(t) || t.startsWith("/"))) continue;
    if (!m[1] && /^[a-z]+:/i.test(t)) {
      const [k, v] = [t.slice(0, t.indexOf(":")).toLowerCase(), t.slice(t.indexOf(":") + 1)];
      if (k === "name" && v) out.push(...v.toLowerCase().split(/[*?]+/).filter(Boolean));
      continue;
    }
    out.push(...t.toLowerCase().split(/[*?]+/).filter(Boolean));
  }
  return [...new Set(out)].filter((w) => w.length > 0);
}

/** Splits a name into [text, matched] pieces for the words being searched for. */
export function highlightParts(name: string, words: string[]): [string, boolean][] {
  if (!words.length) return [[name, false]];
  const lower = name.toLowerCase();
  const marks = new Array(name.length).fill(false);
  for (const w of words) {
    let i = lower.indexOf(w);
    while (i >= 0) { for (let k = i; k < i + w.length; k++) marks[k] = true; i = lower.indexOf(w, i + w.length); }
  }
  const parts: [string, boolean][] = [];
  for (let i = 0; i < name.length; i++) {
    const last = parts[parts.length - 1];
    if (last && last[1] === marks[i]) last[0] += name[i]; else parts.push([name[i], marks[i]]);
  }
  return parts;
}

// ---------- browser preview ----------

const KINDS: Record<string, string[]> = {
  picture: ["jpg", "jpeg", "png", "heic", "gif", "webp", "svg"], video: ["mp4", "mov", "mkv", "avi"], music: ["mp3", "m4a", "wav", "flac"],
  document: ["pdf", "doc", "docx", "txt", "md", "xls", "xlsx", "csv", "ppt", "pptx"], pdf: ["pdf"], archive: ["zip", "rar", "7z", "tar", "gz", "dmg"],
};

/** A rough version of the Rust matcher, for the browser preview's sample files. */
export function previewMatch(e: Entry, q: string): boolean {
  const groups = q.split(/\s+\|\s+|\s+OR\s+/).map((g) => g.trim()).filter(Boolean);
  return groups.some((g) => (g.match(/"[^"]+"|\S+/g) ?? []).every((tok) => {
    let neg = false;
    let t = tok;
    if (/^[-!]./.test(t)) { neg = true; t = t.slice(1); }
    const name = e.name.toLowerCase();
    let ok: boolean;
    const kv = t.match(/^([a-z]+):(.+)$/i);
    if (kv) {
      const [k, v] = [kv[1].toLowerCase(), kv[2].toLowerCase().replace(/"/g, "")];
      if (k === "kind") ok = v === "folder" ? e.is_dir : v === "file" ? !e.is_dir : (KINDS[v] ?? []).includes(e.extension);
      else if (k === "ext") ok = v.split(/[;,]/).includes(e.extension);
      else if (k === "size") { const n = parseFloat(v.replace(/[<>]/g, "")) * (/gb/.test(v) ? 1e9 : /mb/.test(v) ? 1e6 : /kb/.test(v) ? 1e3 : 1); ok = !e.is_dir && (v.startsWith(">") ? e.size > n : v.startsWith("<") ? e.size < n : true); }
      else ok = true;
    } else if (/^\/.+\/$/.test(t)) {
      try { ok = new RegExp(t.slice(1, -1), "i").test(e.name); } catch { ok = false; }
    } else {
      const w = t.replace(/"/g, "").toLowerCase();
      ok = /[*?]/.test(w) ? new RegExp("^" + w.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".") + "$").test(name) : name.includes(w);
    }
    return ok !== neg;
  }));
}
