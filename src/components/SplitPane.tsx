import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowUp20Regular, Dismiss20Regular, ArrowClockwise20Regular, BranchCompare20Regular } from "@fluentui/react-icons";
import { api } from "../api";
import type { Entry } from "../api";
import { FileView } from "./FileView";
import { baseName, parentOf } from "../format";

interface Props {
  path: string;
  showHidden: boolean;
  /** Bumped after copies and moves so this side shows the changes too. */
  refreshTick: number;
  /** Bumped when the folder changed on disk: reload, keeping the selection. */
  liveTick?: number;
  onPath: (path: string) => void;
  onClose: () => void;
  /** Starts a drag of these items, handled by the main window like any other drag. */
  onStartDrag: (e: React.MouseEvent, paths: string[], entries: Entry[]) => void;
  /** Open the item's folder in the main (left) side. */
  onOpenInMain: (path: string) => void;
  /** Compare this folder with the one on the left. */
  onCompare: () => void;
}

/** The right-hand side of split view: a second folder, to drag and copy between the two. */
export function SplitPane(p: Props) {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [anchor, setAnchor] = useState<number | null>(null);

  const load = useCallback(async () => {
    try { setEntries(await api.listDir(p.path)); setError(null); }
    catch (e) { setEntries([]); setError(String(e)); }
  }, [p.path]);
  useEffect(() => { setSelected(new Set()); setAnchor(null); load(); }, [p.path, p.refreshTick, load]);
  useEffect(() => { if (p.liveTick) load(); }, [p.liveTick]);
  useEffect(() => {
    window.addEventListener("focus", load);
    return () => window.removeEventListener("focus", load);
  }, [load]);

  const visible = useMemo(() => entries
    .filter((e) => p.showHidden || !e.hidden)
    .sort((a, b) => (a.is_dir !== b.is_dir ? (a.is_dir ? -1 : 1) : a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" }))),
  [entries, p.showHidden]);

  const onItemMouseDown = (e: React.MouseEvent, i: number) => {
    const path = visible[i].path;
    if (e.button !== 0) { if (!selected.has(path)) setSelected(new Set([path])); return; }
    if (e.shiftKey && anchor != null) {
      const [a, b] = [Math.min(anchor, i), Math.max(anchor, i)];
      setSelected(new Set(visible.slice(a, b + 1).map((x) => x.path)));
      return;
    }
    if (e.metaKey || e.ctrlKey) {
      const s = new Set(selected);
      s.has(path) ? s.delete(path) : s.add(path);
      setSelected(s);
      setAnchor(i);
      return;
    }
    const keep = selected.has(path) && selected.size > 1;
    const paths = keep ? visible.filter((x) => selected.has(x.path)).map((x) => x.path) : [path];
    if (!keep) setSelected(new Set([path]));
    setAnchor(i);
    p.onStartDrag(e, paths, visible);
  };

  const open = (e: Entry) => {
    if (e.is_dir && e.extension !== "app") p.onPath(e.path);
    else api.open(e.path).catch(() => {});
  };
  const up = parentOf(p.path);

  return (
    <section className="split-pane">
      <div className="split-head">
        <button className="icon-btn" title="Up" disabled={!up} onClick={() => up && p.onPath(up)}><ArrowUp20Regular /></button>
        <button className="icon-btn" title="Refresh" onClick={load}><ArrowClockwise20Regular /></button>
        <button className="split-path" title={`${p.path}\nClick to open this folder on the left`} onClick={() => p.onOpenInMain(p.path)}>
          {baseName(p.path)}
        </button>
        <button className="split-compare" title="Compare with the folder on the left" onClick={p.onCompare}><BranchCompare20Regular /><span>Compare</span></button>
        <button className="icon-btn" title="Close split view" onClick={p.onClose}><Dismiss20Regular /></button>
      </div>
      <FileView
        entries={visible}
        currentPath={p.path}
        searchRoot={null}
        view="details"
        selected={selected}
        cutPaths={new Set()}
        renaming={null}
        sortKey="name"
        sortAsc
        emptyText={error ? `Can't open this folder. ${error}` : "This folder is empty."}
        onSort={() => {}}
        onItemMouseDown={onItemMouseDown}
        onOpen={open}
        onBackgroundClick={() => setSelected(new Set())}
        onMarqueeSelect={setSelected}
        onView={() => {}}
        onContextMenu={(e) => e.preventDefault()}
        onRenameCommit={() => {}}
        onRenameCancel={() => {}}
        compact
      />
    </section>
  );
}
