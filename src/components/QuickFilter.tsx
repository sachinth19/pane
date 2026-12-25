import { useEffect, useRef } from "react";
import { Dismiss16Regular, Filter16Regular } from "@fluentui/react-icons";

/**
 * Filter bar (Dolphin's Ctrl+I): narrows the folder you're in by name as you type, with no search.
 * Words must all appear; * and ? work like they do in a search.
 */
export function quickMatcher(text: string): ((name: string) => boolean) | null {
  const words = text.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return null;
  const tests = words.map((w) => {
    if (!/[*?]/.test(w)) return (n: string) => n.includes(w);
    const re = new RegExp("^" + w.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".") + "$");
    return (n: string) => re.test(n);
  });
  return (name) => { const n = name.toLowerCase(); return tests.every((t) => t(n)); };
}

export default function QuickFilter(p: { value: string; shown: number; total: number; onChange: (v: string) => void; onClose: () => void }) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => { ref.current?.focus(); ref.current?.select(); }, []);
  return (
    <div className="quick-filter" role="search">
      <Filter16Regular />
      <input
        ref={ref}
        value={p.value}
        placeholder="Filter this folder by name"
        spellCheck={false}
        aria-label="Filter this folder by name"
        onChange={(e) => p.onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") { e.preventDefault(); p.onClose(); }
          else if (e.key === "ArrowDown" || e.key === "Enter") { e.preventDefault(); e.currentTarget.blur(); /* arrows and Enter then go to the files */ }
          e.stopPropagation();
        }}
      />
      {p.value.trim() && <span className="qf-count">{p.shown} of {p.total}</span>}
      <button className="icon-btn" title="Close filter (Esc)" onClick={p.onClose}><Dismiss16Regular /></button>
    </div>
  );
}
