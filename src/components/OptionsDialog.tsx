import ActionsEditor from "./ActionsEditor";
import { useEffect, useRef, useState } from "react";
import {
  Dialog, DialogSurface, DialogBody, DialogTitle, DialogContent, DialogActions, Button, Checkbox, Select, Label, Slider,
} from "@fluentui/react-components";
import { getVersion } from "@tauri-apps/api/app";
import { enable as enableLogin, disable as disableLogin, isEnabled as loginEnabled } from "@tauri-apps/plugin-autostart";
import { api, inTauri } from "../api";
import type { Settings } from "../settings";
import type { ViewMode } from "../types";
import { VIEW_ORDER, VIEW_LABELS } from "../types";
import { ShortcutsDialog } from "./ShortcutsDialog";

interface Props {
  open: boolean;
  settings: Settings;
  onChange: (patch: Partial<Settings>) => void;
  autoUpdate: boolean;
  onAutoUpdate: (v: boolean) => void;
  onCheckUpdates: () => void;
  onClose: () => void;
  onError: (msg: string) => void;
}

/** Pane's options, like Windows' Folder Options. */
export function OptionsDialog(p: Props) {
  const [version, setVersion] = useState("");
  const [ds, setDs] = useState<{ network: boolean; usb: boolean } | null>(null);
  const [dsChanged, setDsChanged] = useState(false);
  const [atLogin, setAtLogin] = useState(false);
  const [finderMenu, setFinderMenu] = useState(false);
  const [keysOpen, setKeysOpen] = useState(false);
  const keysBtn = useRef<HTMLButtonElement>(null);
  // Back in Options, keyboard focus returns to the button (so Escape still closes Options).
  const closeKeys = () => { setKeysOpen(false); window.setTimeout(() => keysBtn.current?.focus(), 0); };

  useEffect(() => {
    if (!p.open) return;
    setDsChanged(false);
    if (inTauri) getVersion().then(setVersion).catch(() => {});
    api.dsStoreSettings().then(setDs).catch(() => setDs(null));
    if (inTauri) loginEnabled().then(setAtLogin).catch(() => {});
    api.finderActionsInstalled().then(setFinderMenu).catch(() => {});
  }, [p.open]);

  const setDsStore = async (next: { network: boolean; usb: boolean }) => {
    setDs(next);
    try { await api.setDsStore(next.network, next.usb); setDsChanged(true); }
    catch (e) { p.onError(String(e)); api.dsStoreSettings().then(setDs).catch(() => {}); }
  };

  const s = p.settings;
  return (
    <Dialog open={p.open} onOpenChange={(_, d) => { if (!d.open) p.onClose(); }}>
      <DialogSurface style={{ maxWidth: 520 }}>
        <DialogBody>
          <DialogTitle>Options</DialogTitle>
          <DialogContent className="options">
            <h3>Appearance</h3>
            <div className="options-row">
              <Label htmlFor="opt-theme">Colours:</Label>
              <Select id="opt-theme" value={s.theme} onChange={(_, d) => p.onChange({ theme: d.value as Settings["theme"] })}>
                <option value="system">Match macOS</option>
                <option value="light">Light</option>
                <option value="dark">Dark</option>
                <option value="black">Black</option>
              </Select>
            </div>
            <Checkbox checked={s.glass} onChange={(_, d) => p.onChange({ glass: !!d.checked })}
              label="Glass: see your desktop, blurred, through Pane" />
            {s.glass && (
              <div className="options-row">
                <Label htmlFor="opt-blur">Behind Pane:</Label>
                <Select id="opt-blur" value={s.glassBlur ?? "frosted"} onChange={(_, d) => p.onChange({ glassBlur: d.value as Settings["glassBlur"] })}>
                  <option value="frosted">Frosted (desktop blurred)</option>
                  <option value="clear">Clear (no blur)</option>
                </Select>
              </div>
            )}
            {s.glass && (
              <div className="options-row">
                <Label htmlFor="opt-glass">See-through</Label>
                <Slider id="opt-glass" min={10} max={90} step={5} value={Math.round(s.glassAlpha * 100)}
                  onChange={(_, d) => p.onChange({ glassAlpha: d.value / 100 })} style={{ flex: 1 }} />
                <Label htmlFor="opt-glass">Solid</Label>
              </div>
            )}

            <h3>Keyboard</h3>
            <Checkbox checked={s.commanderKeys} onChange={(_, d) => p.onChange({ commanderKeys: !!d.checked, shortcuts: {} })}
              label="Commander keys, like Total Commander and Double Commander: F3 view, F4 edit, F5 copy and F6 move to the other side of split view, F7 new folder, F8 delete" />
            <div className="options-row">
              <Button ref={keysBtn} size="small" onClick={() => setKeysOpen(true)}>Customise shortcuts…</Button>
              {Object.keys(s.shortcuts ?? {}).length > 0 && <span className="options-hint">{Object.keys(s.shortcuts).length} changed</span>}
            </div>
            <ShortcutsDialog open={keysOpen} overrides={s.shortcuts ?? {}} commander={s.commanderKeys}
              onSave={(o) => { p.onChange({ shortcuts: o }); closeKeys(); }} onClose={closeKeys} />

            <h3>Opening Pane</h3>
            <div className="options-row">
              <Label htmlFor="opt-key">Shortcut to bring up Pane from any app:</Label>
              <Select id="opt-key" value={s.globalShortcut} onChange={(_, d) => p.onChange({ globalShortcut: d.value })}>
                <option value="">None</option>
                <option value="Alt+E">⌥E</option>
                <option value="Control+Alt+E">⌃⌥E</option>
                <option value="Super+Alt+E">⌘⌥E</option>
                <option value="CommandOrControl+Shift+E">⌘⇧E</option>
              </Select>
            </div>
            <Checkbox checked={s.keepRunning} onChange={(_, d) => p.onChange({ keepRunning: !!d.checked })}
              label="Keep Pane running when its window is closed, so the shortcut opens it instantly" />
            <Checkbox checked={atLogin} onChange={async (_, d) => {
              const on = !!d.checked;
              try { if (on) await enableLogin(); else await disableLogin(); setAtLogin(on); }
              catch (e) { p.onError(`Couldn't change that. ${String(e)}`); }
            }} label="Open Pane in the background when you log in" />
            <Checkbox checked={finderMenu} onChange={async (_, d) => {
              const on = !!d.checked;
              try { await api.setFinderActions(on); setFinderMenu(on); }
              catch (e) { p.onError(`Couldn't change Finder's menu. ${String(e)}`); }
            }} label="Add Pane to Finder's right-click menu (Quick Actions: Open, Compress, Extract and Encrypt with Pane)" />
            {finderMenu && <small className="muted options-note">In Finder, right-click any file or folder and look under Quick Actions. If they don't show yet, open System Settings → Keyboard → Keyboard Shortcuts → Services and switch them on.</small>}

            <h3>General</h3>
            <Checkbox checked={s.reopenTabs} onChange={(_, d) => p.onChange({ reopenTabs: !!d.checked })} label="Reopen my tabs when Pane starts" />
            <Checkbox checked={s.searchSkipJunk} onChange={(_, d) => p.onChange({ searchSkipJunk: !!d.checked })}
              label="Search skips node_modules, .git, caches and build folders" />
            <Checkbox checked={s.folderSizes} onChange={(_, d) => p.onChange({ folderSizes: !!d.checked })} label="Show folder sizes in Details view" />
            <Checkbox checked={s.uninstallOnDelete} onChange={(_, d) => p.onChange({ uninstallOnDelete: !!d.checked })}
              label="When I delete an app, also find the files it left behind" />
            <Checkbox checked={s.viewPerFolder} onChange={(_, d) => p.onChange({ viewPerFolder: !!d.checked })}
              label="Remember a different view for each folder" />
            <div className="options-row">
              <Label htmlFor="opt-view">{s.viewPerFolder ? "View for folders you haven't changed:" : "View for every folder:"}</Label>
              <Select id="opt-view" value={s.defaultView} onChange={(_, d) => p.onChange({ defaultView: d.value as ViewMode })}>
                {VIEW_ORDER.map((v) => <option key={v} value={v}>{VIEW_LABELS[v]}</option>)}
              </Select>
            </div>

            <h3>Updates</h3>
            <Checkbox checked={p.autoUpdate} onChange={(_, d) => p.onAutoUpdate(!!d.checked)}
              label="Download and install updates automatically" />
            <div className="options-row">
              <Button size="small" onClick={p.onCheckUpdates}>Check for updates now</Button>
              {version && <span className="muted">You have Pane {version}</span>}
            </div>

            <h3>Custom actions</h3>
            <p className="options-note">Your own commands, under <b>Actions</b> when you right-click files or folders.</p>
            <ActionsEditor actions={s.actions} onChange={(actions) => p.onChange({ actions })} />

            <h3>USB and network drives</h3>
            <p className="options-note">
              Finder leaves hidden <code>.DS_Store</code> files in every folder it opens, which shows up as clutter on Windows PCs.
            </p>
            {ds ? (
              <>
                <Checkbox checked={ds.network} onChange={(_, d) => setDsStore({ ...ds, network: !!d.checked })} label="Don't create .DS_Store files on network drives" />
                <Checkbox checked={ds.usb} onChange={(_, d) => setDsStore({ ...ds, usb: !!d.checked })} label="Don't create .DS_Store files on USB drives" />
                {dsChanged && <p className="options-note">Changed. Finder starts following this after you log out and back in.</p>}
              </>
            ) : <p className="options-note">This setting isn't available here.</p>}
            <p className="options-note">To clean up a drive that already has them, right-click the drive and choose <b>Remove Mac clutter files</b>.</p>
          </DialogContent>
          <DialogActions><Button appearance="primary" onClick={p.onClose}>Done</Button></DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}
