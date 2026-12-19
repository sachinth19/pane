import { useEffect, useRef, useState } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import { listen } from "@tauri-apps/api/event";
import { Dismiss16Regular, LocationArrow16Regular, ArrowClockwise16Regular } from "@fluentui/react-icons";
import { api, inTauri } from "../api";

interface Props {
  /** The folder open in Pane. */
  cwd: string;
  follow: boolean;
  onFollow: (v: boolean) => void;
  height: number;
  onHeight: (h: number) => void;
  onClose: () => void;
}

const decode = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

/** Colours that match Pane's light, dark or black look. */
function theme() {
  const root = document.documentElement;
  const dark = root.dataset.theme === "dark";
  const black = root.dataset.tint === "black";
  const glass = !!root.dataset.glass;
  return dark
    ? { background: glass ? "rgba(0,0,0,0)" : black ? "#000000" : "#1e1e1e", foreground: "#e6e6e6", cursor: "#e6e6e6", selectionBackground: "rgba(255,255,255,0.25)" }
    : { background: glass ? "rgba(0,0,0,0)" : "#ffffff", foreground: "#1f1f1f", cursor: "#1f1f1f", selectionBackground: "rgba(0,103,192,0.25)" };
}

/** A real terminal at the bottom of Pane that starts in, and follows, the current folder. */
export function TerminalPanel({ cwd, follow, onFollow, height, onHeight, onClose }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const term = useRef<Terminal | null>(null);
  const fit = useRef<FitAddon | null>(null);
  const id = useRef<number | null>(null);
  const [exited, setExited] = useState(false);
  const [nonce, setNonce] = useState(0);
  const firstCwd = useRef(cwd);

  useEffect(() => {
    if (!host.current) return;
    const t = new Terminal({
      fontFamily: 'ui-monospace, "SF Mono", Menlo, monospace', fontSize: 12, cursorBlink: true, allowTransparency: true,
      theme: theme(), scrollback: 5000, macOptionIsMeta: true,
    });
    const f = new FitAddon();
    t.loadAddon(f);
    t.open(host.current);
    f.fit();
    term.current = t; fit.current = f;
    setExited(false);
    let alive = true;
    const unData = listen<{ id: number; data: string }>("term-data", (e) => { if (e.payload.id === id.current) t.write(decode(e.payload.data)); });
    const unExit = listen<number>("term-exit", (e) => { if (e.payload === id.current) { setExited(true); t.write("\r\n[Shell ended. Click Restart to start a new one.]\r\n"); } });
    if (inTauri) {
      api.termOpen(firstCwd.current, t.cols, t.rows).then((n) => { if (alive) id.current = n; else api.termClose(n); }).catch((e) => t.write(String(e)));
    } else {
      t.write("The terminal works in the Pane app (not in a browser preview).\r\n");
    }
    const sub = t.onData((d) => { if (id.current != null) api.termWrite(id.current, d).catch(() => {}); });
    const ro = new ResizeObserver(() => {
      try { f.fit(); } catch { return; }
      if (id.current != null) api.termResize(id.current, t.cols, t.rows).catch(() => {});
    });
    ro.observe(host.current);
    // Follow light / dark / glass changes.
    const mo = new MutationObserver(() => { t.options.theme = theme(); });
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "data-tint", "data-glass"] });
    t.focus();
    return () => {
      alive = false;
      sub.dispose(); ro.disconnect(); mo.disconnect();
      unData.then((u) => u()); unExit.then((u) => u());
      if (id.current != null) api.termClose(id.current).catch(() => {});
      id.current = null;
      t.dispose();
    };
  }, [nonce]);

  // Follow the folder open in Pane (only while the shell is waiting at its prompt).
  useEffect(() => {
    if (!follow || id.current == null || !cwd || cwd.startsWith("::")) return;
    api.termCd(id.current, cwd).catch(() => {});
  }, [cwd, follow]);

  const startDrag = (e: React.MouseEvent) => {
    e.preventDefault();
    const y0 = e.clientY, h0 = height;
    const move = (ev: MouseEvent) => onHeight(Math.max(120, Math.min(window.innerHeight - 220, h0 - (ev.clientY - y0))));
    const up = () => { window.removeEventListener("mousemove", move); window.removeEventListener("mouseup", up); };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
  };

  return (
    <section className="terminal-panel" style={{ height }}>
      <div className="terminal-grip" onMouseDown={startDrag} />
      <div className="terminal-head">
        <span className="terminal-title">Terminal</span>
        <label className="terminal-follow" title="When you open a folder in Pane, the terminal goes there too (only while nothing is running in it)">
          <input type="checkbox" checked={follow} onChange={(e) => onFollow(e.target.checked)} /> Follow folder
        </label>
        <button className="icon-btn small" title="Go to this folder" onClick={() => { if (id.current != null && cwd && !cwd.startsWith("::")) api.termCd(id.current, cwd); term.current?.focus(); }}>
          <LocationArrow16Regular />
        </button>
        {exited && <button className="icon-btn small" title="Restart" onClick={() => { firstCwd.current = cwd; setNonce((n) => n + 1); }}><ArrowClockwise16Regular /></button>}
        <button className="icon-btn small" title="Close terminal (Ctrl+`)" onClick={onClose}><Dismiss16Regular /></button>
      </div>
      <div className="terminal-host" ref={host} onClick={() => term.current?.focus()} />
    </section>
  );
}
