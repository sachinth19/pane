import { useEffect, useState } from "react";
import {
  Dialog, DialogSurface, DialogBody, DialogTitle, DialogContent, DialogActions, Button, Input, ProgressBar, Select, Spinner,
} from "@fluentui/react-components";
import { Copy16Regular, CheckmarkCircle16Filled, ErrorCircle16Filled, QuestionCircle16Regular } from "@fluentui/react-icons";
import { listen } from "@tauri-apps/api/event";
import { api, inTauri } from "../api";
import type { VerifyRow } from "../api";
import { baseName } from "../format";

export type ChecksumJob = { kind: "make"; paths: string[] } | { kind: "verify"; path: string };

interface Props {
  job: ChecksumJob | null;
  onClose: () => void;
  onSaved: (path: string) => void;
}

const NAMES: Record<string, string> = { md5: "MD5", sha1: "SHA-1", sha256: "SHA-256", sha512: "SHA-512" };

/** Make checksums (and check one against a pasted value), or verify a checksum file. */
export function ChecksumDialog({ job, onClose, onSaved }: Props) {
  const [sums, setSums] = useState<Record<string, Record<string, string>>>({});
  const [rows, setRows] = useState<VerifyRow[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<{ path: string; done: number; total: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [paste, setPaste] = useState("");
  const [algo, setAlgo] = useState("sha256");
  const [copied, setCopied] = useState("");

  useEffect(() => {
    if (!inTauri) return;
    const un = listen<{ path: string; done: number; total: number }>("checks-progress", (e) => setProgress(e.payload));
    return () => { un.then((f) => f()); };
  }, []);

  useEffect(() => {
    if (!job) return;
    let alive = true;
    setSums({}); setRows(null); setError(null); setPaste(""); setProgress(null); setBusy(true); setCopied("");
    (async () => {
      try {
        if (job.kind === "verify") {
          const r = await api.verifyChecksums(job.path);
          if (alive) setRows(r);
        } else {
          // One file: the three common ones. Several: SHA-256 for each, one after another.
          const algos = job.paths.length === 1 ? ["md5", "sha1", "sha256"] : ["sha256"];
          for (const p of job.paths) {
            const h = await api.checksums(p, algos);
            if (!alive) return;
            setSums((s) => ({ ...s, [p]: h }));
          }
        }
      } catch (e) { if (alive) setError(String(e)); }
      if (alive) setBusy(false);
    })();
    return () => { alive = false; };
  }, [job]);

  if (!job) return null;
  const copy = (text: string, key: string) => navigator.clipboard?.writeText(text).then(() => setCopied(key)).catch(() => {});
  const want = paste.trim().toLowerCase().replace(/\s+/g, "");
  const single = job.kind === "make" && job.paths.length === 1 ? sums[job.paths[0]] : undefined;
  const match = want && single ? Object.entries(single).find(([, v]) => v === want)?.[0] : undefined;
  const okCount = rows?.filter((r) => r.status === "ok").length ?? 0;

  return (
    <Dialog open onOpenChange={(_, d) => { if (!d.open && !busy) onClose(); }}>
      <DialogSurface style={{ maxWidth: 760, width: "92vw" }}>
        <DialogBody>
          <DialogTitle>
            {job.kind === "verify" ? `Verify checksums in ${baseName(job.path)}` : job.paths.length === 1 ? `Checksums of ${baseName(job.paths[0])}` : `Checksums of ${job.paths.length} files`}
          </DialogTitle>
          <DialogContent>
            {busy && (
              <div className="sum-progress">
                <Spinner size="tiny" />
                <span>{progress ? `Reading ${baseName(progress.path)}…` : "Reading…"}</span>
                {progress && progress.total > 0 && <ProgressBar value={progress.done / progress.total} style={{ flex: 1 }} />}
              </div>
            )}
            {error && <div className="sum-error">{error}</div>}

            {job.kind === "make" && job.paths.length === 1 && single && (
              <>
                <div className="sum-list">
                  {Object.entries(single).map(([k, v]) => (
                    <div key={k} className={"sum-row" + (match === k ? " match" : "")}>
                      <span className="sum-algo">{NAMES[k] ?? k}</span>
                      <code className="sum-hash">{v}</code>
                      <Button size="small" appearance="subtle" icon={<Copy16Regular />} onClick={() => copy(v, k)}>{copied === k ? "Copied" : ""}</Button>
                    </div>
                  ))}
                </div>
                <div className="sum-check">
                  <Input placeholder="Paste a checksum to check it (from the download page, for example)" value={paste} onChange={(_, d) => setPaste(d.value)} style={{ flex: 1 }} />
                  {want && (match
                    ? <span className="sum-ok"><CheckmarkCircle16Filled /> Matches the {NAMES[match]}</span>
                    : <span className="sum-bad"><ErrorCircle16Filled /> Doesn't match</span>)}
                </div>
              </>
            )}

            {job.kind === "make" && job.paths.length > 1 && (
              <div className="sum-list">
                {job.paths.map((p) => (
                  <div key={p} className="sum-row">
                    <span className="sum-algo" title={p}>{baseName(p)}</span>
                    <code className="sum-hash">{sums[p]?.sha256 ?? "…"}</code>
                    {sums[p] && <Button size="small" appearance="subtle" icon={<Copy16Regular />} onClick={() => copy(sums[p].sha256, p)}>{copied === p ? "Copied" : ""}</Button>}
                  </div>
                ))}
              </div>
            )}

            {rows && (
              <>
                <div className={"sum-summary " + (okCount === rows.length ? "good" : "bad")}>
                  {okCount === rows.length ? `All ${rows.length} files are correct.` : `${rows.length - okCount} of ${rows.length} files have problems.`}
                </div>
                <div className="sum-list">
                  {rows.map((r) => (
                    <div key={r.name} className={"sum-row v-" + r.status}>
                      {r.status === "ok" ? <CheckmarkCircle16Filled className="sum-ok" /> : r.status === "missing" ? <QuestionCircle16Regular /> : <ErrorCircle16Filled className="sum-bad" />}
                      <span className="sum-name" title={r.name}>{r.name}</span>
                      <span className="muted">{r.status === "ok" ? "Correct" : r.status === "bad" ? "Different: damaged or changed" : r.status === "missing" ? "File not found" : r.actual}</span>
                    </div>
                  ))}
                </div>
              </>
            )}
          </DialogContent>
          <DialogActions>
            {job.kind === "make" && !busy && Object.keys(sums).length > 0 && (
              <>
                <Select size="small" value={algo} onChange={(_, d) => setAlgo(d.value)} style={{ marginRight: "auto" }}>
                  <option value="sha256">SHA-256</option>
                  <option value="sha512">SHA-512</option>
                  <option value="sha1">SHA-1</option>
                  <option value="md5">MD5</option>
                </Select>
                <Button onClick={async () => { try { const out = await api.saveChecksums(job.paths, algo); onSaved(out); } catch (e) { setError(String(e)); } }}>
                  Save checksum file
                </Button>
              </>
            )}
            <Button appearance="primary" onClick={onClose} disabled={busy}>Close</Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}
