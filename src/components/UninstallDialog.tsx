import { useEffect, useState } from "react";
import {
  Dialog, DialogSurface, DialogBody, DialogTitle, DialogContent, DialogActions, Button, Checkbox, Spinner,
} from "@fluentui/react-components";
import { Warning20Regular, LockClosed16Regular } from "@fluentui/react-icons";
import { api } from "../api";
import type { AppScan } from "../api";
import { AppIcon } from "../fileIcons";
import { baseName, sizeHuman } from "../format";

interface Props {
  /** Path of the .app to uninstall, or null when closed. */
  app: string | null;
  home: string;
  onClose: () => void;
  /** Called after items went to the Trash, with a short summary. */
  onDone: (summary: string) => void;
}

/**
 * Uninstall an app completely: the app plus the files it left in ~/Library.
 * Everything goes to the Trash, so it can be put back.
 */
export function UninstallDialog({ app, home, onClose, onDone }: Props) {
  const [scan, setScan] = useState<AppScan | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    if (!app) return;
    let alive = true;
    setScan(null); setError(null); setBusy(false);
    api.scanApp(app)
      .then((s) => {
        if (!alive) return;
        setScan(s);
        setPicked(new Set([s.path, ...s.leftovers.filter((l) => l.suggested).map((l) => l.path)]));
      })
      .catch((e) => { if (alive) setError(String(e)); });
    return () => { alive = false; };
  }, [app, nonce]);

  if (!app) return null;
  const toggle = (p: string) => setPicked((s) => { const n = new Set(s); n.has(p) ? n.delete(p) : n.add(p); return n; });
  const nice = (p: string) => (home && p.startsWith(home + "/") ? "~" + p.slice(home.length) : p);
  const items = scan ? [{ path: scan.path, size: scan.size }, ...scan.leftovers] : [];
  const total = items.filter((i) => picked.has(i.path)).reduce((s, i) => s + i.size, 0);
  const appPicked = !!scan && picked.has(scan.path);
  const needsAdmin = !!scan?.leftovers.some((l) => l.needs_admin && picked.has(l.path));

  const remove = async () => {
    if (!scan) return;
    setBusy(true);
    const chosen = items.filter((i) => picked.has(i.path)).map((i) => i.path);
    try {
      const failed = await api.uninstallApp(chosen);
      const moved = chosen.length - failed.length;
      let msg = appPicked && !failed.some(([p]) => p === scan.path)
        ? `${scan.name} was uninstalled. ${moved} ${moved === 1 ? "item" : "items"} (${sizeHuman(total)}) went to the Trash.`
        : `${moved} ${moved === 1 ? "item" : "items"} of ${scan.name} went to the Trash.`;
      if (failed.length) msg += `\n\nCouldn't remove ${failed.length}:\n` + failed.slice(0, 5).map(([p, why]) => `• ${baseName(p)}: ${why}`).join("\n");
      onDone(msg);
    } catch (e) {
      setError(String(e));
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(_, d) => { if (!d.open && !busy) onClose(); }}>
      <DialogSurface style={{ maxWidth: 720, width: "90vw" }}>
        <DialogBody>
          <DialogTitle>
            <span className="uninstall-title">
              <AppIcon path={app} size={40} />
              <span>
                Uninstall {scan?.name ?? baseName(app).replace(/\.app$/, "")}
                {scan && <small className="muted">{scan.version && `Version ${scan.version} · `}{scan.bundle_id}</small>}
              </span>
            </span>
          </DialogTitle>
          <DialogContent>
            {!scan && !error && <div className="scan-busy"><Spinner size="tiny" /> Looking for files this app left on your Mac…</div>}
            {error && <div className="scan-busy">{error}</div>}
            {scan?.protected && <div className="uninstall-note"><Warning20Regular /> {scan.protected}</div>}
            {scan && !scan.protected && (
              <>
                {scan.running && (
                  <div className="uninstall-note warn">
                    <Warning20Regular />
                    <span>{scan.name} is open. Quit it first (⌘Q in the app), then click <b>Look again</b>.</span>
                  </div>
                )}
                <p className="uninstall-lead">
                  {scan.leftovers.length === 0
                    ? "No leftover files found, just the app itself."
                    : <>Found the app and {scan.leftovers.length} {scan.leftovers.length === 1 ? "item" : "items"} it keeps elsewhere. Untick anything you want to keep. Unticking the app itself resets it instead, as if it had just been installed.</>}
                </p>
                <div className="uninstall-list">
                  {items.map((i, n) => {
                    const l = n === 0 ? null : scan.leftovers[n - 1];
                    return (
                      <label className="uninstall-row" key={i.path}>
                        <Checkbox checked={picked.has(i.path)} onChange={() => toggle(i.path)} />
                        <span className="uninstall-path" title={i.path}>
                          <span className="uninstall-text">{n === 0 ? <b>{baseName(i.path)}</b> : nice(i.path)}</span>
                          {l && !l.by_id && <span className="uninstall-tag" title="Found because its name matches the app's name, not its ID. Check that it isn't another app's.">matches name</span>}
                          {l?.needs_admin && <span className="uninstall-tag" title="In the Mac's shared Library: macOS will ask for your password."><LockClosed16Regular /> password</span>}
                        </span>
                        <span className="muted uninstall-place">{n === 0 ? "App" : l!.place}</span>
                        <span className="scan-size">{sizeHuman(i.size)}</span>
                      </label>
                    );
                  })}
                </div>
                <div className="muted uninstall-total">
                  {sizeHuman(total)} selected · everything goes to the Trash, so it can be put back
                  {needsAdmin ? ". macOS will ask for your password for the items marked “password”." : ""}
                </div>
              </>
            )}
          </DialogContent>
          <DialogActions>
            {scan && !scan.protected && (
              <Button appearance="primary" disabled={busy || scan.running || picked.size === 0} onClick={remove}>
                {busy ? "Removing…" : appPicked ? "Uninstall" : "Remove selected"}
              </Button>
            )}
            {scan && !busy && <Button onClick={() => setNonce((x) => x + 1)}>Look again</Button>}
            <Button disabled={busy} onClick={onClose}>Cancel</Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}
