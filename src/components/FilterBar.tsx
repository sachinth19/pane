import { Button, Checkbox } from "@fluentui/react-components";
import { Dismiss16Regular, Save16Regular } from "@fluentui/react-icons";
import type { Entry } from "../api";
import type { SearchFilters } from "../settings";
import { NO_FILTERS } from "../settings";

interface Props {
  filters: SearchFilters;
  onChange: (f: SearchFilters) => void;
  /** A search is typed, so it can be saved. */
  canSave: boolean;
  onSave: () => void;
  onClose: () => void;
}

const KIND_EXT: Record<string, string> = {
  image: "jpg jpeg png gif heic heif webp tiff tif bmp svg raw psd",
  video: "mp4 mov mkv avi webm m4v",
  audio: "mp3 wav m4a flac aac ogg aiff",
  document: "doc docx pages odt rtf txt md tex",
  pdf: "pdf",
  spreadsheet: "xls xlsx csv tsv numbers ods",
  presentation: "ppt pptx key odp",
  archive: "zip rar 7z tar gz tgz bz2 xz dmg",
  code: "js ts tsx jsx py rs go java c cpp h swift rb php html css json yaml yml toml sh ipynb r do sql",
};
const SETS = Object.fromEntries(Object.entries(KIND_EXT).map(([k, v]) => [k, new Set(v.split(" "))]));
const DAY = 86_400_000;

/** Does this item pass the filters? */
export function passes(e: Entry, f: SearchFilters, now = Date.now()): boolean {
  if (f.kind !== "any") {
    if (f.kind === "folder") { if (!e.is_dir || e.extension === "app") return false; }
    else if (f.kind === "app") { if (e.extension !== "app") return false; }
    else if (e.is_dir || !SETS[f.kind]?.has(e.extension)) return false;
  }
  if (f.size !== "any") {
    if (e.is_dir) return false;
    const mb = e.size / 1e6;
    if (f.size === "small" && mb >= 1) return false;
    if (f.size === "medium" && (mb < 1 || mb >= 100)) return false;
    if (f.size === "large" && (mb < 100 || mb >= 1000)) return false;
    if (f.size === "huge" && mb < 1000) return false;
  }
  if (f.date !== "any") {
    const age = now - (e.modified ?? 0);
    const start = new Date(now); start.setHours(0, 0, 0, 0);
    if (f.date === "today" && (e.modified ?? 0) < start.getTime()) return false;
    if (f.date === "week" && age > 7 * DAY) return false;
    if (f.date === "month" && age > 31 * DAY) return false;
    if (f.date === "year" && age > 366 * DAY) return false;
    if (f.date === "older" && age <= 366 * DAY) return false;
  }
  return true;
}

export const filtersActive = (f: SearchFilters) => f.kind !== "any" || f.size !== "any" || f.date !== "any" || f.contents;

/** Filters under the command bar: kind, size, date, and searching inside files. */
export function FilterBar({ filters: f, onChange, canSave, onSave, onClose }: Props) {
  const set = (patch: Partial<SearchFilters>) => onChange({ ...f, ...patch });
  return (
    <div className="filterbar">
      <label>Kind
        <select value={f.kind} onChange={(e) => set({ kind: e.target.value as SearchFilters["kind"] })}>
          <option value="any">Any</option>
          <option value="folder">Folders</option>
          <option value="image">Pictures</option>
          <option value="video">Videos</option>
          <option value="audio">Music</option>
          <option value="document">Documents</option>
          <option value="pdf">PDFs</option>
          <option value="spreadsheet">Spreadsheets</option>
          <option value="presentation">Presentations</option>
          <option value="archive">Archives</option>
          <option value="code">Code</option>
          <option value="app">Apps</option>
        </select>
      </label>
      <label>Size
        <select value={f.size} onChange={(e) => set({ size: e.target.value as SearchFilters["size"] })}>
          <option value="any">Any</option>
          <option value="small">Under 1 MB</option>
          <option value="medium">1–100 MB</option>
          <option value="large">100 MB – 1 GB</option>
          <option value="huge">Over 1 GB</option>
        </select>
      </label>
      <label>Modified
        <select value={f.date} onChange={(e) => set({ date: e.target.value as SearchFilters["date"] })}>
          <option value="any">Any time</option>
          <option value="today">Today</option>
          <option value="week">Last 7 days</option>
          <option value="month">Last 30 days</option>
          <option value="year">Last year</option>
          <option value="older">Over a year ago</option>
        </select>
      </label>
      <Checkbox checked={f.contents} onChange={(_, d) => set({ contents: !!d.checked })} label="Search inside files" />
      <span className="cmd-spacer" />
      {filtersActive(f) && <Button size="small" appearance="subtle" onClick={() => onChange(NO_FILTERS)}>Clear</Button>}
      <Button size="small" appearance="subtle" icon={<Save16Regular />} disabled={!canSave} onClick={onSave}>Save search</Button>
      <button className="icon-btn small" title="Hide filters" onClick={onClose}><Dismiss16Regular /></button>
    </div>
  );
}
