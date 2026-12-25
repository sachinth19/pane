import { useEffect, useRef, useState } from "react";
import { ChevronUp12Regular, ChevronDown12Regular, ChevronRight12Regular } from "@fluentui/react-icons";
import { ColumnsShell, PeekColumn, TrailColumn, columnTrail } from "./ColumnParts";
import type { Entry, MediaInfo } from "../api";
import type { ExtraColumn } from "../settings";
import { tagHex } from "./ContextMenu";
import type { Group, SortKey, ViewMode } from "../types";
import { highlightParts } from "../searchQuery";
import { VIEW_ORDER } from "../types";
import { FileIcon } from "../fileIcons";
import { Thumb } from "./Thumb";
import { dateTime, sizeHuman, sizeKB, typeLabel } from "../format";

interface Props {
  entries: Entry[];
  currentPath: string;
  /** Set while showing search results: adds a Folder column relative to this root. */
  searchRoot: string | null;
  view: ViewMode;
  selected: Set<string>;
  cutPaths: Set<string>;
  renaming: string | null;
  sortKey: SortKey;
  sortAsc: boolean;
  emptyText: string;
  onSort: (k: SortKey) => void;
  onItemMouseDown: (e: React.MouseEvent, index: number) => void;
  onOpen: (entry: Entry) => void;
  onBackgroundClick: () => void;
  /** Drag-to-select (the blue box) changed the selection. */
  onMarqueeSelect: (paths: Set<string>) => void;
  /** Cmd/Ctrl + scroll wheel (or pinch) changes the view size, like Windows. */
  onView: (v: ViewMode) => void;
  onContextMenu: (e: React.MouseEvent, entry: Entry | null) => void;
  onRenameCommit: (entry: Entry, newName: string) => void;
  onRenameCancel: () => void;
  /** Total sizes of folders, worked out in the background (Details view). */
  dirSizes?: Map<string, number>;
  /** Narrow version for split view: no Type column. */
  compact?: boolean;
  /** Extra columns chosen in View > Columns. */
  extraCols?: ExtraColumn[];
  /** Picture sizes and running times, for those columns. */
  media?: Record<string, MediaInfo>;
  /** Group by: sections in order, each a run of `entries` (collapsed ones have none). */
  groups?: Group[] | null;
  onToggleGroup?: (key: string) => void;
  /** Words to highlight in names (search results). */
  highlight?: string[];
  /** Searches inside files: the matching line of each result. */
  snippets?: Record<string, string>;
  /** Column view: where it starts, and how to go to a folder (selecting an item in it). */
  home?: string;
  showHidden?: boolean;
  onGo?: (dir: string, select?: string) => void;
}

const COLS: { key: SortKey; label: string; width: number; align?: "right"; searchOnly?: boolean; extra?: boolean }[] = [
  { key: "name", label: "Name", width: 300 },
  { key: "folder", label: "Folder", width: 240, searchOnly: true },
  { key: "modified", label: "Date modified", width: 160 },
  { key: "created", label: "Date created", width: 160, extra: true },
  { key: "type", label: "Type", width: 150 },
  { key: "size", label: "Size", width: 90, align: "right" },
  { key: "tags", label: "Tags", width: 110, extra: true },
  { key: "dimensions", label: "Dimensions", width: 110, extra: true },
  { key: "duration", label: "Length", width: 80, align: "right", extra: true },
];

