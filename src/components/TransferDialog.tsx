import { useEffect, useRef, useState } from "react";
import { ProgressBar, Button } from "@fluentui/react-components";
import { Dismiss16Regular, Pause16Regular, Play16Regular } from "@fluentui/react-icons";
import { listen } from "@tauri-apps/api/event";
import { inTauri } from "../api";
import type { TransferProgress } from "../api";
import { baseName, sizeHuman } from "../format";

interface Props {
  active: boolean;
  /** Copies and moves waiting their turn. */
  waiting: { label: string }[];
  paused: boolean;
  onPause: (paused: boolean) => void;
  onCancel: () => void;
  onCancelAll: () => void;
}

/**
 * Windows-style copy / move progress window, with pause and a queue of waiting operations.
 * It appears only when an operation takes longer than half a second.
 */
export function TransferDialog({ active, waiting, paused, onPause, onCancel, onCancelAll }: Props) {
  const [p, setP] = useState<TransferProgress | null>(null);
  const [visible, setVisible] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const samples = useRef<[number, number][]>([]);

  useEffect(() => {
    if (!inTauri) return;
    const un = listen<TransferProgress>("transfer-progress", (e) => {
      setP((old) => {
        if (!old || old.dest !== e.payload.dest || e.payload.done_bytes < old.done_bytes) { samples.current = []; setCancelling(false); }
        return e.payload;
      });
      samples.current.push([Date.now(), e.payload.done_bytes]);
      if (samples.current.length > 30) samples.current.shift();
    });
    return () => { un.then((f) => f()); };
  }, []);

  useEffect(() => {
    if (!active) { setVisible(false); setP(null); setCancelling(false); samples.current = []; return; }
    const t = window.setTimeout(() => setVisible(true), 500);
    return () => window.clearTimeout(t);
  }, [active]);

  if (!active || !visible || !p || p.finished) return null;

  const pct = p.total_bytes > 0 ? Math.min(1, p.done_bytes / p.total_bytes) : 0;
  const s = samples.current;
  let speed = 0;
  if (!paused && s.length > 1) {
    const [t0, b0] = s[0], [t1, b1] = s[s.length - 1];
    if (t1 > t0) speed = ((b1 - b0) / (t1 - t0)) * 1000;
  }
  const left = speed > 0 ? Math.max(0, (p.total_bytes - p.done_bytes) / speed) : 0;
  const leftText = paused ? "Paused" : speed <= 0 ? "Calculating…" : left < 60 ? `About ${Math.ceil(left)} seconds` : `About ${Math.ceil(left / 60)} minutes`;
  const verb = p.op === "move" ? "Moving" : "Copying";

  return (
    <div className="transfer">
      <div className="transfer-head">
        <span>{paused ? "Paused · " : ""}{Math.round(pct * 100)}% complete</span>
        <button className="icon-btn small" title={paused ? "Resume" : "Pause"} onClick={() => onPause(!paused)}>
          {paused ? <Play16Regular /> : <Pause16Regular />}
        </button>
        <button className="icon-btn small" title="Cancel" onClick={() => { setCancelling(true); onCancel(); }}>
          <Dismiss16Regular />
        </button>
      </div>
      <div className="transfer-title">
        {verb} {p.total_files.toLocaleString()} {p.total_files === 1 ? "item" : "items"} to <b>{baseName(p.dest)}</b>
      </div>
      <ProgressBar value={pct} thickness="large" color={paused ? "warning" : "brand"} />
      <dl className="transfer-facts">
        <dt>Name:</dt><dd>{p.current}</dd>
        <dt>Time remaining:</dt><dd>{leftText}</dd>
        <dt>Items remaining:</dt><dd>{(p.total_files - p.done_files).toLocaleString()} ({sizeHuman(Math.max(0, p.total_bytes - p.done_bytes))})</dd>
        {speed > 0 && <><dt>Speed:</dt><dd>{sizeHuman(speed)}/s</dd></>}
      </dl>
      {waiting.length > 0 && (
        <div className="transfer-queue">
          <div className="transfer-queue-head">Waiting ({waiting.length})</div>
          {waiting.slice(0, 4).map((w, i) => <div key={i} className="transfer-queue-item">{w.label}</div>)}
          {waiting.length > 4 && <div className="transfer-queue-item muted">and {waiting.length - 4} more</div>}
        </div>
      )}
      <div className="transfer-actions">
        <Button size="small" onClick={() => onPause(!paused)}>{paused ? "Resume" : "Pause"}</Button>
        {waiting.length > 0 && <Button size="small" onClick={() => { setCancelling(true); onCancelAll(); }}>Cancel all</Button>}
        <Button size="small" disabled={cancelling} onClick={() => { setCancelling(true); onCancel(); }}>
          {cancelling ? "Cancelling…" : "Cancel"}
        </Button>
      </div>
    </div>
  );
}
