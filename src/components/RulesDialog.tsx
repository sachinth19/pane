import { useEffect, useMemo, useState } from "react";
import {
  Dialog, DialogSurface, DialogBody, DialogTitle, DialogContent, DialogActions, Button, Input, Select, Switch, Field, Spinner,
} from "@fluentui/react-components";
import { Add16Regular, Delete16Regular, Dismiss16Regular, Play16Regular, FolderOpen16Regular } from "@fluentui/react-icons";
import { api } from "../api";
import type { Rule, RuleCond, RuleAction, RuleHit } from "../api";
import { baseName } from "../format";

interface Props {
  open: boolean;
  rules: Rule[];
  onChange: (rules: Rule[]) => void;
  /** The folder open in Pane, offered as a quick pick. */
  currentFolder: string | null;
  home: string;
  onRunNow: (rules: Rule[]) => void;
  onClose: () => void;
}

const TAG_COLORS = ["Grey", "Grey", "Green", "Purple", "Blue", "Yellow", "Red", "Orange"];
const COND_LABELS: Record<RuleCond["type"], string> = {
  kind: "Kind is",
  ext: "Extension is",
  name_contains: "Name contains",
  older_than: "Not changed for more than",
  larger_than: "Larger than",
  smaller_than: "Smaller than",
};
const newId = () => Math.random().toString(36).slice(2, 10);

function blankCond(type: RuleCond["type"]): RuleCond {
  switch (type) {
    case "kind": return { type, kind: "document" };
    case "ext": return { type, values: ["pdf"] };
    case "name_contains": return { type, text: "" };
    case "older_than": return { type, days: 30, created: false };
    case "larger_than": return { type, mb: 100 };
    case "smaller_than": return { type, mb: 1 };
  }
}

/** Ready-made rules, off until switched on, so they never act by surprise. */
export function sampleRules(home: string): Rule[] {
  return [
    { id: newId(), name: "PDFs from Downloads to Documents", enabled: false, folder: `${home}/Downloads`, match_all: true,
      conditions: [{ type: "ext", values: ["pdf"] }, { type: "older_than", days: 1, created: false }], action: { type: "move", to: `${home}/Documents` } },
    { id: newId(), name: "Old installers to the Trash", enabled: false, folder: `${home}/Downloads`, match_all: true,
      conditions: [{ type: "kind", kind: "installer" }, { type: "older_than", days: 30, created: false }], action: { type: "trash" } },
    { id: newId(), name: "Screenshots off the Desktop", enabled: false, folder: `${home}/Desktop`, match_all: true,
      conditions: [{ type: "name_contains", text: "Screenshot" }, { type: "kind", kind: "image" }], action: { type: "move", to: `${home}/Pictures` } },
  ];
}

