import { useState } from "react";
import { Button, Input, Select, Checkbox } from "@fluentui/react-components";
import { Add16Regular, Delete16Regular } from "@fluentui/react-icons";
import type { CustomAction } from "../settings";

/** Starting points people can add with one click and then change. */
export const ACTION_EXAMPLES: Omit<CustomAction, "id">[] = [
  { name: "Open in Preview", command: "open -a Preview %F", appliesTo: "files", extensions: "png, jpg, jpeg, heic, pdf", output: false },
  { name: "Make it executable", command: "chmod +x %F", appliesTo: "files", extensions: "sh, command, py", output: false },
  { name: "Count lines", command: "wc -l %F", appliesTo: "files", extensions: "", output: true },
  { name: "Git status", command: "git -C %f status --short --branch", appliesTo: "folders", extensions: "", output: true },
  { name: "Convert to MP3", command: "ffmpeg -n -i %f \"${1:r}.mp3\"", appliesTo: "files", extensions: "wav, m4a, flac, aiff", output: false },
];

const newId = () => Math.random().toString(36).slice(2, 10);

/** Whether an action shows for the right-clicked items. */
export function actionFits(a: CustomAction, items: { is_dir: boolean; extension: string }[]): boolean {
  if (!items.length || !a.command.trim()) return false;
  const exts = a.extensions.split(/[\s,]+/).map((x) => x.replace(/^\./, "").toLowerCase()).filter(Boolean);
  return items.every((e) =>
    e.is_dir ? a.appliesTo !== "files" : a.appliesTo !== "folders" && (!exts.length || exts.includes(e.extension.toLowerCase())));
}

export default function ActionsEditor(p: { actions: CustomAction[]; onChange: (a: CustomAction[]) => void }) {
  const [open, setOpen] = useState<string | null>(null);
  const set = (id: string, patch: Partial<CustomAction>) => p.onChange(p.actions.map((a) => (a.id === id ? { ...a, ...patch } : a)));
  return (
    <div className="actions-editor">
      {p.actions.map((a) => (
        <div key={a.id} className={"action-item" + (open === a.id ? " open" : "")}>
          <div className="action-row" onClick={() => setOpen(open === a.id ? null : a.id)}>
            <b>{a.name || "Untitled action"}</b>
            <code>{a.command}</code>
            <button className="icon-btn" title="Remove" onClick={(e) => { e.stopPropagation(); p.onChange(p.actions.filter((x) => x.id !== a.id)); }}><Delete16Regular /></button>
          </div>
          {open === a.id && (
            <div className="action-form">
              <label>Name<Input size="small" value={a.name} onChange={(_, d) => set(a.id, { name: d.value })} /></label>
              <label>Command<Input size="small" className="mono" value={a.command} onChange={(_, d) => set(a.id, { command: d.value })} /></label>
              <div className="action-pair">
                <label>Shows for
                  <Select size="small" value={a.appliesTo} onChange={(_, d) => set(a.id, { appliesTo: d.value as CustomAction["appliesTo"] })}>
                    <option value="files">Files</option><option value="folders">Folders</option><option value="both">Files and folders</option>
                  </Select>
                </label>
                <label>Only these extensions<Input size="small" placeholder="any" disabled={a.appliesTo === "folders"} value={a.extensions} onChange={(_, d) => set(a.id, { extensions: d.value })} /></label>
              </div>
              <Checkbox checked={a.output} onChange={(_, d) => set(a.id, { output: !!d.checked })} label="Show what the command prints" />
            </div>
          )}
        </div>
      ))}
      <div className="options-row">
        <Button size="small" icon={<Add16Regular />} onClick={() => { const id = newId(); p.onChange([...p.actions, { id, name: "", command: "", appliesTo: "files", extensions: "", output: false }]); setOpen(id); }}>New action</Button>
        <Select size="small" value="" onChange={(_, d) => { const ex = ACTION_EXAMPLES[Number(d.value)]; if (ex) { const id = newId(); p.onChange([...p.actions, { ...ex, id }]); setOpen(id); } }}>
          <option value="">Add an example…</option>
          {ACTION_EXAMPLES.map((x, i) => <option key={x.name} value={i}>{x.name}</option>)}
        </Select>
      </div>
      <p className="options-note">
        Commands run in zsh, in the folder you're in. <code>%F</code> is every selected item, <code>%f</code> runs once per item,
        <code>%n</code> is the item's name and <code>%d</code> the folder. Names are passed safely, so spaces and odd characters are fine.
      </p>
    </div>
  );
}
