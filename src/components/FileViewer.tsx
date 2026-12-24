import { useEffect, useRef, useState } from "react";
import {
  Dialog, DialogSurface, DialogBody, DialogTitle, DialogContent, DialogActions, Button, Checkbox, Tab, TabList, Spinner,
} from "@fluentui/react-components";
import { basicSetup } from "codemirror";
import { EditorView, keymap } from "@codemirror/view";
import { Compartment, EditorState } from "@codemirror/state";
import { LanguageDescription } from "@codemirror/language";
import { languages } from "@codemirror/language-data";
import { oneDark } from "@codemirror/theme-one-dark";
import { api } from "../api";
import { baseName, sizeHuman } from "../format";

export type ViewerJob = { path: string; mode: "view" | "edit" };

interface Props {
  job: ViewerJob | null;
  onClose: () => void;
  /** After a save, so the list can refresh. */
  onSaved: (path: string) => void;
  /** Ask the person (Pane's confirm window). */
  confirm: (title: string, message: string, ok: string) => Promise<boolean>;
}

const isDark = () => document.documentElement.dataset.theme === "dark";

/** F3 viewer and F4 editor: text with line numbers and colours, or a hex view for other files. */
export function FileViewer({ job, onClose, onSaved, confirm }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const comp = useRef({ lang: new Compartment(), wrap: new Compartment(), edit: new Compartment(), theme: new Compartment() });
  const [mode, setMode] = useState<"view" | "edit">("view");
  const [tab, setTab] = useState<"text" | "hex">("text");
  const [text, setText] = useState<string | null>(null);
  const [modified, setModified] = useState(0);
  const [size, setSize] = useState(0);
  const [problem, setProblem] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [wrap, setWrap] = useState(false);
  const [cursor, setCursor] = useState("1:1");
  const [saving, setSaving] = useState(false);
  const [note, setNote] = useState("");
  const saveRef = useRef<() => void>(() => {});

  // Load the file.
  useEffect(() => {
    if (!job) return;
    setMode(job.mode); setText(null); setProblem(null); setDirty(false); setNote(""); setTab("text");
    api.readForEdit(job.path)
      .then((f) => { setText(f.text); setModified(f.modified); setSize(f.size); })
      .catch((e) => {
        const msg = String(e);
        // Not text: show it in hex (and say why it can't be edited).
        setProblem(msg.replace(/^__\w+__\s*/, ""));
        setTab("hex");
      });
  }, [job]);

  // Build the editor once the text is in.
  useEffect(() => {
    if (!job || text === null || tab !== "text" || !host.current) return;
    const c = comp.current;
    const state = EditorState.create({
      doc: text,
      extensions: [
        basicSetup,
        c.lang.of([]),
        c.wrap.of(wrap ? EditorView.lineWrapping : []),
        c.edit.of([EditorView.editable.of(mode === "edit"), EditorState.readOnly.of(mode !== "edit")]),
        c.theme.of(isDark() ? oneDark : []),
        keymap.of([{ key: "Mod-s", preventDefault: true, run: () => { saveRef.current(); return true; } }]),
        EditorView.updateListener.of((u) => {
          if (u.docChanged) setDirty(true);
          if (u.selectionSet || u.docChanged) {
            const pos = u.state.selection.main.head;
            const line = u.state.doc.lineAt(pos);
            setCursor(`${line.number}:${pos - line.from + 1}`);
          }
        }),
        EditorView.theme({ "&": { height: "100%", fontSize: "13px" }, ".cm-scroller": { fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace" } }),
      ],
    });
    const v = new EditorView({ state, parent: host.current });
    view.current = v;
    // Colours for the language, loaded on demand from the file name.
    const desc = LanguageDescription.matchFilename(languages, baseName(job.path));
    if (desc) desc.load().then((support) => { if (view.current === v) v.dispatch({ effects: c.lang.reconfigure(support) }); }).catch(() => {});
    if (mode === "edit") v.focus();
    return () => { v.destroy(); if (view.current === v) view.current = null; };
  }, [job, text, tab]);

  // Switch between viewing and editing, and wrapping, without rebuilding.
  useEffect(() => {
    const v = view.current;
    if (!v) return;
    v.dispatch({ effects: [
      comp.current.edit.reconfigure([EditorView.editable.of(mode === "edit"), EditorState.readOnly.of(mode !== "edit")]),
      comp.current.wrap.reconfigure(wrap ? EditorView.lineWrapping : []),
    ] });
    if (mode === "edit") v.focus();
  }, [mode, wrap]);

  const save = async (force = false) => {
    const v = view.current;
    if (!job || !v || saving) return;
    setSaving(true);
    try {
      const m = await api.writeText(job.path, v.state.doc.toString(), force ? null : modified);
      setModified(m); setDirty(false); setNote("Saved"); onSaved(job.path);
      window.setTimeout(() => setNote(""), 1500);
    } catch (e) {
      const msg = String(e);
      if (msg.includes("__changed__")) {
        const overwrite = await confirm("The file changed on disk", "Something else changed this file since you opened it. Save your version over it, or cancel and keep the other version?", "Save mine");
        setSaving(false);
        if (overwrite) return save(true);
        return;
      }
      setNote("Couldn't save: " + msg);
    }
    setSaving(false);
  };
  saveRef.current = () => { void save(); };

  const close = async () => {
    if (dirty && !(await confirm("Close without saving?", "Your changes to this file haven't been saved.", "Close without saving"))) return;
    onClose();
  };

  if (!job) return null;
  return (
    <Dialog open onOpenChange={(_, d) => { if (!d.open) void close(); }}>
      <DialogSurface className="viewer-surface">
        <DialogBody className="viewer-body">
          <DialogTitle>
            {baseName(job.path)}{dirty ? " •" : ""}
            <span className="viewer-meta">{size ? sizeHuman(size) : ""}</span>
          </DialogTitle>
          <DialogContent className="viewer-content">
            <div className="viewer-tools">
              <TabList selectedValue={tab} onTabSelect={(_, d) => setTab(d.value as "text" | "hex")} size="small">
                <Tab value="text" disabled={text === null && !!problem}>Text</Tab>
                <Tab value="hex">Hex</Tab>
              </TabList>
              {tab === "text" && text !== null && <Checkbox checked={wrap} onChange={(_, d) => setWrap(!!d.checked)} label="Wrap lines" />}
              <span className="viewer-spacer" />
              {tab === "text" && text !== null && <span className="viewer-meta">Line {cursor.replace(":", ", column ")} · Ctrl+F to find</span>}
            </div>
            {problem && tab === "hex" && <div className="viewer-note">{problem}</div>}
            {tab === "text" && text === null && !problem && <div className="viewer-note"><Spinner size="tiny" /> Opening…</div>}
            {tab === "text" && <div ref={host} className="viewer-editor" />}
            {tab === "hex" && <HexView path={job.path} />}
          </DialogContent>
          <DialogActions>
            {note && <span className={"viewer-saved" + (note.startsWith("Couldn't") ? " bad" : "")}>{note}</span>}
            {text !== null && tab === "text" && (mode === "view"
              ? <Button onClick={() => setMode("edit")}>Edit (F4)</Button>
              : <Button appearance="primary" disabled={!dirty || saving} onClick={() => void save()}>{saving ? "Saving…" : "Save (Ctrl+S)"}</Button>)}
            <Button onClick={() => void close()}>Close</Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}

/** 16 bytes a row: offset, hex, and the printable characters. */
function HexView({ path }: { path: string }) {
  const [bytes, setBytes] = useState<Uint8Array>(new Uint8Array());
  const [size, setSize] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const CHUNK = 64 * 1024;
  const load = (offset: number) => api.readBytes(path, offset, CHUNK)
    .then((r) => {
      const add = Uint8Array.from(atob(r.data), (c) => c.charCodeAt(0));
      setSize(r.size);
      setBytes((old) => { const n = new Uint8Array(old.length + add.length); n.set(old); n.set(add, old.length); return n; });
    })
    .catch((e) => setError(String(e)));
  useEffect(() => { setBytes(new Uint8Array()); setError(null); void load(0); }, [path]);

  const rows: string[] = [];
  for (let i = 0; i < bytes.length; i += 16) {
    const slice = bytes.subarray(i, i + 16);
    const hex = Array.from(slice, (b) => b.toString(16).padStart(2, "0")).join(" ").padEnd(47, " ");
    const ascii = Array.from(slice, (b) => (b >= 32 && b < 127 ? String.fromCharCode(b) : "·")).join("");
    rows.push(`${i.toString(16).padStart(8, "0")}  ${hex.slice(0, 23)}  ${hex.slice(24)}  ${ascii}`);
  }
  return (
    <div className="hex-view">
      {error && <div className="viewer-note">{error}</div>}
      <pre>{rows.join("\n")}</pre>
      {bytes.length < size && <Button size="small" onClick={() => void load(bytes.length)}>Show more ({sizeHuman(size - bytes.length)} left)</Button>}
    </div>
  );
}