/** Folder rules: for a folder, items matching the conditions get an action. Runs while Pane is open. */
export function RulesDialog({ open, rules, onChange, currentFolder, home, onRunNow, onClose }: Props) {
  const [sel, setSel] = useState<string | null>(null);
  const [preview, setPreview] = useState<RuleHit[] | null>(null);
  const rule = rules.find((r) => r.id === sel) ?? rules[0] ?? null;

  useEffect(() => { if (open && !sel && rules[0]) setSel(rules[0].id); }, [open]);

  const update = (patch: Partial<Rule>) => rule && onChange(rules.map((r) => (r.id === rule.id ? { ...r, ...patch } : r)));
  const setCond = (i: number, c: RuleCond) => rule && update({ conditions: rule.conditions.map((x, k) => (k === i ? c : x)) });

  // live preview: what the selected rule would do right now
  const key = useMemo(() => JSON.stringify(rule), [rule]);
  useEffect(() => {
    if (!open || !rule) { setPreview(null); return; }
    let on = true;
    setPreview(null);
    const t = window.setTimeout(() => api.rulePreview({ ...rule, enabled: true }).then((h) => on && setPreview(h)).catch(() => on && setPreview([])), 250);
    return () => { on = false; window.clearTimeout(t); };
  }, [key, open]);

  const add = () => {
    const r: Rule = { id: newId(), name: "New rule", enabled: false, folder: currentFolder ?? `${home}/Downloads`, match_all: true,
      conditions: [blankCond("kind")], action: { type: "move", to: `${home}/Documents` } };
    onChange([...rules, r]);
    setSel(r.id);
  };
  const remove = () => {
    if (!rule) return;
    const rest = rules.filter((r) => r.id !== rule.id);
    onChange(rest);
    setSel(rest[0]?.id ?? null);
  };
  const needsFolder = rule && (rule.action.type === "move" || rule.action.type === "copy");
  const valid = !!rule && rule.folder.trim() !== "" && rule.conditions.length > 0 && (!needsFolder || ("to" in rule.action && rule.action.to.trim() !== ""));

  return (
    <Dialog open={open} onOpenChange={(_, d) => { if (!d.open) onClose(); }}>
      <DialogSurface className="rules-surface">
        <DialogBody>
          <DialogTitle>Folder rules</DialogTitle>
          <DialogContent className="rules">
            <div className="rules-list">
              {rules.map((r) => (
                <button key={r.id} className={"rules-item" + (rule?.id === r.id ? " on" : "")} onClick={() => setSel(r.id)}>
                  <span className={"rules-dot" + (r.enabled ? " live" : "")} />
                  <span className="rules-item-text"><b>{r.name || "Untitled"}</b><small>{baseName(r.folder)}</small></span>
                </button>
              ))}
              <div className="rules-list-actions">
                <Button size="small" icon={<Add16Regular />} onClick={add}>New rule</Button>
                {rules.length === 0 && <Button size="small" appearance="subtle" onClick={() => { const s = sampleRules(home); onChange(s); setSel(s[0].id); }}>Add examples</Button>}
              </div>
            </div>
            {!rule ? (
              <div className="rules-empty">
                <p>Rules tidy folders for you while Pane is open. For example: move PDFs from Downloads to Documents, or put old installers in the Trash.</p>
                <p className="muted">Start with <b>New rule</b>, or <b>Add examples</b> to see a few ready-made rules (they start switched off).</p>
              </div>
            ) : (
              <div className="rules-edit">
                <div className="rules-row">
                  <Field label="Name" style={{ flex: 1 }}><Input value={rule.name} onChange={(_, d) => update({ name: d.value })} /></Field>
                  <Switch checked={rule.enabled} disabled={!valid} label={rule.enabled ? "On" : "Off"} onChange={(_, d) => update({ enabled: d.checked })} />
                </div>
                <Field label="In this folder">
                  <div className="rules-row">
                    <Input style={{ flex: 1 }} value={rule.folder} onChange={(_, d) => update({ folder: d.value })} />
                    {currentFolder && <Button size="small" icon={<FolderOpen16Regular />} title={currentFolder} onClick={() => update({ folder: currentFolder })}>Current folder</Button>}
                  </div>
                </Field>
                <div className="rules-section">
                  If
                  <Select size="small" value={rule.match_all ? "all" : "any"} onChange={(_, d) => update({ match_all: d.value === "all" })}>
                    <option value="all">all</option><option value="any">any</option>
                  </Select>
                  of these are true:
                </div>
                {rule.conditions.map((c, i) => (
                  <div className="rules-row cond" key={i}>
                    <Select size="small" value={c.type} onChange={(_, d) => setCond(i, blankCond(d.value as RuleCond["type"]))}>
                      {(Object.keys(COND_LABELS) as RuleCond["type"][]).map((t) => <option key={t} value={t}>{COND_LABELS[t]}</option>)}
                    </Select>
                    <CondValue c={c} onChange={(nc) => setCond(i, nc)} />
                    <Button size="small" appearance="subtle" icon={<Dismiss16Regular />} aria-label="Remove condition" disabled={rule.conditions.length === 1}
                      onClick={() => update({ conditions: rule.conditions.filter((_, k) => k !== i) })} />
                  </div>
                ))}
                <div><Button size="small" appearance="subtle" icon={<Add16Regular />} onClick={() => update({ conditions: [...rule.conditions, blankCond("ext")] })}>Add condition</Button></div>
                <div className="rules-section">Then:</div>
                <ActionEditor a={rule.action} onChange={(action) => update({ action })} currentFolder={currentFolder} />
                <div className="rules-preview">
                  <div className="rules-preview-head">
                    {preview == null ? <Spinner size="extra-tiny" label="Checking…" /> : preview.length === 0
                      ? "Right now nothing in this folder matches."
                      : `Right now this would affect ${preview.length === 500 ? "500+" : preview.length} item${preview.length === 1 ? "" : "s"}:`}
                  </div>
                  {preview && preview.length > 0 && (
                    <ul>
                      {preview.slice(0, 30).map((h) => <li key={h.path} title={h.path}><span>{baseName(h.path)}</span><small>{h.target ? `→ ${baseName(h.target)}` : h.what}</small></li>)}
                      {preview.length > 30 && <li className="muted">…and {preview.length - 30} more</li>}
                    </ul>
                  )}
                </div>
                <small className="muted">Rules run every few minutes while Pane is open, on items directly in the folder (not in subfolders). Files still downloading, hidden files and anything changed in the last few seconds are skipped. Every change appears in the Activity log.</small>
              </div>
            )}
          </DialogContent>
          <DialogActions>
            {rule && <Button appearance="subtle" icon={<Delete16Regular />} onClick={remove}>Delete rule</Button>}
            {rule && <Button icon={<Play16Regular />} disabled={!valid || !preview?.length} onClick={() => onRunNow([{ ...rule, enabled: true }])}>Run now</Button>}
            <Button appearance="primary" onClick={onClose}>Done</Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}

function CondValue({ c, onChange }: { c: RuleCond; onChange: (c: RuleCond) => void }) {
  switch (c.type) {
    case "kind":
      return (
        <Select size="small" value={c.kind} onChange={(_, d) => onChange({ ...c, kind: d.value as typeof c.kind })}>
          <option value="document">Document</option><option value="image">Picture</option><option value="video">Video</option>
          <option value="audio">Music or audio</option><option value="archive">Archive</option><option value="installer">Installer (.dmg, .pkg)</option>
          <option value="folder">Folder</option>
        </Select>
      );
    case "ext":
      return <Input size="small" className="grow" value={c.values.join(", ")} placeholder="pdf, docx" onChange={(_, d) => onChange({ ...c, values: d.value.split(/[,\s]+/).filter(Boolean) })} />;
    case "name_contains":
      return <Input size="small" className="grow" value={c.text} placeholder="text in the name" onChange={(_, d) => onChange({ ...c, text: d.value })} />;
    case "older_than":
      return (
        <span className="rules-inline">
          <Input size="small" type="number" min={0} value={String(c.days)} onChange={(_, d) => onChange({ ...c, days: Math.max(0, Number(d.value) || 0) })} style={{ width: 80 }} />
          days
        </span>
      );
    case "larger_than": case "smaller_than":
      return (
        <span className="rules-inline">
          <Input size="small" type="number" min={0} value={String(c.mb)} onChange={(_, d) => onChange({ ...c, mb: Math.max(0, Number(d.value) || 0) })} style={{ width: 80 }} />
          MB
        </span>
      );
  }
}

function ActionEditor({ a, onChange, currentFolder }: { a: RuleAction; onChange: (a: RuleAction) => void; currentFolder: string | null }) {
  const set = (type: RuleAction["type"]) => {
    const to = "to" in a ? a.to : "";
    onChange(type === "move" || type === "copy" ? { type, to } : type === "tag" ? { type, tag: { name: "Red", color: 6 } } : { type } as RuleAction);
  };
  return (
    <div className="rules-row cond">
      <Select size="small" value={a.type} onChange={(_, d) => set(d.value as RuleAction["type"])}>
        <option value="move">Move to folder</option>
        <option value="copy">Copy to folder</option>
        <option value="tag">Add a tag</option>
        <option value="date_prefix">Add the date to the name</option>
        <option value="trash">Move to the Trash</option>
      </Select>
      {(a.type === "move" || a.type === "copy") && (
        <>
          <Input size="small" className="grow" value={a.to} placeholder="/Users/you/Documents" onChange={(_, d) => onChange({ ...a, to: d.value })} />
          {currentFolder && <Button size="small" onClick={() => onChange({ ...a, to: currentFolder })}>Current folder</Button>}
        </>
      )}
      {a.type === "tag" && (
        <>
          <Input size="small" className="grow" value={a.tag.name} onChange={(_, d) => onChange({ ...a, tag: { ...a.tag, name: d.value } })} />
          <Select size="small" value={String(a.tag.color)} onChange={(_, d) => onChange({ ...a, tag: { ...a.tag, color: Number(d.value) } })}>
            {TAG_COLORS.map((n, i) => i === 0 ? null : <option key={i} value={i}>{n}</option>)}
          </Select>
        </>
      )}
    </div>
  );
}
