// Automatic updates from GitHub Releases (Tauri updater plugin).
//
// Pane checks shortly after it opens, then every few hours, and when it's brought back after an hour or more. With "Update automatically"
// on, a new version downloads and installs in the background and the update window offers to
// restart. With it off, the update window says a new version is available and what's new.
import { useCallback, useEffect, useRef, useState } from "react";
import { getVersion } from "@tauri-apps/api/app";
import { check } from "@tauri-apps/plugin-updater";
import type { Update } from "@tauri-apps/plugin-updater";
import { relaunch } from "@tauri-apps/plugin-process";
import { inTauri, isMainWindow } from "./api";

const AUTO_KEY = "pane.autoUpdate";
const SKIP_KEY = "pane.skipVersion";
const FIRST_CHECK_MS = 5_000;
const CHECK_EVERY_MS = 6 * 60 * 60 * 1000;
/** Bringing Pane back (it hides instead of quitting) checks again if the last check is this old. */
const RECHECK_ON_SHOW_MS = 60 * 60 * 1000;

/** What the update window knows about the new version. */
export interface UpdateInfo {
  version: string;
  current: string;
  /** Release notes, as written on GitHub. */
  notes: string;
  date: string | null;
}

export type UpdateState =
  | { kind: "idle" }
  | { kind: "checking" }
  | { kind: "latest"; current: string }
  | { kind: "available"; info: UpdateInfo }
  | { kind: "downloading"; info: UpdateInfo; percent: number | null }
  | { kind: "ready"; info: UpdateInfo }
  | { kind: "error"; message: string };

const loadSkip = () => { try { return localStorage.getItem(SKIP_KEY) ?? ""; } catch { return ""; } };

export function useUpdater() {
  const [state, setState] = useState<UpdateState>({ kind: "idle" });
  /** The window is showing; background downloads stay quiet until they're ready. */
  const [open, setOpen] = useState(false);
  const [auto, setAutoState] = useState(() => {
    try { return localStorage.getItem(AUTO_KEY) !== "0"; } catch { return true; }
  });
  const update = useRef<Update | null>(null);
  const info = useRef<UpdateInfo | null>(null);
  const busy = useRef(false);
  const lastCheck = useRef(0);
  const autoRef = useRef(auto);
  autoRef.current = auto;

  const install = useCallback(async () => {
    const u = update.current, i = info.current;
    if (!u || !i || busy.current) return;
    busy.current = true;
    let total = 0, done = 0;
    setState({ kind: "downloading", info: i, percent: null });
    try {
      await u.downloadAndInstall((ev) => {
        if (ev.event === "Started") total = ev.data.contentLength ?? 0;
        else if (ev.event === "Progress") {
          done += ev.data.chunkLength;
          setState({ kind: "downloading", info: i, percent: total ? Math.min(100, Math.round((done / total) * 100)) : null });
        }
      });
      setState({ kind: "ready", info: i });
      setOpen(true);
    } catch (e) {
      setState({ kind: "error", message: `Couldn't install the update. ${String(e)}` });
      setOpen(true);
    } finally {
      busy.current = false;
    }
  }, []);

  /** `quiet`: automatic checks say nothing when there's no update or the check fails. */
  const checkNow = useCallback(async (quiet = false) => {
    if (!inTauri) {
      if (!quiet) { setState({ kind: "latest", current: "preview" }); setOpen(true); }
      return;
    }
    if (busy.current) { if (!quiet) setOpen(true); return; }
    lastCheck.current = Date.now();
    if (!quiet) { setState({ kind: "checking" }); setOpen(true); }
    try {
      const u = await check();
      if (!u) {
        if (!quiet) setState({ kind: "latest", current: await getVersion() });
        return;
      }
      // "Skip this version" only quiets the automatic checks.
      if (quiet && u.version === loadSkip()) return;
      update.current = u;
      info.current = { version: u.version, current: u.currentVersion, notes: u.body ?? "", date: u.date ?? null };
      if (autoRef.current && quiet) {
        await install(); // opens the window when it's ready to restart
      } else {
        setState({ kind: "available", info: info.current });
        setOpen(true);
      }
    } catch (e) {
      if (!quiet) setState({ kind: "error", message: explainUpdateError(String(e)) });
    }
  }, [install]);

  useEffect(() => {
    // Only the first window checks on its own; any window can still check from the menu.
    if (!inTauri || !isMainWindow) return;
    const first = window.setTimeout(() => checkNow(true), FIRST_CHECK_MS);
    const every = window.setInterval(() => checkNow(true), CHECK_EVERY_MS);
    // macOS may pause timers while the window is hidden, so check when Pane is shown again too.
    const onShow = () => {
      if (document.visibilityState === "visible" && lastCheck.current && Date.now() - lastCheck.current > RECHECK_ON_SHOW_MS) checkNow(true);
    };
    window.addEventListener("focus", onShow);
    document.addEventListener("visibilitychange", onShow);
    return () => {
      window.clearTimeout(first); window.clearInterval(every);
      window.removeEventListener("focus", onShow);
      document.removeEventListener("visibilitychange", onShow);
    };
  }, [checkNow]);

  const setAuto = (v: boolean) => {
    setAutoState(v);
    try { localStorage.setItem(AUTO_KEY, v ? "1" : "0"); } catch { /* ignore */ }
  };

  return {
    state,
    open,
    auto,
    setAuto,
    checkNow: () => checkNow(false),
    install,
    restart: () => relaunch(),
    /** Close the window. A download carries on in the background. */
    close: () => { setOpen(false); if (state.kind !== "downloading") setState({ kind: "idle" }); },
    skip: (version: string) => {
      try { localStorage.setItem(SKIP_KEY, version); } catch { /* ignore */ }
      setOpen(false);
      setState({ kind: "idle" });
    },
  };
}

/** Turns the updater's technical errors into something a person can act on. */
export function explainUpdateError(raw: string): string {
  const where = "github.com/sachinth19/pane";
  if (/valid release JSON|404|Not Found/i.test(raw)) {
    return `Pane couldn't find the update information on GitHub (${where}). Either the newest release is still being built (try again in a few minutes), or the repository is private: updates can only be downloaded from a public repository.`;
  }
  if (/network|dns|connect|timed out|offline|resolve/i.test(raw)) {
    return "Pane couldn't reach GitHub to check for updates. Check your internet connection and try again.";
  }
  if (/signature/i.test(raw)) {
    return "An update was found, but its signature didn't match, so it wasn't installed. This protects you from tampered downloads.";
  }
  return `Couldn't check for updates. ${raw}`;
}
