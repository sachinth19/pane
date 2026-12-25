import { useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronRight12Regular } from "@fluentui/react-icons";
import { api } from "../api";
import type { Entry } from "../api";
import { FileIcon } from "../fileIcons";
import { Thumb } from "./Thumb";
import { dateTime, sizeHuman, typeLabel } from "../format";

/**
 * Column view (Finder's Miller columns). The last full column is the folder you're in and works
 * like any other view; the columns to its left are the folders above it, and a column on the
 * right peeks into the selected folder or previews the selected file.
 */

/** The folders shown to the left of `path`, each with the one that comes next. */
export function columnTrail(path: string, home: string): [string, string][] {
  const root = home && (path === home || path.startsWith(home + "/")) ? home
    : /^\/Volumes\/[^/]+/.exec(path)?.[0] ?? "/";
  if (path === root || !path.startsWith(root)) return [];
  const rest = path.slice(root.length).split("/").filter(Boolean);
  const out: [string, string][] = [];
  let dir = root;
  for (const part of rest) {
    const next = (dir === "/" ? "" : dir) + "/" + part;
    out.push([dir, next]);
    dir = next;
  }
  return out;
}

const cache = new Map<string, { at: number; list: Entry[] }>();
async function listing(dir: string): Promise<Entry[]> {
  const hit = cache.get(dir);
  if (hit && Date.now() - hit.at < 5000) return hit.list;
  const list = await api.listDir(dir);
  list.sort((a, b) => (a.is_dir !== b.is_dir ? (a.is_dir ? -1 : 1) : a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" })));
  cache.set(dir, { at: Date.now(), list });
  if (cache.size > 64) cache.delete(cache.keys().next().value as string);
  return list;
}

const isFolder = (e: Entry) => e.is_dir && e.extension !== "app";

/** A folder above the current one (or the one being peeked into). Clicking goes there. */
export function TrailColumn(p: { dir: string; next: string | null; showHidden: boolean; onGo: (dir: string, select?: string) => void }) {
  const [list, setList] = useState<Entry[] | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let live = true;
    setList(null);
    listing(p.dir).then((l) => { if (live) setList(l); }).catch(() => { if (live) setList([]); });
    return () => { live = false; };
  }, [p.dir]);
  // keep the highlighted folder in sight
  useEffect(() => {
    ref.current?.querySelector(".on-path")?.scrollIntoView({ block: "nearest" });
  }, [list, p.next]);
  const shown = (list ?? []).filter((e) => p.showHidden || !e.hidden);
  return (
    <div ref={ref} className="mcol trail" data-drop={p.dir}>
      {shown.map((e) => (
        <div key={e.path} title={e.name}
          className={"mrow" + (e.path === p.next ? " on-path" : "") + (e.hidden ? " dim" : "")}
          {...(isFolder(e) ? { "data-drop": e.path } : {})}
          onMouseDown={(ev) => { if (ev.button === 0) p.onGo(isFolder(e) ? e.path : p.dir, isFolder(e) ? undefined : e.path); }}>
          <FileIcon isDir={e.is_dir} ext={e.extension} size={16} path={e.path} />
          <span className="mname">{e.name}</span>
          {isFolder(e) && <ChevronRight12Regular className="mchev" />}
        </div>
      ))}
      {list && !shown.length && <div className="mcol-empty">Empty folder</div>}
    </div>
  );
}

/** The column after the current folder: a peek into the selected folder, or a preview of the file. */
export function PeekColumn(p: { entry: Entry; showHidden: boolean; onGo: (dir: string, select?: string) => void }) {
  const e = p.entry;
  if (isFolder(e)) return <TrailColumn dir={e.path} next={null} showHidden={p.showHidden} onGo={p.onGo} />;
  return (
    <div className="mcol mpreview">
      <div className="mpreview-art"><Thumb entry={e} size={200} iconSize={96} /></div>
      <div className="mpreview-name">{e.name}</div>
      <div className="mpreview-kind">{typeLabel(e.is_dir, e.extension)}{e.is_dir ? "" : ` · ${sizeHuman(e.size)}`}</div>
      <dl>
        {e.created != null && <><dt>Created</dt><dd>{dateTime(e.created)}</dd></>}
        <dt>Modified</dt><dd>{dateTime(e.modified)}</dd>
      </dl>
    </div>
  );
}

/** Scrolls to the newest column whenever the folder or the peek changes. */
export function ColumnsShell(p: { children: ReactNode; stamp: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (el) el.scrollTo({ left: el.scrollWidth, behavior: "smooth" });
  }, [p.stamp]);
  return <div ref={ref} className="columns-view">{p.children}</div>;
}