/** 3725 s -> "1:02:05", 75 s -> "1:15". */
export const clock = (s: number) => {
  const t = Math.round(s), h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), sec = t % 60;
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}` : `${m}:${String(sec).padStart(2, "0")}`;
};

/** Coloured dots for an item's tags, after its name like Finder. */
export function TagDots({ e }: { e: Entry }) {
  if (!e.tags?.length) return null;
  return (
    <span className="tag-dots" title={e.tags.map((t) => t.name).join(", ")}>
      {e.tags.slice(0, 4).map((t) => <span key={t.name} className="tag-dot" style={{ background: t.color ? tagHex(t.color) : "transparent", borderColor: t.color ? tagHex(t.color) : "var(--muted)" }} />)}
    </span>
  );
}

/** Picture box and icon size for each icon view, in pixels. */
const TILE: Record<"xl" | "large" | "medium", { box: number; icon: number }> = {
  xl: { box: 196, icon: 128 },
  large: { box: 88, icon: 72 },
  medium: { box: 48, icon: 40 },
};

/** "folder1/x1" for a result inside the search root. */
export function relativeFolder(path: string, root: string): string {
  const parent = path.slice(0, Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\")));
  const rootName = root.split(/[\\/]/).filter(Boolean).pop() ?? root;
  if (parent === root || parent + "/" === root) return rootName;
  return parent.startsWith(root) ? rootName + parent.slice(root.replace(/[\\/]$/, "").length) : parent;
}

/** Inline rename box. Like Windows, it pre-selects the name without the extension. */
function RenameBox({ entry, onCommit, onCancel }: { entry: Entry; onCommit: (n: string) => void; onCancel: () => void }) {
  const ref = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  useEffect(() => {
    const el = ref.current!;
    el.focus();
    const dot = entry.is_dir ? -1 : entry.name.lastIndexOf(".");
    el.setSelectionRange(0, dot > 0 ? dot : entry.name.length);
  }, []);
  const finish = (commit: boolean) => {
    if (done.current) return;
    done.current = true;
    commit ? onCommit(ref.current!.value) : onCancel();
  };
  return (
    <input
      ref={ref}
      className="rename-box"
      defaultValue={entry.name}
      spellCheck={false}
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onBlur={() => finish(true)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter") finish(true);
        if (e.key === "Escape") finish(false);
      }}
    />
  );
}

interface Box { x: number; y: number; w: number; h: number }

export function FileView(p: Props) {
  const [allWidths, setAllWidths] = useState<Record<string, number>>(() => Object.fromEntries(COLS.map((c) => [c.key, c.width])));
  const cols = COLS.filter((c) => (!c.searchOnly || p.searchRoot != null) && !(p.compact && c.key === "type")
    && (!c.extra || (!p.compact && (p.extraCols ?? []).includes(c.key as ExtraColumn))));
  const widths = cols.map((c) => allWidths[c.key]);
  /** The element that scrolls: the drag-select box is drawn inside it. */
  const scrollRef = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState<Box | null>(null);
  const live = useRef(p);
  live.current = p;

  const startResize = (i: number, e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const startX = e.clientX, start = widths[i], key = cols[i].key;
    const move = (ev: MouseEvent) =>
      setAllWidths((w) => ({ ...w, [key]: Math.max(60, start + ev.clientX - startX) }));
    const up = () => { window.removeEventListener("mousemove", move); window.removeEventListener("mouseup", up); };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
  };

  // ---------- drag to select ----------
  /** Press on empty space and drag: everything the blue box touches is selected. Cmd/Ctrl toggles, Shift adds. */
  const startMarquee = (e: React.MouseEvent) => {
    const el = scrollRef.current;
    if (!el || e.button !== 0) return;
    e.preventDefault();
    const toggle = e.metaKey || e.ctrlKey, add = e.shiftKey;
    const base = toggle || add ? new Set(live.current.selected) : new Set<string>();
    if (!toggle && !add) live.current.onBackgroundClick();
    const maxW = el.scrollWidth, maxH = el.scrollHeight;
    const toContent = (cx: number, cy: number) => {
      const r = el.getBoundingClientRect();
      return {
        x: Math.max(0, Math.min(maxW - 1, cx - r.left + el.scrollLeft)),
        y: Math.max(0, Math.min(maxH - 1, cy - r.top + el.scrollTop)),
      };
    };
    const start = toContent(e.clientX, e.clientY);
    let pointer = { x: e.clientX, y: e.clientY };
    let active = false;
    let lastKey = "";

    const update = () => {
      const cur = toContent(pointer.x, pointer.y);
      const b = { x: Math.min(start.x, cur.x), y: Math.min(start.y, cur.y), w: Math.abs(cur.x - start.x), h: Math.abs(cur.y - start.y) };
      if (!active && b.w < 5 && b.h < 5) return;
      active = true;
      setBox(b);
      const r = el.getBoundingClientRect();
      const next = new Set(base);
      el.querySelectorAll<HTMLElement>("[data-path]").forEach((it) => {
        const ir = it.getBoundingClientRect();
        const ix = ir.left - r.left + el.scrollLeft, iy = ir.top - r.top + el.scrollTop;
        if (ix < b.x + b.w && ix + ir.width > b.x && iy < b.y + b.h && iy + ir.height > b.y) {
          const path = it.dataset.path!;
          if (toggle && base.has(path)) next.delete(path); else next.add(path);
        }
      });
      const key = [...next].sort().join("\n");
      if (key !== lastKey) { lastKey = key; live.current.onMarqueeSelect(next); }
    };

    // Scroll when the pointer is held near or past the top / bottom (or left / right in List view).
    const timer = window.setInterval(() => {
      const r = el.getBoundingClientRect();
      const edge = 24;
      const dy = pointer.y < r.top + edge ? -Math.min(40, r.top + edge - pointer.y) : pointer.y > r.bottom - edge ? Math.min(40, pointer.y - (r.bottom - edge)) : 0;
      const dx = pointer.x < r.left + edge ? -Math.min(40, r.left + edge - pointer.x) : pointer.x > r.right - edge ? Math.min(40, pointer.x - (r.right - edge)) : 0;
      if (active && (dy || dx)) { el.scrollTop += dy; el.scrollLeft += dx; update(); }
    }, 30);
    const move = (ev: MouseEvent) => { pointer = { x: ev.clientX, y: ev.clientY }; update(); };
    const up = () => {
      window.clearInterval(timer);
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
      setBox(null);
    };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
  };

  // ---------- Cmd/Ctrl + wheel, or trackpad pinch: bigger / smaller icons ----------
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    let acc = 0;
    const onWheel = (ev: WheelEvent) => {
      if (!ev.ctrlKey && !ev.metaKey) return;
      ev.preventDefault();
      acc += ev.deltaY;
      if (Math.abs(acc) < 40) return;
      const i = VIEW_ORDER.indexOf(live.current.view);
      if (i < 0) { acc = 0; return; } // gallery and columns have no size steps
      const next = VIEW_ORDER[Math.max(0, Math.min(VIEW_ORDER.length - 1, i + (acc > 0 ? 1 : -1)))];
      acc = 0;
      if (next !== live.current.view) live.current.onView(next);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [p.view]);

  const grid = widths.map((w) => `${w}px`).join(" ") + " 1fr";

  /** One cell of a Details row. */
  const cell = (key: SortKey, e: Entry) => {
    const m = p.media?.[e.path];
    switch (key) {
      case "name": return <div key={key} className="cell name-cell"><FileIcon isDir={e.is_dir} ext={e.extension} size={18} path={e.path} />{name(e)}{!(p.extraCols ?? []).includes("tags") && <TagDots e={e} />}</div>;
      case "folder": return <div key={key} className="cell muted" title={e.path}>{relativeFolder(e.path, p.searchRoot ?? "")}</div>;
      case "modified": return <div key={key} className="cell muted">{dateTime(e.modified)}</div>;
      case "created": return <div key={key} className="cell muted">{dateTime(e.created)}</div>;
      case "type": return <div key={key} className="cell muted">{typeLabel(e.is_dir, e.extension)}</div>;
      case "size": return <div key={key} className="cell muted right">{e.is_dir ? (p.dirSizes?.has(e.path) ? sizeHuman(p.dirSizes.get(e.path)!) : "") : sizeKB(e.size)}</div>;
      case "tags": return <div key={key} className="cell muted tags-cell"><TagDots e={e} />{e.tags?.length ? <span>{e.tags.map((t) => t.name).join(", ")}</span> : null}</div>;
      case "dimensions": return <div key={key} className="cell muted">{m?.width && m?.height ? `${m.width} × ${m.height}` : ""}</div>;
      case "duration": return <div key={key} className="cell muted right">{m?.duration ? clock(m.duration) : ""}</div>;
      default: return null;
    }
  };

  // In icon views tag dots sit inline before the name (like Finder), so the name keeps both lines.
  const name = (e: Entry, tagsInline = false) =>
    p.renaming === e.path
      ? <RenameBox entry={e} onCommit={(n) => p.onRenameCommit(e, n)} onCancel={p.onRenameCancel} />
      : <span className="name-text">{tagsInline && <TagDots e={e} />}{hl(e.name)}</span>;
  const hl = (n: string) => !p.highlight?.length ? n
    : highlightParts(n, p.highlight).map(([t, m], k) => m ? <mark key={k} className="hit">{t}</mark> : <span key={k}>{t}</span>);
  /** Group headers between runs of items (Group by), or just the items. */
  const grouped = (render: (e: Entry, i: number) => React.ReactNode, headerClass: string) => !p.groups?.length
    ? p.entries.map(render)
    : p.groups.map((g) => [
        <div key={"g:" + g.key} className={"group-head " + headerClass + (g.collapsed ? " collapsed" : "")}
          onMouseDown={(ev) => ev.stopPropagation()} onClick={() => p.onToggleGroup?.(g.key)}>
          <ChevronDown12Regular className="group-chev" /><span>{g.label}</span><small>{g.count}</small><i />
        </div>,
        ...p.entries.slice(g.start, g.start + g.len).map((e, j) => render(e, g.start + j)),
      ]);

  const itemClass = (e: Entry) =>
    (p.selected.has(e.path) ? " selected" : "") + (p.cutPaths.has(e.path) || e.hidden ? " dim" : "");

  const dropAttr = (e: Entry) => (e.is_dir && e.extension !== "app" ? { "data-drop": e.path } : {});
  const item = (e: Entry, i: number) => ({
    "data-path": e.path,
    ...dropAttr(e),
    onMouseDown: (ev: React.MouseEvent) => p.onItemMouseDown(ev, i),
    onDoubleClick: () => p.onOpen(e),
    onContextMenu: (ev: React.MouseEvent) => p.onContextMenu(ev, e),
  });
  // Search results come from many folders, so empty space there isn't a place to drop (like Windows).
  const bgDrop = p.searchRoot == null ? { "data-drop": p.currentPath } : {};
  const background = {
    ...bgDrop,
    onMouseDown: (e: React.MouseEvent) => { if (e.target === e.currentTarget && e.button === 0) startMarquee(e); },
    onContextMenu: (e: React.MouseEvent) => { if (e.target === e.currentTarget) p.onContextMenu(e, null); },
  };
  const marquee = box && <div className="marquee" style={{ left: box.x, top: box.y, width: box.w, height: box.h }} />;
  const empty = p.entries.length === 0 && <div className="empty">{p.emptyText}</div>;

  if (p.view === "columns") {
    const one = p.selected.size === 1 ? p.entries.find((e) => p.selected.has(e.path)) : undefined;
    const go = p.onGo ?? (() => {});
    return (
      <ColumnsShell stamp={p.currentPath + "|" + (one?.path ?? "")}>
        {columnTrail(p.currentPath, p.home ?? "").map(([dir, next]) => (
          <TrailColumn key={dir} dir={dir} next={next} showHidden={!!p.showHidden} onGo={go} />
        ))}
        <div ref={scrollRef} className="file-area mcol current" {...background}>
          {p.entries.map((e, i) => (
            <div key={e.path} {...item(e, i)} className={"mrow" + itemClass(e)} title={e.name}>
              <FileIcon isDir={e.is_dir} ext={e.extension} size={16} path={e.path} />
              <span className="mname">{name(e)}</span>
              {e.is_dir && e.extension !== "app" && <ChevronRight12Regular className="mchev" />}
            </div>
          ))}
          {empty}
          {marquee}
        </div>
        {one && <PeekColumn key={one.path} entry={one} showHidden={!!p.showHidden} onGo={go} />}
      </ColumnsShell>
    );
  }

  if (p.view === "gallery") {
    return (
      <div ref={scrollRef} className="file-area tiles-view view-gallery" {...background}>
        {grouped((e, i) => (
          <div key={e.path} {...item(e, i)} className={"photo" + itemClass(e)} title={e.name}>
            <Thumb entry={e} size={220} iconSize={72} />
            <span className="photo-name">{e.name}</span>
          </div>
        ), "tiles")}
        {empty}
        {marquee}
      </div>
    );
  }

  if (p.view !== "details") {
    const big = p.view === "xl" || p.view === "large" || p.view === "medium" ? TILE[p.view] : null;
    return (
      <div ref={scrollRef} className={`file-area tiles-view view-${p.view}`} {...background}>
        {grouped((e, i) => (
          <div key={e.path} {...item(e, i)} className={(big ? "tile" : "line") + itemClass(e)} title={p.snippets?.[e.path] ? `${e.name}\n${p.snippets[e.path]}` : e.name}>
            {big ? <Thumb entry={e} size={big.box} iconSize={big.icon} /> : <FileIcon isDir={e.is_dir} ext={e.extension} size={16} path={e.path} />}
            {big ? name(e, true) : name(e)}
            {!big && <TagDots e={e} />}
          </div>
        ), "tiles")}
        {empty}
        {marquee}
      </div>
    );
  }

  return (
    <div className="file-area details-view" {...bgDrop} onContextMenu={background.onContextMenu}>
      <div className="details-header" style={{ gridTemplateColumns: grid }}>
        {cols.map((c, i) => (
          <div key={c.key} className={"col-head" + (c.align === "right" ? " right" : "")} onClick={() => p.onSort(c.key)}>
            {p.sortKey === c.key && (
              <span className="sort-arrow">{p.sortAsc ? <ChevronUp12Regular /> : <ChevronDown12Regular />}</span>
            )}
            <span>{c.label}</span>
            <span className="col-resize" onMouseDown={(e) => startResize(i, e)} onClick={(e) => e.stopPropagation()} />
          </div>
        ))}
        <div />
      </div>
      <div ref={scrollRef} className="details-body" {...background}>
        {grouped((e, i) => (
          <div key={e.path} {...item(e, i)} className={"row" + itemClass(e) + (p.snippets?.[e.path] ? " with-snippet" : "")} style={{ gridTemplateColumns: grid }}>
            {cols.map((c) => cell(c.key, e))}
            {/* The empty space right of the columns starts a drag-select, like Windows. */}
            <div className="row-rest" onMouseDown={(ev) => { ev.stopPropagation(); if (ev.button === 0) startMarquee(ev); }} />
            {p.snippets?.[e.path] && <div className="snippet" title={p.snippets[e.path]}>{hl(p.snippets[e.path])}</div>}
          </div>
        ), "rows")}
        {empty}
        {marquee}
      </div>
    </div>
  );
}
