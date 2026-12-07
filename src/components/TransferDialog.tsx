import { useEffect, useRef, useState } from "react";
import { ProgressBar, Button } from "@fluentui/react-components";
import { Dismiss16Regular } from "@fluentui/react-icons";
import { listen } from "@tauri-apps/api/event";
import { api, inTauri } from "../api";
import type { TransferProgress } from "../api";
import { baseName, sizeHuman } from "../format";

/**
 * Windows-style copy / move progress window. It appears only when an operation
 * takes longer than half a second, so quick copies don't flash a window.
 */
export function TransferDialog({ active }: { active: boolean }) {
  const [p, setP] = useState<TransferProgress | null>(null);
  const [visible, setVisible] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const started = useRef(0);
  const samples = useRef<[number, number][]>([]);

  useEffect(() => {
    if (!inTauri) return;
    const un = listen<TransferProgress>("transfer-progress", (e) => {
      setP(e.payload);
      samples.current.push([Date.now(), e.payload.done_bytes]);
      if (samples.current.length > 30) samples.current.shift();
    });
    return () => { un.then((f) => f()); };
  }, []);

  useEffect(() => {
    if (!active) { setVisible(false); setP(null); setCancelling(false); samples.current = []; return; }
    started.current = Date.now();
    const t = window.setTimeout(() => setVisible(true), 500);
    return () => window.clearTimeout(t);
  }, [active]);

  if (!active || !visible || !p || p.finished) return null;

  const pct = p.total_bytes > 0 ? Math.min(1, p.done_bytes / p.total_bytes) : 0;
  const s = samples.current;
  let speed = 0;
  if (s.length > 1) {
    const [t0, b0] = s[0], [t1, b1] = s[s.length - 1];
    if (t1 > t0) speed = ((b1 - b0) / (t1 - t0)) * 1000;
  }
  const left = speed > 0 ? Math.max(0, (p.total_bytes - p.done_bytes) / speed) : 0;
  const leftText = speed <= 0 ? "Calculating…" : left < 60 ? `About ${Math.ceil(left)} seconds` : `About ${Math.ceil(left / 60)} minutes`;
  const verb = p.op === "move" ? "Moving" : "Copying";

  return (
    <div className="transfer">
      <div className="transfer-head">
        <span>{Math.round(pct * 100)}% complete</span>
        <button className="icon-btn small" title="Cancel" onClick={() => { setCancelling(true); api.cancelTransfer(); }}>
          <Dismiss16Regular />
        </button>
      </div>
      <div className="transfer-title">
        {verb} {p.total_files.toLocaleString()} {p.total_files === 1 ? "item" : "items"} to <b>{baseName(p.dest)}</b>
      </div>
      <ProgressBar value={pct} thickness="large" />
      <dl className="transfer-facts">
        <dt>Name:</dt><dd>{p.current}</dd>
        <dt>Time remaining:</dt><dd>{leftText}</dd>
        <dt>Items remaining:</dt><dd>{(p.total_files - p.done_files).toLocaleString()} ({sizeHuman(Math.max(0, p.total_bytes - p.done_bytes))})</dd>
        {speed > 0 && <><dt>Speed:</dt><dd>{sizeHuman(speed)}/s</dd></>}
      </dl>
      <div className="transfer-actions">
        <Button size="small" disabled={cancelling} onClick={() => { setCancelling(true); api.cancelTransfer(); }}>
          {cancelling ? "Cancelling…" : "Cancel"}
        </Button>
      </div>
    </div>
  );
}
