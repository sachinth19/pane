import { useEffect, useRef, useState } from "react";
import { ChevronUp12Regular, ChevronDown12Regular } from "@fluentui/react-icons";
import type { Entry } from "../api";
import type { SortKey, ViewMode } from "../types";
import { FileIcon } from "../fileIcons";
import { Thumb } from "./Thumb";
import { dateTime, sizeKB, typeLabel } from "../format";

interface Props {
  entries: Entry[];
  currentPath: string;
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
  onContextMenu: (e: React.MouseEvent, entry: Entry | null) => void;
  onRenameCommit: (entry: Entry, newName: string) => void;
  onRenameCancel: () => void;
}

const COLS: { key: SortKey; label: string; width: number; align?: "right" }[] = [
  { key: "name", label: "Name", width: 320 },
  { key: "modified", label: "Date modified", width: 170 },
  { key: "type", label: "Type", width: 170 },
  { key: "size", label: "Size", width: 100, align: "right" },
];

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

export function FileView(p: Props) {
  const [widths, setWidths] = useState(COLS.map((c) => c.width));

  const startResize = (i: number, e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const startX = e.clientX, start = widths[i];
    const move = (ev: MouseEvent) =>
      setWidths((w) => w.map((v, j) => (j === i ? Math.max(60, start + ev.clientX - startX) : v)));
    const up = () => { window.removeEventListener("mousemove", move); window.removeEventListener("mouseup", up); };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
  };

  const grid = widths.map((w) => `${w}px`).join(" ") + " 1fr";

  const name = (e: Entry) =>
    p.renaming === e.path
      ? <RenameBox entry={e} onCommit={(n) => p.onRenameCommit(e, n)} onCancel={p.onRenameCancel} />
      : <span className="name-text">{e.name}</span>;

  const itemClass = (e: Entry) =>
    (p.selected.has(e.path) ? " selected" : "") + (p.cutPaths.has(e.path) || e.hidden ? " dim" : "");

  const dropAttr = (e: Entry) => (e.is_dir && e.extension !== "app" ? { "data-drop": e.path } : {});
  const background = {
    "data-drop": p.currentPath,
    onMouseDown: (e: React.MouseEvent) => { if (e.target === e.currentTarget && e.button === 0) p.onBackgroundClick(); },
    onContextMenu: (e: React.MouseEvent) => { if (e.target === e.currentTarget) p.onContextMenu(e, null); },
  };

  const empty = p.entries.length === 0 && <div className="empty">{p.emptyText}</div>;

  if (p.view === "icons") {
    return (
      <div className="file-area icons-view" {...background}>
        {p.entries.map((e, i) => (
          <div
            key={e.path}
            {...dropAttr(e)}
            className={"tile" + itemClass(e)}
            onMouseDown={(ev) => p.onItemMouseDown(ev, i)}
            onDoubleClick={() => p.onOpen(e)}
            onContextMenu={(ev) => p.onContextMenu(ev, e)}
            title={e.name}
          >
            <Thumb entry={e} size={72} iconSize={56} />
            {name(e)}
          </div>
        ))}
        {empty}
      </div>
    );
  }

  return (
    <div className="file-area details-view" {...background}>
      <div className="details-header" style={{ gridTemplateColumns: grid }}>
        {COLS.map((c, i) => (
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
      <div className="details-body" {...background}>
        {p.entries.map((e, i) => (
          <div
            key={e.path}
            {...dropAttr(e)}
            className={"row" + itemClass(e)}
            style={{ gridTemplateColumns: grid }}
            onMouseDown={(ev) => p.onItemMouseDown(ev, i)}
            onDoubleClick={() => p.onOpen(e)}
            onContextMenu={(ev) => p.onContextMenu(ev, e)}
          >
            <div className="cell name-cell"><FileIcon isDir={e.is_dir} ext={e.extension} size={18} />{name(e)}</div>
            <div className="cell muted">{dateTime(e.modified)}</div>
            <div className="cell muted">{typeLabel(e.is_dir, e.extension)}</div>
            <div className="cell muted right">{e.is_dir ? "" : sizeKB(e.size)}</div>
            <div />
          </div>
        ))}
        {empty}
      </div>
    </div>
  );
}
