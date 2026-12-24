import { useEffect, useMemo, useState } from "react";
import {
  Dialog, DialogSurface, DialogBody, DialogTitle, DialogContent, DialogActions, Button, Checkbox, Spinner, Tab, TabList, Select,
} from "@fluentui/react-components";
import { api } from "../api";
import type { Diff } from "../api";
import { baseName, dateTime, sizeHuman } from "../format";

interface Props {
  pair: { left: string; right: string } | null;
  onClose: () => void;
  /** Copy items across: each source file and the folder it goes into. */
  onCopy: (items: { src: string; destDir: string }[]) => void;
  /** Move items to the Trash (Sync: mirror removes extras). */
  onTrash: (paths: string[]) => void;
}

type SyncMode = "both" | "toRight" | "toLeft";
type Act = "copy-right" | "copy-left" | "delete-right" | "delete-left" | "skip";
const ACT_LABEL: Record<Act, string> = {
  "copy-right": "Copy →", "copy-left": "← Copy", "delete-right": "Remove on right", "delete-left": "Remove on left", skip: "Leave",
};

/** What Sync does with one difference. */
function plan(d: Diff, mode: SyncMode, removeExtras: boolean): { act: Act; why: string } {
  const s = d.status;
  if (mode === "both") {
    if (s === "left" || s === "newer-left") return { act: "copy-right", why: s === "left" ? "Only on the left" : "Newer on the left" };
    if (s === "right" || s === "newer-right") return { act: "copy-left", why: s === "right" ? "Only on the right" : "Newer on the right" };
    return { act: "skip", why: "Different, can't tell which is newer: pick a side" };
  }
  const toRight = mode === "toRight";
  const onlyOther = toRight ? s === "right" : s === "left";
  if (onlyOther) return removeExtras ? { act: toRight ? "delete-right" : "delete-left", why: "Not on the " + (toRight ? "left" : "right") } : { act: "skip", why: "Extra, kept" };
  const olderWins = toRight ? s === "newer-right" : s === "newer-left";
  return { act: toRight ? "copy-right" : "copy-left", why: olderWins ? "The other side is newer, but this side wins in a mirror" : LABEL[s] };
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
export function CompareDialog({ pair, onClose, onCopy, onTrash }: Props) {
  const [diffs, setDiffs] = useState<Diff[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [deep, setDeep] = useState(true);
  const [showSame, setShowSame] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [tab, setTab] = useState<"compare" | "sync">("compare");
  const [content, setContent] = useState(false);
  const [mode, setMode] = useState<SyncMode>("both");
  const [removeExtras, setRemoveExtras] = useState(true);
  const [syncOff, setSyncOff] = useState<Set<string>>(new Set());
  // For conflicts in "both ways": which side the person picked.
  const [choice, setChoice] = useState<Record<string, Act>>({});

  useEffect(() => {
    if (!pair) return;
    let alive = true;
    setDiffs(null); setError(null);
    api.compareFolders(pair.left, pair.right, deep, content)
      .then((d) => {
        if (!alive) return;
        setDiffs(d);
        // Ticked to start with: whatever is missing or older on one side.
        setPicked(new Set(d.filter((x) => x.status !== "same" && x.status !== "differs").map((x) => x.rel)));
      })
      .catch((e) => { if (alive) setError(String(e)); });
    return () => { alive = false; };
  }, [pair, deep, content]);
  useEffect(() => { setSyncOff(new Set()); setChoice({}); }, [mode, removeExtras, diffs]);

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

  // ---- Sync: the plan, row by row ----
  const steps = (diffs ?? []).filter((d) => d.status !== "same").map((d) => {
    const p = plan(d, mode, removeExtras);
    const act = choice[d.rel] ?? p.act;
    return { d, act, why: choice[d.rel] ? "Your choice" : p.why, on: act !== "skip" && !syncOff.has(d.rel) };
  });
  const runSync = () => {
    const doing = steps.filter((x) => x.on);
    const copies = doing.filter((x) => x.act === "copy-right" || x.act === "copy-left").map((x) => {
      const toRight = x.act === "copy-right";
      const [from, to] = toRight ? [pair.left, pair.right] : [pair.right, pair.left];
      return { src: join(from, x.d.rel), destDir: join(to, dirOf(x.d.rel)) };
    });
    const removes = doing.filter((x) => x.act === "delete-right" || x.act === "delete-left")
      .map((x) => join(x.act === "delete-right" ? pair.right : pair.left, x.d.rel));
    if (removes.length) onTrash(removes);
    if (copies.length) onCopy(copies);
    onClose();
  };
  const count = (a: Act[]) => steps.filter((x) => x.on && a.includes(x.act)).length;

  return (
    <Dialog open onOpenChange={(_, d) => { if (!d.open) onClose(); }}>
      <DialogSurface style={{ maxWidth: 1040, width: "94vw" }}>
        <DialogBody>
          <DialogTitle>Compare {baseName(pair.left)} and {baseName(pair.right)}</DialogTitle>
          <DialogContent>
            <TabList selectedValue={tab} onTabSelect={(_, d) => setTab(d.value as "compare" | "sync")} size="small" style={{ marginBottom: 8 }}>
              <Tab value="compare">Compare</Tab>
              <Tab value="sync">Sync</Tab>
            </TabList>
            <div className="compare-tools">
              <Checkbox checked={deep} onChange={(_, d) => setDeep(!!d.checked)} label="Include subfolders" />
              <Checkbox checked={content} onChange={(_, d) => setContent(!!d.checked)} label="Compare contents (slower, exact)" />
              <Checkbox checked={showSame} onChange={(_, d) => setShowSame(!!d.checked)} label="Show items that are the same" />
              {tab === "compare" && <span className="compare-pick">
                Select:
                <Button size="small" appearance="subtle" onClick={() => select((d) => d.status === "left" || d.status === "newer-left")}>Newer or only on left</Button>
                <Button size="small" appearance="subtle" onClick={() => select((d) => d.status === "right" || d.status === "newer-right")}>Newer or only on right</Button>
                <Button size="small" appearance="subtle" onClick={() => setPicked(new Set())}>None</Button>
              </span>}
              {tab === "sync" && (
                <span className="compare-pick">
                  <Select size="small" value={mode} onChange={(_, d) => setMode(d.value as SyncMode)}>
                    <option value="both">Both ways: the newer version wins</option>
                    <option value="toRight">Mirror left → right: make the right a copy of the left</option>
                    <option value="toLeft">Mirror right → left: make the left a copy of the right</option>
                  </Select>
                  {mode !== "both" && <Checkbox checked={removeExtras} onChange={(_, d) => setRemoveExtras(!!d.checked)} label={`Remove extras on the ${mode === "toRight" ? "right" : "left"} (to the Trash)`} />}
                </span>
              )}
            </div>
            {!diffs && !error && <div className="scan-busy"><Spinner size="tiny" /> Comparing…</div>}
            {error && <div className="scan-busy">{error}</div>}
            {diffs && tab === "sync" && (steps.length === 0 ? <div className="scan-busy">Already in sync: nothing to do.</div> : (
              <div className="compare-table">
                <div className="compare-row head sync"><span /><span>Name</span><span>Action</span><span>Why</span></div>
                {steps.map((x) => (
                  <label key={x.d.rel} className={"compare-row sync a-" + x.act}>
                    <Checkbox checked={x.on} disabled={x.act === "skip"}
                      onChange={() => setSyncOff((s) => { const n = new Set(s); n.has(x.d.rel) ? n.delete(x.d.rel) : n.add(x.d.rel); return n; })} />
                    <span className="compare-name" title={x.d.rel}>{x.d.rel}{x.d.is_dir ? "/" : ""}</span>
                    {mode === "both" && x.d.status === "differs" ? (
                      <Select size="small" value={x.act} onChange={(_, v) => setChoice((c) => ({ ...c, [x.d.rel]: v.value as Act }))}>
                        <option value="skip">Leave</option>
                        <option value="copy-right">Left wins: copy →</option>
                        <option value="copy-left">Right wins: ← copy</option>
                      </Select>
                    ) : <span className="sync-act">{ACT_LABEL[x.act]}</span>}
                    <span className="muted compare-why">{x.why}</span>
                  </label>
                ))}
              </div>
            ))}
            {diffs && tab === "compare" && (rows.length === 0 ? <div className="scan-busy">The two folders have the same contents.</div> : (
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
            {tab === "compare" ? (
              <>
                <Button appearance="primary" disabled={!countFor(true)} onClick={() => copy(true)}>Copy {countFor(true) || ""} to the right →</Button>
                <Button appearance="primary" disabled={!countFor(false)} onClick={() => copy(false)}>← Copy {countFor(false) || ""} to the left</Button>
              </>
            ) : (
              <>
                <span className="muted sync-summary">
                  {count(["copy-right"])} → · {count(["copy-left"])} ← · {count(["delete-right", "delete-left"])} to the Trash
                </span>
                <Button appearance="primary" disabled={!count(["copy-right", "copy-left", "delete-right", "delete-left"])} onClick={runSync}>Sync</Button>
              </>
            )}
            <Button onClick={onClose}>Close</Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}
