// Automatic updates from GitHub Releases (Tauri updater plugin).
//
// Pane checks shortly after it opens and then every few hours. With "Update automatically"
// on, a new version downloads and installs in the background and Pane offers to restart.
// With it off, Pane just says a new version is available.
import { useCallback, useEffect, useRef, useState } from "react";
import { getVersion } from "@tauri-apps/api/app";
import { check } from "@tauri-apps/plugin-updater";
import type { Update } from "@tauri-apps/plugin-updater";
import { relaunch } from "@tauri-apps/plugin-process";
import { inTauri } from "./api";

const AUTO_KEY = "pane.autoUpdate";
const FIRST_CHECK_MS = 5_000;
const CHECK_EVERY_MS = 6 * 60 * 60 * 1000;

export type UpdateState =
  | { kind: "idle" }
  | { kind: "checking" }
  | { kind: "latest"; current: string }
  | { kind: "available"; version: string }
  | { kind: "downloading"; version: string; percent: number | null }
  | { kind: "ready"; version: string }
  | { kind: "error"; message: string };

export function useUpdater() {
  const [state, setState] = useState<UpdateState>({ kind: "idle" });
  const [auto, setAutoState] = useState(() => {
    try { return localStorage.getItem(AUTO_KEY) !== "0"; } catch { return true; }
  });
  const update = useRef<Update | null>(null);
  const busy = useRef(false);
  const autoRef = useRef(auto);
  autoRef.current = auto;

  const install = useCallback(async () => {
    const u = update.current;
    if (!u || busy.current) return;
    busy.current = true;
    let total = 0, done = 0;
    setState({ kind: "downloading", version: u.version, percent: null });
    try {
      await u.downloadAndInstall((ev) => {
        if (ev.event === "Started") total = ev.data.contentLength ?? 0;
        else if (ev.event === "Progress") {
          done += ev.data.chunkLength;
          setState({ kind: "downloading", version: u.version, percent: total ? Math.min(100, Math.round((done / total) * 100)) : null });
        }
      });
      setState({ kind: "ready", version: u.version });
    } catch (e) {
      setState({ kind: "error", message: `Couldn't install the update. ${String(e)}` });
    } finally {
      busy.current = false;
    }
  }, []);

  /** `quiet`: automatic checks say nothing when there's no update or the check fails. */
  const checkNow = useCallback(async (quiet = false) => {
    if (!inTauri || busy.current) return;
    if (!quiet) setState({ kind: "checking" });
    try {
      const u = await check();
      if (!u) {
        if (!quiet) setState({ kind: "latest", current: await getVersion() });
        return;
      }
      update.current = u;
      if (autoRef.current) await install();
      else setState({ kind: "available", version: u.version });
    } catch (e) {
      if (!quiet) setState({ kind: "error", message: `Couldn't check for updates. ${String(e)}` });
    }
  }, [install]);

  useEffect(() => {
    if (!inTauri) return;
    const first = window.setTimeout(() => checkNow(true), FIRST_CHECK_MS);
    const every = window.setInterval(() => checkNow(true), CHECK_EVERY_MS);
    return () => { window.clearTimeout(first); window.clearInterval(every); };
  }, [checkNow]);

  const setAuto = (v: boolean) => {
    setAutoState(v);
    try { localStorage.setItem(AUTO_KEY, v ? "1" : "0"); } catch { /* ignore */ }
    if (v && state.kind === "available") install();
  };

  return {
    state,
    auto,
    setAuto,
    checkNow: () => checkNow(false),
    install,
    restart: () => relaunch(),
    dismiss: () => setState({ kind: "idle" }),
  };
}
