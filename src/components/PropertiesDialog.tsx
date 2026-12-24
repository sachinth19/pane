import { useEffect, useRef, useState } from "react";
import {
  Dialog, DialogSurface, DialogBody, DialogContent, DialogActions, Button, Checkbox, Spinner, Tab, TabList,
} from "@fluentui/react-components";
import { Checkmark16Regular, Copy16Regular, FolderOpen16Regular, Dismiss20Regular } from "@fluentui/react-icons";
import { api, inTauri, onPropsSize } from "../api";
import type { AppInfo, Entry, ItemInfo, MediaInfo, SizeProgress } from "../api";
import { FileIcon } from "../fileIcons";
import { Thumb } from "./Thumb";
import { dateTime, sizeHuman, typeLabel } from "../format";

interface Props {
  /** The items to describe, or null when closed. */
  paths: string[] | null;
  onClose: () => void;
  /** Renames, records undo and refreshes. Returns the new path. */
  onRename: (path: string, name: string) => Promise<string>;
  onReveal: (path: string) => void;
  onChooseApp: (path: string) => void;
  onChanged: () => void;
}

const TAG_COLORS = ["#8a8a8a", "#a0a0a0", "#3bb54a", "#9b59d0", "#3d8bff", "#f5c518", "#e5484d", "#f08a24"];
const extOf = (name: string) => (name.includes(".") ? name.split(".").pop()!.toLowerCase() : "");
const plural = (n: number, one: string) => `${n.toLocaleString()} ${one}${n === 1 ? "" : "s"}`;
let jobId = 1;

