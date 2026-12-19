import { useEffect, useState } from "react";
import {
  Dialog, DialogSurface, DialogBody, DialogTitle, DialogContent, DialogActions, Button, Input, Spinner,
} from "@fluentui/react-components";
import { api } from "../api";

interface Props {
  open: boolean;
  onClose: () => void;
  /** A folder to open after connecting (SFTP); otherwise the server appears under This PC. */
  onConnected: (path: string | null, url: string) => void;
}

const RECENT_KEY = "pane.servers";
const loadServers = (): string[] => { try { const v = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]"); return Array.isArray(v) ? v : []; } catch { return []; } };

/** Connect to a network drive (SMB, AFP, NFS), FTP, WebDAV or SFTP server. */
export function ConnectDialog({ open, onClose, onConnected }: Props) {
  const [url, setUrl] = useState("");
  const [password, setPassword] = useState("");
  const [needPassword, setNeedPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [recent, setRecent] = useState<string[]>(loadServers);
  useEffect(() => { if (open) { setError(null); setBusy(false); setPassword(""); setNeedPassword(false); setRecent(loadServers()); } }, [open]);
  if (!open) return null;

  const sftp = /^(sftp|ssh):\/\//i.test(url.trim());
  const connect = async (target = url.trim()) => {
    if (!target) return;
    const full = /^[a-z]+:\/\//i.test(target) ? target : `smb://${target}`;
    setBusy(true); setError(null);
    try {
      const path = await api.connectServer(full, password || undefined);
      const list = [full, ...recent.filter((r) => r !== full)].slice(0, 10);
      try { localStorage.setItem(RECENT_KEY, JSON.stringify(list)); } catch { /* ignore */ }
      onConnected(path, full);
    } catch (e) {
      const msg = String(e);
      if (msg === "__no_sshfs__") {
        setError("SFTP needs two free add-ons, macFUSE and sshfs. Install them in Terminal with:\nbrew install --cask macfuse && brew install gromgit/fuse/sshfs-mac\nThen allow macFUSE in System Settings → Privacy & Security, restart your Mac and try again.");
      } else if (msg === "__auth__") {
        setNeedPassword(true);
        setError("The server didn't accept the sign-in. Enter the password (or set up an SSH key) and try again.");
      } else setError(msg);
    }
    setBusy(false);
  };

  return (
    <Dialog open onOpenChange={(_, d) => { if (!d.open) onClose(); }}>
      <DialogSurface style={{ maxWidth: 520 }}>
        <form onSubmit={(e) => { e.preventDefault(); connect(); }}>
          <DialogBody>
            <DialogTitle>Connect to server</DialogTitle>
            <DialogContent className="prompt">
              <Input value={url} onChange={(_, d) => setUrl(d.value)} autoFocus placeholder="smb://192.168.1.10/Share  or  sftp://you@server.com" />
              {(sftp || needPassword) && (
                <Input type="password" value={password} onChange={(_, d) => setPassword(d.value)} placeholder="Password (leave empty to use your SSH key)" />
              )}
              <small className="muted">
                Network drives (smb://, afp://, nfs://), FTP and WebDAV (https://) are connected by macOS, which asks for your name and password;
                they then appear under <b>This PC</b>. SFTP servers open in Pane.
              </small>
              {error && <div className="pre-line connect-error">{error}</div>}
              {recent.length > 0 && (
                <div className="connect-recent">
                  <div className="muted">Recent servers</div>
                  {recent.map((r) => <button type="button" key={r} className="connect-recent-item" onClick={() => { setUrl(r); }} onDoubleClick={() => connect(r)}>{r}</button>)}
                </div>
              )}
            </DialogContent>
            <DialogActions>
              {busy && <Spinner size="tiny" />}
              <Button appearance="primary" type="submit" disabled={busy || !url.trim()}>Connect</Button>
              <Button onClick={onClose}>Cancel</Button>
            </DialogActions>
          </DialogBody>
        </form>
      </DialogSurface>
    </Dialog>
  );
}
