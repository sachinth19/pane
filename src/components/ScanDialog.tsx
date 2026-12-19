import { useEffect, useRef, useState } from "react";
import {
  Dialog, DialogSurface, DialogBody, DialogTitle, DialogContent, DialogActions, Button, Checkbox, Spinner, TabList, Tab,
} from "@fluentui/react-components";
import { api } from "../api";
import type { FileInfo } from "../api";
import { baseName, dateTime, sizeHuman } from "../format";
import { DiskMap } from "./DiskMap";

export type ScanMode = "duplicates" | "biggest";

interface Props {
  scan: { mode: ScanMode; root: string } | null;
  onClose: () => void;
  /** Go to the item in its folder. */
  onShow: (path: string) => void;
  /** Move to the Trash (recoverable). */
  onTrash: (paths: string[]) => Promise<void>;
}

let scanSeq = 1;

/** "Find duplicates" and "What's taking up space" for the current folder and its subfolders. */
export function ScanDialog({ scan, onClose, onShow, onTrash }: Props) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [groups, setGroups] = useState<FileInfo[][]>([]);
  const [big, setBig] = useState<{ files: FileInfo[]; children: FileInfo[] } | null>(null);
  const [tab, setTab] = useState<"files" | "children" | "map">("files");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [nonce, setNonce] = useState(0);
  const id = useRef(0);

  useEffect(() => {
    if (!scan) return;
    const my = (id.current = ++scanSeq);
    setBusy(true); setError(null); setGroups([]); setBig(null); setPicked(new Set());
    const run = scan.mode === "duplicates"
      ? api.findDuplicates(scan.root, my).then((g) => { if (id.current === my) setGroups(g); })
      : api.biggestFiles(scan.root, my).then((b) => { if (id.current === my) setBig(b); });
    run.catch((e) => { if (id.current === my && String(e) !== "__cancelled__") setError(String(e)); })
      .finally(() => { if (id.current === my) setBusy(false); });
    return () => { id.current = 0; api.cancelScan().catch(() => {}); };
  }, [scan, nonce]);

  if (!scan) return null;
  const rel = (p: string) => (p.startsWith(scan.root) ? p.slice(scan.root.length).replace(/^\//, "") : p);
  const toggle = (p: string) => setPicked((s) => { const n = new Set(s); n.has(p) ? n.delete(p) : n.add(p); return n; });
  const trashPicked = async () => { await onTrash([...picked]); setNonce((n) => n + 1); };
  const wasted = groups.reduce((s, g) => s + g[0].size * (g.length - 1), 0);
  const maxChild = big?.children[0]?.size || 1;

  const fileRow = (f: FileInfo, checkable = true) => (
    <div className="scan-row" key={f.path}>
      {checkable && <Checkbox checked={picked.has(f.path)} onChange={() => toggle(f.path)} />}
      <span className="scan-name" title={f.path}>{rel(f.path)}</span>
      <span className="muted">{dateTime(f.modified)}</span>
      <span className="scan-size">{sizeHuman(f.size)}</span>
      <Button size="small" appearance="subtle" onClick={() => onShow(f.path)}>Show</Button>
    </div>
  );

  return (
    <Dialog open onOpenChange={(_, d) => { if (!d.open) onClose(); }}>
      <DialogSurface style={{ maxWidth: 820, width: "90vw" }}>
        <DialogBody>
          <DialogTitle>
            {scan.mode === "duplicates" ? "Duplicate files" : "What's taking up space"} in {baseName(scan.root)}
          </DialogTitle>
          <DialogContent>
            {busy && <div className="scan-busy"><Spinner size="tiny" /> Looking through {baseName(scan.root)} and its subfolders…</div>}
            {error && <div className="scan-busy">{error}</div>}
            {!busy && !error && scan.mode === "duplicates" && (
              groups.length === 0 ? <div className="scan-busy">No duplicate files found.</div> : (
                <>
                  <div className="scan-summary">
                    {groups.length.toLocaleString()} sets of identical files · {sizeHuman(wasted)} could be freed
                    <Button size="small" onClick={() => setPicked(new Set(groups.flatMap((g) => g.slice(1).map((f) => f.path))))}>
                      Select all but one in each set
                    </Button>
                  </div>
                  <div className="scan-list">
                    {groups.map((g) => (
                      <div className="scan-group" key={g[0].path}>
                        <div className="scan-group-head">{g.length} copies · {sizeHuman(g[0].size)} each · {baseName(g[0].path)}</div>
                        {g.map((f) => fileRow(f))}
                      </div>
                    ))}
                  </div>
                </>
              )
            )}
            {!busy && !error && scan.mode === "biggest" && big && (
              <>
                <TabList selectedValue={tab} onTabSelect={(_, d) => setTab(d.value as "files" | "children" | "map")} size="small">
                  <Tab value="files">Biggest files</Tab>
                  <Tab value="children">Items in {baseName(scan.root)}</Tab>
                  <Tab value="map">Map</Tab>
                </TabList>
                {tab === "map" && <DiskMap root={scan.root} onShow={onShow} />}
                {tab !== "map" && <div className="scan-list">
                  {tab === "files" && (big.files.length ? big.files.map((f) => fileRow(f)) : <div className="scan-busy">No files.</div>)}
                  {tab === "children" && big.children.map((c) => (
                    <div className="scan-row" key={c.path}>
                      <span className="scan-name" title={c.path}>{baseName(c.path)}</span>
                      <span className="scan-bar"><span style={{ width: `${Math.max(1, (c.size / maxChild) * 100)}%` }} /></span>
                      <span className="scan-size">{sizeHuman(c.size)}</span>
                      <Button size="small" appearance="subtle" onClick={() => onShow(c.path)}>Show</Button>
                    </div>
                  ))}
                </div>}
              </>
            )}
          </DialogContent>
          <DialogActions>
            {picked.size > 0 && <Button appearance="primary" onClick={trashPicked}>Move {picked.size} to Trash</Button>}
            {!busy && <Button onClick={() => setNonce((n) => n + 1)}>Scan again</Button>}
            <Button onClick={onClose}>Close</Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}
