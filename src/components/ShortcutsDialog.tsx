import { useEffect, useState } from "react";
import {
  Dialog, DialogSurface, DialogBody, DialogTitle, DialogContent, DialogActions, Button, Input,
} from "@fluentui/react-components";
import { Add16Regular, Dismiss12Regular, ArrowCounterclockwise16Regular, Search16Regular } from "@fluentui/react-icons";
import { ACTIONS, comboOf, defaultKeys, pretty } from "../keymap";
import type { ActionId, Overrides } from "../keymap";

interface Props {
  open: boolean;
  overrides: Overrides;
  commander: boolean;
  onSave: (o: Overrides) => void;
  onClose: () => void;
}

/** Change any keyboard shortcut: click +, press the keys. */
export function ShortcutsDialog({ open, overrides, commander, onSave, onClose }: Props) {
  const [keys, setKeys] = useState<Record<string, string[]>>({});
  const [recording, setRecording] = useState<ActionId | null>(null);
  const [note, setNote] = useState("");
  const [q, setQ] = useState("");

  useEffect(() => {
    if (!open) return;
    setKeys(Object.fromEntries(ACTIONS.map((a) => [a.id, overrides[a.id] ?? defaultKeys(a.id, commander)])));
    setRecording(null); setNote(""); setQ("");
  }, [open]);

  // While recording, the next key press becomes the shortcut (Escape cancels).
  useEffect(() => {
    if (!recording) return;
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault(); e.stopPropagation();
      if (e.key === "Escape" && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) { setRecording(null); return; }
      const combos = comboOf(e);
      if (!combos.length) return; // only a modifier so far
      const combo = combos[combos.length - 1]; // prefer "Mod+..." so Ctrl and ⌘ both work
      const lower = combo.toLowerCase();
      // Taken by another action: it moves here.
      const taken = ACTIONS.filter((a) => a.id !== recording && (keys[a.id] ?? []).some((k) => k.toLowerCase() === lower));
      setKeys((old) => {
        const next = { ...old };
        for (const a of taken) next[a.id] = next[a.id].filter((k) => k.toLowerCase() !== lower);
        if (!next[recording].some((k) => k.toLowerCase() === lower)) next[recording] = [...next[recording], combo];
        return next;
      });
      setNote(taken.length ? `${pretty(combo)} was used by “${taken.map((a) => a.label).join("”, “")}”; it now does “${ACTIONS.find((a) => a.id === recording)!.label}”.` : "");
      setRecording(null);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [recording, keys]);

  const save = () => {
    // Store only what differs from the defaults.
    const o: Overrides = {};
    for (const a of ACTIONS) {
      const k = keys[a.id] ?? [];
      const d = defaultKeys(a.id, commander);
      if (k.join("|") !== d.join("|")) o[a.id] = k;
    }
    onSave(o);
  };

  const needle = q.trim().toLowerCase();
  const rows = ACTIONS.filter((a) => !needle || a.label.toLowerCase().includes(needle) || (keys[a.id] ?? []).some((k) => pretty(k).toLowerCase().includes(needle)));

  return (
    <Dialog open={open} onOpenChange={(_, d) => !d.open && !recording && onClose()}>
      <DialogSurface style={{ maxWidth: 680, width: "92vw" }}>
        <DialogBody>
          <DialogTitle>Keyboard shortcuts</DialogTitle>
          <DialogContent>
            <div className="keys-tools">
              <Input size="small" contentBefore={<Search16Regular />} placeholder="Find an action or key" value={q} onChange={(_, d) => setQ(d.value)} style={{ width: 240 }} />
              <span className="keys-hint">Ctrl shortcuts also work with ⌘.</span>
            </div>
            {note && <div className="keys-note">{note}</div>}
            <div className="keys-list">
              {rows.map((a) => {
                const k = keys[a.id] ?? [];
                const changed = k.join("|") !== defaultKeys(a.id, commander).join("|");
                return (
                  <div key={a.id} className={"keys-row" + (recording === a.id ? " recording" : "")}>
                    <span className="keys-label">{a.label}</span>
                    <span className="keys-chips">
                      {k.map((c) => (
                        <span key={c} className="key-chip">
                          {pretty(c)}
                          <button title="Remove" onClick={() => setKeys((o) => ({ ...o, [a.id]: o[a.id].filter((x) => x !== c) }))}><Dismiss12Regular /></button>
                        </span>
                      ))}
                      {recording === a.id
                        ? <span className="key-chip waiting">Press keys… (Esc to cancel)</span>
                        : <Button size="small" appearance="subtle" icon={<Add16Regular />} title="Add a shortcut" onClick={() => { setNote(""); setRecording(a.id); }} />}
                    </span>
                    {changed && (
                      <Button size="small" appearance="subtle" icon={<ArrowCounterclockwise16Regular />} title="Back to the default"
                        onClick={() => setKeys((o) => ({ ...o, [a.id]: defaultKeys(a.id, commander) }))} />
                    )}
                  </div>
                );
              })}
            </div>
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setKeys(Object.fromEntries(ACTIONS.map((a) => [a.id, defaultKeys(a.id, commander)])))}>Reset all</Button>
            <Button onClick={onClose}>Cancel</Button>
            <Button appearance="primary" onClick={save}>Save</Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}