function duration(s: number) {
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = Math.round(s % 60);
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}` : `${m}:${String(sec).padStart(2, "0")}`;
}

function permsText(mode: string) {
  const who = (s: string) => (s[0] === "r" ? (s[1] === "w" ? "Read and write" : "Read only") : s[1] === "w" ? "Write only" : "No access");
  return { you: who(mode.slice(0, 3)), group: who(mode.slice(3, 6)), everyone: who(mode.slice(6, 9)) };
}

/** Windows 11-style Properties window: General and Details tabs, live folder size, working attributes. */
export function PropertiesDialog({ paths, onClose, onRename, onReveal, onChooseApp, onChanged }: Props) {
  const open = paths != null && paths.length > 0;
  return (
    <Dialog open={open} onOpenChange={(_, d) => { if (!d.open) onClose(); }}>
      <DialogSurface className="props-surface">
        {open && <PropsBody paths={paths!} onClose={onClose} onRename={onRename} onReveal={onReveal} onChooseApp={onChooseApp} onChanged={onChanged} />}
      </DialogSurface>
    </Dialog>
  );
}

function PropsBody({ paths, onClose, onRename, onReveal, onChooseApp, onChanged }: Props & { paths: string[] }) {
  const multi = paths.length > 1;
  const [info, setInfo] = useState<ItemInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [size, setSize] = useState<SizeProgress | null>(null);
  const [tab, setTab] = useState<"general" | "details">("general");
  const [name, setName] = useState("");
  const [app, setApp] = useState<AppInfo | null | undefined>(undefined);
  const [media, setMedia] = useState<MediaInfo | null>(null);
  const [copied, setCopied] = useState(false);
  const [path, setPath] = useState(paths[0]);
  const nameRef = useRef<HTMLInputElement>(null);

  // facts about the (first) item
  useEffect(() => {
    let on = true;
    setInfo(null); setError(null);
    api.itemInfo(path).then((i) => { if (on) { setInfo(i); setName(i.name); } }).catch((e) => on && setError(String(e)));
    return () => { on = false; };
  }, [path]);

  // size, counted in the background; stopped when the window closes
  const key = multi ? paths.join("\n") : path;
  useEffect(() => {
    const id = jobId++;
    let on = true;
    setSize(null);
    const un = onPropsSize((p) => { if (on && p.id === id) setSize(p); });
    un.then(() => api.propsSize(multi ? paths : [path], id)).catch(() => {});
    return () => { on = false; un.then((f) => f()); api.propsCancel().catch(() => {}); };
  }, [key]);

  // default app and picture/video details, for single files
  const isFile = !!info && (!info.is_dir || info.is_package) && !multi;
  const ext = info ? extOf(info.name) : "";
  useEffect(() => {
    setApp(undefined); setMedia(null);
    if (!info || multi || info.is_dir) return;
    let on = true;
    api.appsForFile(info.path).then((a) => on && setApp(a.find((x) => x.is_default) ?? null)).catch(() => on && setApp(null));
    api.mediaInfo([info.path]).then((m) => { const v = m[info.path]; if (on && v && (v.width || v.duration)) setMedia(v); }).catch(() => {});
    return () => { on = false; };
  }, [info?.path]);

  const commitName = async () => {
    if (!info || multi) return;
    const n = name.trim();
    if (!n || n === info.name) { setName(info.name); return; }
    try { const np = await onRename(info.path, n); setPath(np); }
    catch (e) { setError(String(e)); setName(info.name); }
  };

  const toggle = async (attr: "readonly" | "hidden" | "locked", on: boolean) => {
    if (!info) return;
    try { await api.setAttribute(info.path, attr, on); setInfo({ ...info, [attr]: on }); onChanged(); }
    catch (e) { setError(String(e)); }
  };

  const copyPath = () => {
    navigator.clipboard?.writeText(multi ? paths.join("\n") : path).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1200); }).catch(() => {});
  };

  const entry: Entry | null = info && {
    name: info.name, path: info.path, is_dir: info.is_dir, size: info.size, modified: info.modified, created: info.created,
    extension: ext, hidden: info.hidden, readonly: info.readonly, tags: info.tags,
  };
  const exts = new Set(paths.map((p) => extOf(p.split("/").pop() ?? "")));
  const title = multi ? `${paths.length} items` : info?.name ?? "";
  const kind = multi
    ? exts.size === 1 && [...exts][0] ? `All ${typeLabel(false, [...exts][0])}s` : "Multiple types"
    : info ? (info.is_symlink ? "Shortcut to " : "") + typeLabel(info.is_dir, ext) : "";
  const parent = multi ? (paths.every((p) => p.slice(0, p.lastIndexOf("/")) === paths[0].slice(0, paths[0].lastIndexOf("/"))) ? paths[0].slice(0, paths[0].lastIndexOf("/")) : "Various folders") : info?.parent ?? "";
  const counting = !size || !size.done;
  const showContains = multi || info?.is_dir;
  const perms = info ? permsText(info.mode) : null;

  return (
    <DialogBody className="props2">
      <div className="props-top">
        <div className="props-art">
          {multi ? (
            <div className="props-stack">
              {paths.slice(0, 3).reverse().map((p, i) => (
                <span key={p} style={{ transform: `translate(${(2 - i) * 7 - 7}px, ${(2 - i) * -5 + 5}px) rotate(${(2 - i) * 5 - 5}deg)` }}>
                  <FileIcon isDir={!extOf(p.split("/").pop() ?? "")} ext={extOf(p.split("/").pop() ?? "")} size={44} path={p} />
                </span>
              ))}
            </div>
          ) : entry ? <Thumb entry={entry} size={76} iconSize={56} /> : <div className="props-ph" />}
        </div>
        <div className="props-title">
          {multi || !info ? <div className="props-name2">{title}</div> : (
            <input
              ref={nameRef} className="props-input" value={name} spellCheck={false} aria-label="Name"
              onChange={(e) => setName(e.target.value)}
              onBlur={commitName}
              onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); nameRef.current?.blur(); } if (e.key === "Escape" && name !== info.name) { e.stopPropagation(); setName(info.name); } }}
            />
          )}
          <div className="props-kind">{kind}{info?.version ? ` · Version ${info.version}` : ""}</div>
        </div>
        <Button appearance="subtle" icon={<Dismiss20Regular />} aria-label="Close" className="props-x" onClick={onClose} />
      </div>

      {!multi && (
        <TabList size="small" selectedValue={tab} onTabSelect={(_, d) => setTab(d.value as "general" | "details")} className="props-tabs">
          <Tab value="general">General</Tab>
          <Tab value="details">Details</Tab>
        </TabList>
      )}

      <DialogContent className="props-scroll">
        {error && <div className="props-error">{error}</div>}
        {!info && !multi && !error ? <Spinner size="small" label="Reading…" /> : tab === "general" || multi ? (
          <>
            <section className="props-card">
              <Row label="Location">
                <span className="props-path" title={parent}>{"\u200E" + parent + "\u200E"}</span>
                <span className="props-tools">
                  <Button size="small" appearance="subtle" icon={copied ? <Checkmark16Regular /> : <Copy16Regular />} title={copied ? "Copied" : "Copy path"} aria-label="Copy path" onClick={copyPath} />
                  {!multi && <Button size="small" appearance="subtle" icon={<FolderOpen16Regular />} title="Show in a new tab" aria-label="Show in a new tab" onClick={() => { onReveal(path); onClose(); }} />}
                </span>
              </Row>
              {isFile && info && !info.is_package && (
                <Row label="Opens with">
                  {app === undefined ? <span className="muted">…</span> : app ? (
                    <span className="props-app"><FileIcon isDir ext="app" size={18} path={app.path} />{app.name}</span>
                  ) : <span className="muted">No app chosen</span>}
                  {inTauri && <Button size="small" className="props-change" onClick={() => { onChooseApp(path); onClose(); }}>Change…</Button>}
                </Row>
              )}
            </section>

            <section className="props-card">
              <Row label="Size">
                <span className={counting ? "props-live" : ""}>{size ? sizeHuman(size.size) : "…"}</span>
                {size && size.size >= 1024 && <span className="muted"> ({size.size.toLocaleString()} bytes)</span>}
                {counting && <Spinner size="extra-tiny" className="props-spin" />}
              </Row>
              <Row label="On disk"><span>{size ? sizeHuman(size.on_disk) : "…"}</span></Row>
              {showContains && <Row label="Contains"><span>{size ? `${plural(size.files, "file")}, ${plural(size.folders, "folder")}` : "…"}</span></Row>}
              {media?.width && media.height && <Row label="Dimensions"><span>{media.width} × {media.height} pixels</span></Row>}
              {media?.duration ? <Row label="Length"><span>{duration(media.duration)}</span></Row> : null}
            </section>

            {!multi && info && (
              <section className="props-card">
                <Row label="Created"><span>{dateTime(info.created)}</span></Row>
                <Row label="Modified"><span>{dateTime(info.modified)}</span></Row>
                <Row label="Opened"><span>{dateTime(info.accessed)}</span></Row>
              </section>
            )}

            {!multi && info && (info.tags.length > 0 || info.where_from.length > 0) && (
              <section className="props-card">
                {info.tags.length > 0 && (
                  <Row label="Tags">
                    <span className="props-tags">{info.tags.map((t) => <span key={t.name} className="props-tag"><i style={{ background: TAG_COLORS[t.color] ?? TAG_COLORS[0] }} />{t.name}</span>)}</span>
                  </Row>
                )}
                {info.where_from.length > 0 && (
                  <Row label="Downloaded from">
                    <span className="props-path" title={info.where_from.join("\n")}>{hostOf(info.where_from[info.where_from.length > 1 ? 1 : 0])}</span>
                  </Row>
                )}
              </section>
            )}

            {!multi && info && (
              <section className="props-attrs">
                <Checkbox label="Read-only" checked={info.readonly} onChange={(_, d) => toggle("readonly", !!d.checked)} />
                <span title={info.dot_hidden ? "Names starting with a dot are always hidden" : "Hide from normal view"}>
                  <Checkbox label="Hidden" checked={info.hidden} disabled={info.dot_hidden} onChange={(_, d) => toggle("hidden", !!d.checked)} />
                </span>
                <span title="Locked items can't be changed, moved or deleted until unlocked">
                  <Checkbox label="Locked" checked={info.locked} onChange={(_, d) => toggle("locked", !!d.checked)} />
                </span>
              </section>
            )}
          </>
        ) : info && perms && (
          <>
            <section className="props-card">
              <Row label="Full path"><span className="props-path wrap" title={info.path}>{info.path}</span></Row>
              {info.link_target && <Row label="Points to"><span className="props-path wrap">{info.link_target}</span></Row>}
              <Row label="Type"><span>{typeLabel(info.is_dir, ext)}{ext && !info.is_dir ? ` (.${ext})` : ""}</span></Row>
              {info.version && <Row label="Version"><span>{info.version}</span></Row>}
            </section>
            <section className="props-card">
              <Row label="Owner"><span>{info.owner}</span></Row>
              <Row label="Group"><span>{info.group}</span></Row>
              <Row label="Permissions"><span className="mono">{info.mode}</span></Row>
            </section>
            <section className="props-card props-perm">
              <div><b>{info.owner}</b><span>{perms.you}</span></div>
              <div><b>{info.group}</b><span>{perms.group}</span></div>
              <div><b>Everyone</b><span>{perms.everyone}</span></div>
            </section>
            {info.where_from.length > 0 && (
              <section className="props-card">
                {info.where_from.map((u, i) => <Row key={u} label={i === 0 ? "Downloaded from" : ""}><span className="props-path wrap">{u}</span></Row>)}
              </section>
            )}
          </>
        )}
      </DialogContent>
      <DialogActions>
        <Button appearance="primary" onClick={onClose}>OK</Button>
      </DialogActions>
    </DialogBody>
  );
}

function hostOf(url: string) {
  try { return new URL(url).host || url; } catch { return url; }
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return <div className="props-row"><span className="props-label">{label}</span><span className="props-value">{children}</span></div>;
}
