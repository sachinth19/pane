import { useEffect, useState } from "react";
import {
  Dialog, DialogSurface, DialogBody, DialogTitle, DialogContent, DialogActions, Button, Checkbox, Spinner,
} from "@fluentui/react-components";
import { ChevronRight12Regular, ChevronDown12Regular } from "@fluentui/react-icons";
import { api } from "../api";
import type { Orphan } from "../api";
import { sizeHuman } from "../format";

interface Props {
  open: boolean;
  home: string;
  onClose: () => void;
  onDone: (summary: string) => void;
}

/** Files that apps you already deleted left in your Library. */
export function OrphansDialog({ open, home, onClose, onDone }: Props) {
  const [list, setList] = useState<Orphan[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [openIds, setOpenIds] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    setList(null); setError(null); setBusy(false);
    api.findOrphans()
      .then((l) => { if (alive) { setList(l); setPicked(new Set(l.filter((o) => !o.same_company).map((o) => o.id))); } })
      .catch((e) => { if (alive) setError(String(e)); });
    return () => { alive = false; };
  }, [open]);
  if (!open) return null;

  const nice = (p: string) => (home && p.startsWith(home + "/") ? "~" + p.slice(home.length) : p);
  const flip = (set: Set<string>, id: string) => { const n = new Set(set); n.has(id) ? n.delete(id) : n.add(id); return n; };
  const chosen = (list ?? []).filter((o) => picked.has(o.id));
  const total = chosen.reduce((s, o) => s + o.size, 0);

  const remove = async () => {
    setBusy(true);
    const paths = chosen.flatMap((o) => o.items.map((i) => i.path));
    try {
      const failed = await api.uninstallApp(paths);
      let msg = `Moved ${paths.length - failed.length} leftover ${paths.length - failed.length === 1 ? "item" : "items"} (${sizeHuman(total)}) to the Trash.`;
      if (failed.length) msg += `\n\nCouldn't move ${failed.length}.`;
      onDone(msg);
    } catch (e) { setError(String(e)); setBusy(false); }
  };

  return (
    <Dialog open onOpenChange={(_, d) => { if (!d.open && !busy) onClose(); }}>
      <DialogSurface style={{ maxWidth: 720, width: "90vw" }}>
        <DialogBody>
          <DialogTitle>Leftovers of deleted apps</DialogTitle>
          <DialogContent>
            {!list && !error && <div className="scan-busy"><Spinner size="tiny" /> Checking your Library against the apps you have…</div>}
            {error && <div className="scan-busy">{error}</div>}
            {list && (list.length === 0 ? <div className="scan-busy">No leftovers found. Nice and tidy.</div> : (
              <>
                <p className="uninstall-lead">
                  These are named after apps that aren't on your Mac any more. Ones from a company whose other apps you still have
                  (marked <b>same company</b>) might still be in use, so they start unticked.
                </p>
                <div className="uninstall-list">
                  {list.map((o) => (
                    <div key={o.id}>
                      <div className="uninstall-row">
                        <Checkbox checked={picked.has(o.id)} onChange={() => setPicked((s) => flip(s, o.id))} />
                        <button className="nav-expand" onClick={() => setOpenIds((s) => flip(s, o.id))}>{openIds.has(o.id) ? <ChevronDown12Regular /> : <ChevronRight12Regular />}</button>
                        <span className="uninstall-path">
                          <span className="uninstall-text"><b>{o.id}</b></span>
                          {o.same_company && <span className="uninstall-tag">same company</span>}
                        </span>
                        <span className="muted uninstall-place">{o.items.length} {o.items.length === 1 ? "item" : "items"}</span>
                        <span className="scan-size">{sizeHuman(o.size)}</span>
                      </div>
                      {openIds.has(o.id) && o.items.map((i) => (
                        <div key={i.path} className="uninstall-row orphan-item">
                          <span className="uninstall-path"><span className="uninstall-text muted" title={i.path}>{nice(i.path)}</span></span>
                          <span className="scan-size muted">{sizeHuman(i.size)}</span>
                        </div>
                      ))}
                    </div>
                  ))}
                </div>
                <div className="muted uninstall-total">{sizeHuman(total)} selected · everything goes to the Trash, so it can be put back</div>
              </>
            ))}
          </DialogContent>
          <DialogActions>
            {list && list.length > 0 && <Button appearance="primary" disabled={busy || chosen.length === 0} onClick={remove}>{busy ? "Removing…" : "Move to Trash"}</Button>}
            <Button disabled={busy} onClick={onClose}>Close</Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}
