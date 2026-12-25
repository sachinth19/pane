import { useEffect, useMemo, useRef, useState } from "react";
import { Dialog, DialogSurface } from "@fluentui/react-components";
import { Search20Regular, Folder20Filled, Flash20Regular, History20Regular, Star20Filled, HardDrive20Regular } from "@fluentui/react-icons";
import { baseName } from "../format";

export interface PaletteAction {
  id: string;
  label: string;
  /** Extra words that also find it, e.g. "delete remove" for Trash. */
  keywords?: string;
  shortcut?: string;
  run: () => void;
}

interface Props {
  open: boolean;
  onClose: () => void;
  actions: PaletteAction[];
  /** Folders to offer: favourites, recent, drives, subfolders of the current one. */
  places: { path: string; kind: "favorite" | "recent" | "drive" | "here" | "place"; label?: string }[];
  home: string;
  onGo: (path: string) => void;
}

/** Scores how well `q` matches `text`: every letter of the query in order, with bonuses for word starts. */
function score(text: string, q: string): number {
  if (!q) return 1;
  const t = text.toLowerCase();
  if (t.startsWith(q)) return 100 - t.length / 100;
  const i = t.indexOf(q);
  if (i >= 0) return 80 - i - t.length / 100;
  let pos = 0, s = 0;
  for (const ch of q) {
    const j = t.indexOf(ch, pos);
    if (j < 0) return 0;
    s += j === pos ? 3 : /[\s/._-]/.test(t[j - 1] ?? " ") ? 2 : 1;
    pos = j + 1;
  }
  return s;
}

/** ⌘K: type part of a folder or command name and press Enter. A path (/... or ~/...) goes straight there. */
export function CommandPalette({ open, onClose, actions, places, home, onGo }: Props) {
  const [q, setQ] = useState("");
  const [sel, setSel] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => { if (open) { setQ(""); setSel(0); } }, [open]);

  const results = useMemo(() => {
    const query = q.trim().toLowerCase();
    const out: { key: string; label: string; detail?: string; icon: React.ReactNode; s: number; run: () => void }[] = [];
    if (query.startsWith("/") || query.startsWith("~")) {
      const p = query.startsWith("~") ? home + q.trim().slice(1) : q.trim();
      out.push({ key: "go:" + p, label: `Go to ${p}`, icon: <Folder20Filled style={{ color: "#E8B33C" }} />, s: 1000, run: () => onGo(p) });
    }
    for (const a of actions) {
      const s = Math.max(score(a.label, query), score(a.keywords ?? "", query) * 0.8);
      if (s > 0) out.push({ key: a.id, label: a.label, detail: a.shortcut, icon: <Flash20Regular style={{ color: "var(--accent)" }} />, s: s + (query ? 0 : -50), run: a.run });
    }
    const seen = new Set<string>();
    for (const p of places) {
      if (seen.has(p.path)) continue;
      seen.add(p.path);
      const label = p.label ?? baseName(p.path);
      const s = Math.max(score(label, query), score(p.path, query) * 0.6);
      if (s <= 0) continue;
      const icon = p.kind === "favorite" ? <Star20Filled style={{ color: "#E8B33C" }} />
        : p.kind === "recent" ? <History20Regular />
        : p.kind === "drive" ? <HardDrive20Regular />
        : <Folder20Filled style={{ color: "#E8B33C" }} />;
      const nice = home && p.path.startsWith(home) ? "~" + p.path.slice(home.length) : p.path;
      out.push({ key: "p:" + p.path, label, detail: nice, icon, s: s + (p.kind === "recent" ? 2 : p.kind === "favorite" ? 3 : 0), run: () => onGo(p.path) });
    }
    return out.sort((a, b) => b.s - a.s).slice(0, 60);
  }, [q, actions, places, home]);

  useEffect(() => { setSel(0); }, [q]);
  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-i="${sel}"]`)?.scrollIntoView({ block: "nearest" });
  }, [sel]);
  if (!open) return null;

  const run = (i: number) => { const r = results[i]; if (r) { onClose(); r.run(); } };
  return (
    <Dialog open onOpenChange={(_, d) => { if (!d.open) onClose(); }}>
      <DialogSurface className="palette" style={{ maxWidth: 620, padding: 0 }}>
        <div className="palette-input">
          <Search20Regular />
          <input
            autoFocus
            value={q}
            placeholder="Type a folder or a command…"
            spellCheck={false}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") { e.preventDefault(); setSel((s) => Math.min(results.length - 1, s + 1)); }
              else if (e.key === "ArrowUp") { e.preventDefault(); setSel((s) => Math.max(0, s - 1)); }
              else if (e.key === "Enter") { e.preventDefault(); run(sel); }
              else if (e.key === "Escape") onClose();
            }}
          />
        </div>
        <div className="palette-list" ref={listRef}>
          {results.map((r, i) => (
            <button key={r.key} data-i={i} className={"palette-row" + (i === sel ? " selected" : "")} onMouseEnter={() => setSel(i)} onClick={() => run(i)}>
              {r.icon}
              <span className="palette-label">{r.label}</span>
              {r.detail && <span className="palette-detail">{r.detail}</span>}
            </button>
          ))}
          {results.length === 0 && <div className="palette-empty">Nothing matches “{q}”.</div>}
        </div>
      </DialogSurface>
    </Dialog>
  );
}
