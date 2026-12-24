import { useEffect, useMemo, useState } from "react";
import {
  Dialog, DialogSurface, DialogBody, DialogTitle, DialogContent, DialogActions, Button, Input, Checkbox,
  TabList, Tab, Select, Label, SpinButton,
} from "@fluentui/react-components";
import type { Entry } from "../api";

type Mode = "replace" | "add" | "number" | "case" | "pattern";
type CaseMode = "lower" | "upper" | "title" | "sentence";

interface Props {
  items: Entry[] | null;
  onClose: () => void;
  /** (current path, new name) for each item whose name changes. */
  onApply: (pairs: [string, string][]) => void;
}

const splitExt = (e: Entry) => {
  const dot = e.is_dir ? -1 : e.name.lastIndexOf(".");
  return dot > 0 ? [e.name.slice(0, dot), e.name.slice(dot)] : [e.name, ""];
};
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const parentName = (path: string) => { const parts = path.split("/"); return parts[parts.length - 2] ?? ""; };
const pad = (n: number, w: number) => String(n).padStart(w, "0");

/**
 * Double Commander-style rename pattern: [N] name, [N2-5] characters 2 to 5 of the name, [N3] the
 * first 3, [E] extension, [C] counter (or [C:3] with 3 digits), [D] date modified (2026-12-24),
 * [T] time modified (1405), [P] parent folder name. Anything else is kept as typed.
 */
export function applyPattern(pattern: string, e: Entry, index: number, start: number, digits: number): string {
  const [stem, ext] = splitExt(e);
  const d = e.modified ? new Date(e.modified) : null;
  return pattern.replace(/\[(N|E|C|D|T|P)(?::?(\d+))?(?:-(\d+))?\]/g, (_m, tag: string, a?: string, b?: string) => {
    switch (tag) {
      case "N": {
        if (!a) return stem;
        const from = b ? Number(a) - 1 : 0;
        const to = b ? Number(b) : Number(a);
        return stem.slice(Math.max(0, from), Math.max(0, to));
      }
      case "E": return ext.replace(/^\./, "");
      case "C": return pad(start + index, a ? Number(a) : digits);
      case "D": return d ? `${d.getFullYear()}-${pad(d.getMonth() + 1, 2)}-${pad(d.getDate(), 2)}` : "";
      case "T": return d ? `${pad(d.getHours(), 2)}${pad(d.getMinutes(), 2)}` : "";
      case "P": return parentName(e.path);
      default: return "";
    }
  });
}

