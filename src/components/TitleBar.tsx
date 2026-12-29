import { Add20Regular, Dismiss16Regular, Subtract16Regular, FullScreenMaximize16Regular, FullScreenMinimize16Regular } from "@fluentui/react-icons";
import { useEffect, useRef, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { inTauri } from "../api";
import { FileIcon, ThisPCIcon } from "../fileIcons";

/** Real macOS full screen (its own Space, menu bar and Dock hidden), like the green button. */
export async function toggleFullscreen() {
  if (!inTauri) return;
  const w = getCurrentWindow();
  await w.setFullscreen(!(await w.isFullscreen()));
}

export interface TabInfo { id: number; title: string }

interface Props {
  tabs: TabInfo[];
  active: number;
  onSelect: (id: number) => void;
  onClose: (id: number) => void;
  onNew: () => void;
}

/** Windows 11 style title bar: tabs on the left, min / max / close on the right. */
export function TitleBar({ tabs, active, onSelect, onClose, onNew }: Props) {
  const [fullscreen, setFullscreen] = useState(false);
  const tabsRef = useRef<HTMLDivElement>(null);
  // With more tabs than fit, keep the one you're on in view.
  useEffect(() => {
    tabsRef.current?.querySelector<HTMLElement>(`[data-tab="${active}"]`)?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [active, tabs.length]);
  // The mouse wheel scrolls a tab strip that's too full to show every tab.
  useEffect(() => {
    const el = tabsRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (el.scrollWidth <= el.clientWidth || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
      e.preventDefault();
      el.scrollLeft += e.deltaY;
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);
  const win = inTauri ? getCurrentWindow() : null;

  useEffect(() => {
    if (!win) return;
    const check = () => win.isFullscreen().then(setFullscreen);
    check();
    const un = win.onResized(check);
    return () => { un.then((f) => f()); };
  }, []);

  // Square corners in full screen.
  useEffect(() => {
    if (fullscreen) document.documentElement.dataset.fullscreen = "";
    else delete document.documentElement.dataset.fullscreen;
  }, [fullscreen]);

  // While the window is zooming or going full screen, skip the little hover and fade
  // transitions so the page keeps up with the window's animation.
  useEffect(() => {
    let t = 0;
    const on = () => {
      document.documentElement.dataset.resizing = "";
      window.clearTimeout(t);
      t = window.setTimeout(() => { delete document.documentElement.dataset.resizing; }, 180);
    };
    window.addEventListener("resize", on);
    return () => { window.removeEventListener("resize", on); window.clearTimeout(t); };
  }, []);

  return (
    <div className="titlebar" data-tauri-drag-region>
      <div className="tabs" data-tauri-drag-region ref={tabsRef}>
        {tabs.map((t) => (
          <div
            key={t.id}
            className={"tab" + (t.id === active ? " active" : "")}
            data-tab={t.id}
            onMouseDown={(e) => { if (e.button === 1) { e.preventDefault(); onClose(t.id); } }}
            onClick={() => onSelect(t.id)}
            title={t.title}
          >
            {t.title === "This PC" ? <ThisPCIcon size={16} /> : <FileIcon isDir ext="" size={16} />}
            <span className="tab-title">{t.title}</span>
            <button
              className="tab-close"
              aria-label="Close tab"
              onClick={(e) => { e.stopPropagation(); onClose(t.id); }}
            >
              <Dismiss16Regular />
            </button>
          </div>
        ))}
        <button className="tab-new" aria-label="New tab" title="New tab (Ctrl+T)" onClick={onNew}>
          <Add20Regular />
        </button>
      </div>
      <div className="window-controls">
        {!fullscreen && <button aria-label="Minimize" onClick={() => win?.minimize()}><Subtract16Regular /></button>}
        <button
          aria-label={fullscreen ? "Exit full screen" : "Enter full screen"}
          title={fullscreen ? "Exit full screen (Ctrl+⌘+F)" : "Full screen (Ctrl+⌘+F). Option-click to fill the screen without it."}
          onClick={(e) => { if (e.altKey && !fullscreen) void win?.toggleMaximize(); else void toggleFullscreen(); }}
        >
          {fullscreen ? <FullScreenMinimize16Regular /> : <FullScreenMaximize16Regular />}
        </button>
        <button className="close" aria-label="Close" onClick={() => win?.close()}><Dismiss16Regular /></button>
      </div>
    </div>
  );
}
