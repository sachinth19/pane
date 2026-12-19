import React, { useEffect, useState } from "react";
import ReactDOM from "react-dom/client";
import { FluentProvider, webLightTheme, webDarkTheme } from "@fluentui/react-components";
import { getCurrentWindow, Effect, EffectState } from "@tauri-apps/api/window";
import App from "./App";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { inTauri } from "./api";
import { loadSettings, SETTINGS_EVENT } from "./settings";
import type { Settings } from "./settings";
import "./styles.css";

/** Puts the macOS frosted-glass material behind the window, or takes it away. */
async function applyWindowLook(theme: Settings["theme"], glass: boolean, blur: Settings["glassBlur"]) {
  if (!inTauri) return;
  const w = getCurrentWindow();
  try {
    // A fixed theme also makes the glass material light or dark to match.
    await w.setTheme(theme === "system" ? null : theme === "light" ? "light" : "dark");
    // The sidebar material is one of the clearest frosted ones macOS has; "clear" uses none,
    // so the desktop shows straight through the tinted panels.
    // Black uses the darker, smoky HUD material instead.
    const material = theme === "black" ? Effect.HudWindow : Effect.Sidebar;
    if (glass && blur === "frosted") await w.setEffects({ effects: [material], state: EffectState.Active, radius: 10 });
    else await w.clearEffects();
  } catch (e) {
    console.error("window look", e);
  }
}

/** Light / dark (following macOS unless set in Options) and the optional glass look. */
function Root() {
  const mq = window.matchMedia("(prefers-color-scheme: dark)");
  const [systemDark, setSystemDark] = useState(mq.matches);
  const [s, setS] = useState<Settings>(loadSettings);
  useEffect(() => {
    const on = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    const onSettings = (e: Event) => setS((e as CustomEvent<Settings>).detail);
    mq.addEventListener("change", on);
    window.addEventListener(SETTINGS_EVENT, onSettings);
    return () => { mq.removeEventListener("change", on); window.removeEventListener(SETTINGS_EVENT, onSettings); };
  }, []);
  const dark = s.theme === "dark" || s.theme === "black" || (s.theme === "system" && systemDark);
  useEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = dark ? "dark" : "light";
    if (s.glass) root.dataset.glass = "1"; else delete root.dataset.glass;
    if (s.theme === "black") root.dataset.tint = "black"; else delete root.dataset.tint;
    root.style.setProperty("--glass", String(Math.min(0.95, Math.max(0.1, s.glassAlpha))));
  }, [dark, s.glass, s.glassAlpha, s.theme]);
  useEffect(() => { applyWindowLook(s.theme, s.glass, s.glassBlur ?? "frosted"); }, [s.theme, s.glass, s.glassBlur]);
  return (
    <FluentProvider theme={dark ? webDarkTheme : webLightTheme} className="provider">
      <ErrorBoundary><App /></ErrorBoundary>
    </FluentProvider>
  );
}

// Block the browser's own right-click menu everywhere; the app shows its own.
window.addEventListener("contextmenu", (e) => {
  const t = e.target as HTMLElement;
  if (t.tagName !== "INPUT") e.preventDefault();
});

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <Root />
  </React.StrictMode>,
);
