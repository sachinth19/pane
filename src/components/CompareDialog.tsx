import { useEffect, useMemo, useState } from "react";
import {
  Dialog, DialogSurface, DialogBody, DialogTitle, DialogContent, DialogActions, Button, Checkbox, Spinner,
} from "@fluentui/react-components";
import { api } from "../api";
import type { Diff } from "../api";
import { baseName, dateTime, sizeHuman } from "../format";

interface Props {
  pair: { left: string; right: string } | null;
  onClose: () => void;
  /** Copy items across: each source file and the folder it goes into. */
  onCopy: (items: { src: string; destDir: string }[]) => void;
}

const LABEL: Record<Diff["status"], string> = {
  left: "Only on the left",
  right: "Only on the right",
  "newer-left": "Newer on the left",
  "newer-right": "Newer on the right",
  differs: "Different, same date",
  same: "Same",
};

/** Compares the two folders of split view and copies what's missing or newer across. */
export function CompareDialog({ pair, onClose, onCopy }: Props) {
  const [diffs, setDiffs] = useState<Diff[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [deep, setDeep] = useState(true);
  const [showSame, setShowSame] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());

  useEffect(() => {
    if (!pair) return;
    let alive = true;
    setDiffs(null); setError(null);
    api.compareFolders(pair.left, pair.right, deep)
      .then((d) => {
        if (!alive) return;
        setDiffs(d);
        // Ticked to start with: whatever is missing or older on one side.
        setPicked(new Set(d.filter((x) => x.status !== "same" && x.status !== "differs").map((x) => x.rel)));
      })
      .catch((e) => { if (alive) setError(String(e)); });
    return () => { alive = false; };
  }, [pair, deep]);

  const rows = useMemo(() => (diffs ?? []).filter((d) => showSame || d.status !== "same"), [diffs, showSame]);
  if (!pair) return null;
  const toggle = (rel: string) => setPicked((s) => { const n = new Set(s); n.has(rel) ? n.delete(rel) : n.add(rel); return n; });
  const dirOf = (rel: string) => (rel.includes("/") ? rel.slice(0, rel.lastIndexOf("/")) : "");
  const join = (root: string, rel: string) => (rel ? `${root}/${rel}` : root);

  /** Copies the ticked items that exist on `from` over to the other side. */
  const copy = (toRight: boolean) => {
    const [from, to] = toRight ? [pair.left, pair.right] : [pair.right, pair.left];
    const items = rows
      .filter((d) => picked.has(d.rel) && (toRight ? d.left_size !== null : d.right_size !== null))
      .map((d) => ({ src: join(from, d.rel), destDir: join(to, dirOf(d.rel)) }));
    if (items.length) { onCopy(items); onClose(); }
  };
  const countFor = (toRight: boolean) => rows.filter((d) => picked.has(d.rel) && (toRight ? d.left_size !== null : d.right_size !== null)).length;
  const select = (fn: (d: Diff) => boolean) => setPicked(new Set(rows.filter(fn).map((d) => d.rel)));
  const changes = (diffs ?? []).filter((d) => d.status !== "same").length;

  return (
    <Dialog open onOpenChange={(_, d) => { if (!d.open) onClose(); }}>
      <DialogSurface style={{ maxWidth: 1040, width: "94vw" }}>
        <DialogBody>
          <DialogTitle>Compare {baseName(pair.left)} and {baseName(pair.right)}</DialogTitle>
          <DialogContent>
            <div className="compare-tools">
              <Checkbox checked={deep} onChange={(_, d) => setDeep(!!d.checked)} label="Include subfolders" />
              <Checkbox checked={showSame} onChange={(_, d) => setShowSame(!!d.checked)} label="Show items that are the same" />
              <span className="compare-pick">
                Select:
                <Button size="small" appearance="subtle" onClick={() => select((d) => d.status === "left" || d.status === "newer-left")}>Newer or only on left</Button>
                <Button size="small" appearance="subtle" onClick={() => select((d) => d.status === "right" || d.status === "newer-right")}>Newer or only on right</Button>
                <Button size="small" appearance="subtle" onClick={() => setPicked(new Set())}>None</Button>
              </span>
            </div>
            {!diffs && !error && <div className="scan-busy"><Spinner size="tiny" /> Comparing…</div>}
            {error && <div className="scan-busy">{error}</div>}
            {diffs && (rows.length === 0 ? <div className="scan-busy">The two folders have the same contents.</div> : (
              <div className="compare-table">
                <div className="compare-row head"><span /><span>Name</span><span>Left: {baseName(pair.left)}</span><span>Right: {baseName(pair.right)}</span><span>Status</span></div>
                {rows.map((d) => (
                  <label key={d.rel} className={"compare-row s-" + d.status}>
                    <Checkbox checked={picked.has(d.rel)} onChange={() => toggle(d.rel)} disabled={d.status === "same"} />
                    <span className="compare-name" title={d.rel}>{d.rel}{d.is_dir ? "/" : ""}</span>
                    <span className="muted">{d.left_size !== null ? `${d.is_dir ? "Folder" : sizeHuman(d.left_size)} · ${dateTime(d.left_modified)}` : "—"}</span>
                    <span className="muted">{d.right_size !== null ? `${d.is_dir ? "Folder" : sizeHuman(d.right_size)} · ${dateTime(d.right_modified)}` : "—"}</span>
                    <span className="compare-status">{LABEL[d.status]}</span>
                  </label>
                ))}
              </div>
            ))}
            {diffs && <div className="muted uninstall-total">{changes} {changes === 1 ? "difference" : "differences"}. Copying replaces the older version; it goes to the Trash.</div>}
          </DialogContent>
          <DialogActions>
            <Button appearance="primary" disabled={!countFor(true)} onClick={() => copy(true)}>Copy {countFor(true) || ""} to the right →</Button>
            <Button appearance="primary" disabled={!countFor(false)} onClick={() => copy(false)}>← Copy {countFor(false) || ""} to the left</Button>
            <Button onClick={onClose}>Close</Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}
