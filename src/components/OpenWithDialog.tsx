import { useEffect, useMemo, useState } from "react";
import {
  Dialog, DialogSurface, DialogBody, DialogTitle, DialogContent, DialogActions, Button, Input, Spinner,
} from "@fluentui/react-components";
import { Search20Regular } from "@fluentui/react-icons";
import { api } from "../api";
import type { AppInfo } from "../api";
import { AppIcon } from "../fileIcons";

interface Props {
  /** The files to open; null hides the dialog. */
  files: string[] | null;
  suggested: AppInfo[];
  onClose: () => void;
  onOpen: (appPath: string) => void;
}

/** Windows-style "How do you want to open this file?" window. */
export function OpenWithDialog({ files, suggested, onClose, onOpen }: Props) {
  const [all, setAll] = useState<AppInfo[] | null>(null);
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<string | null>(null);

  useEffect(() => {
    if (!files) return;
    setQuery("");
    setPicked(suggested[0]?.path ?? null);
    if (all == null) api.allApps().then(setAll).catch(() => setAll([]));
  }, [files]);

  const q = query.trim().toLowerCase();
  const match = (a: AppInfo) => !q || a.name.toLowerCase().includes(q);
  const top = suggested.filter(match);
  const more = useMemo(() => {
    const seen = new Set(suggested.map((s) => s.name));
    return (all ?? []).filter((a) => !seen.has(a.name) && match(a));
  }, [all, suggested, q]);

  const name = files?.length === 1 ? files[0].split(/[\\/]/).pop() : `${files?.length ?? 0} files`;
  const row = (a: AppInfo) => (
    <button
      key={a.path}
      className={"app-row" + (picked === a.path ? " selected" : "")}
      onClick={() => setPicked(a.path)}
      onDoubleClick={() => onOpen(a.path)}
      title={a.path}
    >
      <AppIcon path={a.path} size={28} />
      <span>{a.name}</span>
      {a.is_default && <span className="app-tag">Default</span>}
    </button>
  );

  return (
    <Dialog open={files != null} onOpenChange={(_, d) => { if (!d.open) onClose(); }}>
      <DialogSurface style={{ maxWidth: 440 }}>
        <DialogBody>
          <DialogTitle>How do you want to open {name}?</DialogTitle>
          <DialogContent>
            <Input
              contentBefore={<Search20Regular />}
              placeholder="Search apps"
              value={query}
              onChange={(_, d) => setQuery(d.value)}
              style={{ width: "100%", marginBottom: 8 }}
              autoFocus
            />
            <div className="app-list">
              {top.length > 0 && <div className="app-section">Suggested apps</div>}
              {top.map(row)}
              <div className="app-section">More apps</div>
              {all == null ? <Spinner size="tiny" label="Loading apps…" /> : more.map(row)}
              {all != null && top.length + more.length === 0 && <div className="app-empty">No apps match “{query}”.</div>}
            </div>
          </DialogContent>
          <DialogActions>
            <Button appearance="primary" disabled={!picked} onClick={() => picked && onOpen(picked)}>Open</Button>
            <Button onClick={onClose}>Cancel</Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}