/** Rename many items at once, with a live preview of every new name. */
export function BatchRenameDialog({ items, onClose, onApply }: Props) {
  const [mode, setMode] = useState<Mode>("replace");
  const [find, setFind] = useState("");
  const [repl, setRepl] = useState("");
  const [matchCase, setMatchCase] = useState(false);
  const [regex, setRegex] = useState(false);
  const [prefix, setPrefix] = useState("");
  const [suffix, setSuffix] = useState("");
  const [base, setBase] = useState("");
  const [start, setStart] = useState(1);
  const [digits, setDigits] = useState(2);
  const [caseMode, setCaseMode] = useState<CaseMode>("title");
  const [withExt, setWithExt] = useState(false);
  const [pattern, setPattern] = useState("[N]");

  useEffect(() => {
    if (!items) return;
    setFind(""); setRepl(""); setPrefix(""); setSuffix(""); setStart(1); setPattern("[N].[E]");
    setBase(items[0] ? splitExt(items[0])[0].replace(/[\s_-]*\d+$/, "") : "");
    setDigits(Math.max(2, String(items.length).length));
  }, [items]);

  const preview = useMemo(() => {
    if (!items) return [];
    let re: RegExp | null = null;
    let reError = false;
    if (mode === "replace" && find) {
      try { re = new RegExp(regex ? find : escapeRe(find), matchCase ? "g" : "gi"); } catch { reError = true; }
    }
    const out = items.map((e, i) => {
      const [stem, ext] = splitExt(e);
      let part = withExt ? e.name : stem;
      const keep = withExt ? "" : ext;
      switch (mode) {
        case "replace": if (re) part = part.replace(re, repl); break;
        case "add": part = prefix + part + suffix; break;
        case "pattern": {
          // The pattern writes the whole name; [E] puts the extension back where you want it.
          const full = applyPattern(pattern, e, i, start, digits);
          return { e, name: full.replace(/\.$/, "").trim() };
        }
        case "number": part = `${base}${base && !/[\s_-]$/.test(base) ? " " : ""}${String(start + i).padStart(digits, "0")}`; break;
        case "case":
          part = caseMode === "lower" ? part.toLowerCase()
            : caseMode === "upper" ? part.toUpperCase()
            : caseMode === "title" ? part.toLowerCase().replace(/(^|[\s_\-(])(\p{L})/gu, (_, a, b) => a + b.toUpperCase())
            : part.charAt(0).toUpperCase() + part.slice(1).toLowerCase();
          break;
      }
      return { e, name: (part + keep).trim() };
    });
    // Problems: empty, invalid characters, or two items ending up with the same name.
    // (only within the same folder: in flat view items can come from many subfolders)
    const keyOf = (o: { e: Entry; name: string }) => o.e.path.slice(0, o.e.path.lastIndexOf("/") + 1).toLowerCase() + o.name.toLowerCase();
    const count = new Map<string, number>();
    out.forEach((o) => count.set(keyOf(o), (count.get(keyOf(o)) ?? 0) + 1));
    return out.map((o) => ({
      ...o,
      problem: reError ? "Invalid pattern"
        : !o.name ? "Empty name"
        : /[/:]/.test(o.name) ? "Can't contain / or :"
        : (count.get(keyOf(o)) ?? 0) > 1 ? "Duplicate name" : null,
    }));
  }, [items, mode, find, repl, matchCase, regex, prefix, suffix, base, start, digits, caseMode, withExt, pattern]);

  if (!items) return null;
  const changes = preview.filter((p) => p.name !== p.e.name);
  const blocked = preview.some((p) => p.problem);

  return (
    <Dialog open onOpenChange={(_, d) => { if (!d.open) onClose(); }}>
      <DialogSurface style={{ maxWidth: 720 }}>
        <DialogBody>
          <DialogTitle>Rename {items.length} items</DialogTitle>
          <DialogContent>
            <TabList selectedValue={mode} onTabSelect={(_, d) => setMode(d.value as Mode)} size="small">
              <Tab value="replace">Replace text</Tab>
              <Tab value="add">Add text</Tab>
              <Tab value="number">Number</Tab>
              <Tab value="case">Change case</Tab>
              <Tab value="pattern">Pattern</Tab>
            </TabList>
            <div className="rename-fields">
              {mode === "replace" && (
                <>
                  <Label>Find<Input value={find} onChange={(_, d) => setFind(d.value)} autoFocus /></Label>
                  <Label>Replace with<Input value={repl} onChange={(_, d) => setRepl(d.value)} /></Label>
                  <Checkbox checked={matchCase} onChange={(_, d) => setMatchCase(!!d.checked)} label="Match case" />
                  <Checkbox checked={regex} onChange={(_, d) => setRegex(!!d.checked)} label="Use a pattern (regular expression)" />
                </>
              )}
              {mode === "add" && (
                <>
                  <Label>Add before the name<Input value={prefix} onChange={(_, d) => setPrefix(d.value)} autoFocus /></Label>
                  <Label>Add after the name<Input value={suffix} onChange={(_, d) => setSuffix(d.value)} /></Label>
                </>
              )}
              {mode === "number" && (
                <>
                  <Label>Name<Input value={base} onChange={(_, d) => setBase(d.value)} autoFocus /></Label>
                  <Label>Start at<SpinButton value={start} min={0} onChange={(_, d) => setStart(Number(d.value ?? d.displayValue) || 0)} /></Label>
                  <Label>Digits<Select value={String(digits)} onChange={(_, d) => setDigits(Number(d.value))}>
                    {[1, 2, 3, 4].map((n) => <option key={n} value={n}>{n} ({String(1).padStart(n, "0")})</option>)}
                  </Select></Label>
                </>
              )}
              {mode === "case" && (
                <Label>Change to<Select value={caseMode} onChange={(_, d) => setCaseMode(d.value as CaseMode)}>
                  <option value="lower">lowercase</option>
                  <option value="upper">UPPERCASE</option>
                  <option value="title">Title Case</option>
                  <option value="sentence">Sentence case</option>
                </Select></Label>
              )}
              {mode === "pattern" && (
                <>
                  <Label>Pattern<Input value={pattern} onChange={(_, d) => setPattern(d.value)} autoFocus style={{ fontFamily: "ui-monospace, Menlo, monospace" }} /></Label>
                  <div className="rename-tokens">
                    {[["[N]", "name"], ["[N1-4]", "letters 1–4"], ["[E]", "extension"], ["[C]", "counter"], ["[D]", "date"], ["[T]", "time"], ["[P]", "folder"]].map(([t, what]) => (
                      <button key={t} className="rename-token" title={`Insert ${t} (${what})`} onClick={() => setPattern((x) => x + t)}><code>{t}</code> {what}</button>
                    ))}
                  </div>
                  <Label>Counter starts at<SpinButton value={start} min={0} onChange={(_, d) => setStart(Number(d.value ?? d.displayValue) || 0)} /></Label>
                  <Label>Digits<Select value={String(digits)} onChange={(_, d) => setDigits(Number(d.value))}>
                    {[1, 2, 3, 4].map((n) => <option key={n} value={n}>{n} ({String(1).padStart(n, "0")})</option>)}
                  </Select></Label>
                </>
              )}
              {items.some((x) => x.path.slice(0, x.path.lastIndexOf("/")) !== items[0].path.slice(0, items[0].path.lastIndexOf("/"))) && (
                <div className="muted rename-note">Items from several folders: each keeps its own folder.</div>
              )}
              {mode !== "number" && mode !== "pattern" && <Checkbox checked={withExt} onChange={(_, d) => setWithExt(!!d.checked)} label="Include file extensions" />}
            </div>
            <div className="rename-preview">
              <div className="rename-row head"><span>Current name</span><span>New name</span></div>
              {preview.map((p) => (
                <div key={p.e.path} className={"rename-row" + (p.problem ? " bad" : p.name !== p.e.name ? " changed" : "")}>
                  <span title={p.e.name}>{p.e.name}</span>
                  <span title={p.problem ?? p.name}>{p.name}{p.problem ? ` — ${p.problem}` : ""}</span>
                </div>
              ))}
            </div>
          </DialogContent>
          <DialogActions>
            <span className="muted rename-count">{changes.length} of {items.length} will change</span>
            <Button appearance="primary" disabled={blocked || changes.length === 0}
              onClick={() => onApply(changes.map((c) => [c.e.path, c.name]))}>Rename</Button>
            <Button onClick={onClose}>Cancel</Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}
