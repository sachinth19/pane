import { useEffect, useMemo, useRef, useState } from "react";
import {
  Dialog, DialogSurface, DialogBody, DialogTitle, DialogContent, DialogActions, Button, Checkbox, Spinner,
} from "@fluentui/react-components";
import { ArrowUp16Regular, ArrowDown16Regular } from "@fluentui/react-icons";
import { diffLines } from "diff";
import { api } from "../api";
import { baseName } from "../format";

interface Props {
  pair: [string, string] | null;
  onClose: () => void;
}

type Row = { kind: "same" | "changed" | "left" | "right"; l?: string; r?: string; ln?: number; rn?: number };

/** Lines side by side; changed blocks line up, removed and added lines are coloured. */
function align(a: string, b: string, ignoreWs: boolean): Row[] {
  const parts = diffLines(a, b, { ignoreWhitespace: ignoreWs });
  const rows: Row[] = [];
  let ln = 1, rn = 1;
  const lines = (s: string) => { const x = s.split("\n"); if (x[x.length - 1] === "") x.pop(); return x; };
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    if (!p.added && !p.removed) {
      for (const t of lines(p.value)) rows.push({ kind: "same", l: t, r: t, ln: ln++, rn: rn++ });
    } else if (p.removed && parts[i + 1]?.added) {
      // a change: pair the removed and added lines side by side
      const L = lines(p.value), R = lines(parts[i + 1].value);
      for (let k = 0; k < Math.max(L.length, R.length); k++) {
        rows.push({ kind: "changed", l: L[k], r: R[k], ln: L[k] !== undefined ? ln++ : undefined, rn: R[k] !== undefined ? rn++ : undefined });
      }
      i++;
    } else if (p.removed) {
      for (const t of lines(p.value)) rows.push({ kind: "left", l: t, ln: ln++ });
    } else {
      for (const t of lines(p.value)) rows.push({ kind: "right", r: t, rn: rn++ });
    }
  }
  return rows;
}

/** Compare two files: text line by line, other files byte for byte. */
export function DiffDialog({ pair, onClose }: Props) {
  const [texts, setTexts] = useState<[string, string] | null>(null);
  const [binary, setBinary] = useState<boolean | null>(null);
  const [identical, setIdentical] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ignoreWs, setIgnoreWs] = useState(false);
  const [at, setAt] = useState(-1);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!pair) return;
    let alive = true;
    setTexts(null); setBinary(null); setIdentical(null); setError(null); setAt(-1);
    Promise.all([api.readForEdit(pair[0]), api.readForEdit(pair[1])])
      .then(([a, b]) => { if (alive) { setTexts([a.text, b.text]); setBinary(false); } })
      .catch(() => {
        // Not both text: just say whether they're the same.
        if (!alive) return;
        setBinary(true);
        api.filesIdentical(pair[0], pair[1]).then((same) => { if (alive) setIdentical(same); }).catch((e) => alive && setError(String(e)));
      });
    return () => { alive = false; };
  }, [pair]);

  const rows = useMemo(() => (texts ? align(texts[0], texts[1], ignoreWs) : []), [texts, ignoreWs]);
  // Where each block of changes starts, for Next / Previous.
  const blocks = useMemo(() => rows.map((r, i) => (r.kind !== "same" && (i === 0 || rows[i - 1].kind === "same") ? i : -1)).filter((i) => i >= 0), [rows]);
  const go = (step: number) => {
    if (!blocks.length) return;
    const next = at < 0 ? (step > 0 ? 0 : blocks.length - 1) : (at + step + blocks.length) % blocks.length;
    setAt(next);
    box.current?.querySelector(`[data-row="${blocks[next]}"]`)?.scrollIntoView({ block: "center" });
  };
  const counts = useMemo(() => ({
    removed: rows.filter((r) => r.kind === "left" || (r.kind === "changed" && r.l !== undefined)).length,
    added: rows.filter((r) => r.kind === "right" || (r.kind === "changed" && r.r !== undefined)).length,
  }), [rows]);

  if (!pair) return null;
  return (
    <Dialog open onOpenChange={(_, d) => { if (!d.open) onClose(); }}>
      <DialogSurface className="viewer-surface">
        <DialogBody className="viewer-body">
          <DialogTitle>Compare {baseName(pair[0])} and {baseName(pair[1])}</DialogTitle>
          <DialogContent className="viewer-content">
            {binary === null && !error && <div className="viewer-note"><Spinner size="tiny" /> Comparing…</div>}
            {error && <div className="viewer-note">{error}</div>}
            {binary && identical !== null && (
              <div className={"diff-verdict " + (identical ? "same" : "differ")}>
                {identical ? "The two files are identical, byte for byte." : "The two files are different."}
                <div className="muted">They aren't both text files, so they're compared byte for byte.</div>
              </div>
            )}
            {texts && (
              <>
                <div className="viewer-tools">
                  <Button size="small" icon={<ArrowUp16Regular />} onClick={() => go(-1)} disabled={!blocks.length}>Previous change</Button>
                  <Button size="small" icon={<ArrowDown16Regular />} onClick={() => go(1)} disabled={!blocks.length}>Next change</Button>
                  <Checkbox checked={ignoreWs} onChange={(_, d) => setIgnoreWs(!!d.checked)} label="Ignore spaces" />
                  <span className="viewer-spacer" />
                  <span className="viewer-meta">
                    {blocks.length === 0 ? "No differences" : `${blocks.length} change${blocks.length === 1 ? "" : "s"} · −${counts.removed} +${counts.added} lines`}
                  </span>
                </div>
                <div className="diff-head">
                  {pair.map((p) => <span key={p} title={p}><b>{baseName(p)}</b> · {p.slice(0, p.lastIndexOf("/")) || "/"}</span>)}
                </div>
                <div className="diff-box" ref={box}>
                  {rows.map((r, i) => (
                    <div key={i} data-row={i} className={"diff-row d-" + r.kind + (blocks[at] === i ? " current" : "")}>
                      <span className="diff-n">{r.ln ?? ""}</span>
                      <span className={"diff-l" + (r.l === undefined ? " empty" : "")}>{r.l ?? ""}</span>
                      <span className="diff-n">{r.rn ?? ""}</span>
                      <span className={"diff-r" + (r.r === undefined ? " empty" : "")}>{r.r ?? ""}</span>
                    </div>
                  ))}
                </div>
              </>
            )}
          </DialogContent>
          <DialogActions>
            <Button appearance="primary" onClick={onClose}>Close</Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}
