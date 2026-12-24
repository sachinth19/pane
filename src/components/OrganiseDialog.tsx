import { useEffect, useMemo, useState } from "react";
import {
  Dialog, DialogSurface, DialogBody, DialogTitle, DialogContent, DialogActions, Button, Checkbox, TabList, Tab,
} from "@fluentui/react-components";
import type { Entry } from "../api";
import { baseName, sizeHuman } from "../format";

interface Props {
  folder: string | null;
  entries: Entry[];
  onClose: () => void;
  /** Move each group's files into its folder (created inside the current folder). */
  onOrganise: (groups: { folder: string; paths: string[] }[]) => void;
}

const KINDS: [string, string][] = [
  ["Images", "jpg jpeg png gif heic heif webp tiff tif bmp svg raw cr2 nef arw dng psd ico"],
  ["Videos", "mp4 mov mkv avi webm m4v wmv flv"],
  ["Music", "mp3 wav m4a flac aac ogg aiff wma"],
  ["PDFs", "pdf"],
  ["Documents", "doc docx pages odt rtf txt md tex epub mobi"],
  ["Spreadsheets", "xls xlsx csv tsv numbers ods"],
  ["Presentations", "ppt pptx key odp"],
  ["Archives", "zip rar 7z tar gz tgz bz2 xz"],
  ["Installers", "dmg pkg mpkg iso exe msi"],
  ["Code", "js ts tsx jsx py rs go java c cpp h swift rb php html css json yaml yml toml sh ipynb r do sql"],
  ["Data", "dta sav rds rdata parquet feather h5 mat sqlite db"],
  ["Fonts", "ttf otf woff woff2"],
];
const KIND_OF = new Map<string, string>();
KINDS.forEach(([k, exts]) => exts.split(" ").forEach((e) => KIND_OF.set(e, k)));

const monthName = (ms: number) => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`; };

/** One click to tidy a messy folder (like Downloads) into folders by type or by month. */
export function OrganiseDialog({ folder, entries, onClose, onOrganise }: Props) {
  const [by, setBy] = useState<"type" | "month">("type");
  const [off, setOff] = useState<Set<string>>(new Set());
  useEffect(() => { setOff(new Set()); }, [folder, by]);

  const groups = useMemo(() => {
    const m = new Map<string, Entry[]>();
    for (const e of entries) {
      if (e.hidden) continue;
      if (e.is_dir && e.extension !== "app") continue; // folders stay where they are
      const name = by === "type"
        ? (e.extension === "app" ? "Apps" : KIND_OF.get(e.extension) ?? "Other")
        : e.modified ? monthName(e.modified) : "Unknown date";
      if (!m.has(name)) m.set(name, []);
      m.get(name)!.push(e);
    }
    // Don't offer to move things into a folder of the same name they already sit in.
    return [...m.entries()].filter(([name]) => !(folder && baseName(folder) === name)).sort((a, b) => b[1].length - a[1].length);
  }, [entries, by, folder]);

  if (!folder) return null;
  const chosen = groups.filter(([name]) => !off.has(name));
  const moving = chosen.reduce((n, [, items]) => n + items.length, 0);

  return (
    <Dialog open onOpenChange={(_, d) => { if (!d.open) onClose(); }}>
      <DialogSurface style={{ maxWidth: 560 }}>
        <DialogBody>
          <DialogTitle>Organise {baseName(folder)}</DialogTitle>
          <DialogContent>
            <TabList selectedValue={by} onTabSelect={(_, d) => setBy(d.value as "type" | "month")} size="small">
              <Tab value="type">By type</Tab>
              <Tab value="month">By month</Tab>
            </TabList>
            <p className="uninstall-lead" style={{ marginTop: 10 }}>
              Files move into these folders inside {baseName(folder)}. Folders that are already here stay put. You can undo it with ⌘Z.
            </p>
            {groups.length === 0 ? <div className="scan-busy">Nothing to organise here.</div> : (
              <div className="uninstall-list">
                {groups.map(([name, items]) => (
                  <label key={name} className="uninstall-row">
                    <Checkbox checked={!off.has(name)} onChange={() => setOff((s) => { const n = new Set(s); n.has(name) ? n.delete(name) : n.add(name); return n; })} />
                    <span className="uninstall-path"><b>{name}</b><span className="muted organise-sample">{items.slice(0, 3).map((e) => e.name).join(", ")}{items.length > 3 ? "…" : ""}</span></span>
                    <span className="muted uninstall-place">{items.length} {items.length === 1 ? "file" : "files"}</span>
                    <span className="scan-size">{sizeHuman(items.reduce((s, e) => s + e.size, 0))}</span>
                  </label>
                ))}
              </div>
            )}
          </DialogContent>
          <DialogActions>
            <Button appearance="primary" disabled={!moving} onClick={() => onOrganise(chosen.map(([name, items]) => ({ folder: `${folder}/${name}`, paths: items.map((e) => e.path) })))}>
              Move {moving} {moving === 1 ? "file" : "files"}
            </Button>
            <Button onClick={onClose}>Cancel</Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}
