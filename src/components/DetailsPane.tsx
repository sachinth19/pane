import type { Entry } from "../api";
import { Thumb } from "./Thumb";
import { CodePreview, previewLanguage } from "./CodePreview";
import { FileIcon } from "../fileIcons";
import { baseName, dateTime, sizeHuman, typeLabel } from "../format";

interface Props {
  selected: Entry[];
  folderPath: string;
  folderCount: number;
  /** Folder sizes worked out in the background. */
  dirSizes?: Map<string, number>;
}

/** Windows 11 Details pane: a big preview and facts about the selection. */
export function DetailsPane({ selected, folderPath, folderCount, dirSizes }: Props) {
  if (selected.length === 1) {
    const e = selected[0];
    // Text and code files show their contents, small enough to read quickly.
    const text = previewLanguage(e) != null && e.size < 20 * 1024 * 1024;
    const dirSize = e.is_dir ? dirSizes?.get(e.path) : undefined;
    return (
      <aside className={"details-pane" + (text ? " with-code" : "")}>
        {text ? <CodePreview entry={e} /> : <div className="dp-preview"><Thumb entry={e} size={200} iconSize={96} /></div>}
        <div className="dp-name">{e.name}</div>
        <div className="dp-type">{typeLabel(e.is_dir, e.extension)}</div>
        <dl className="dp-facts">
          {!e.is_dir && <><dt>Size</dt><dd>{sizeHuman(e.size)}</dd></>}
          {dirSize != null && <><dt>Size</dt><dd>{sizeHuman(dirSize)}</dd></>}
          <dt>Date modified</dt><dd>{dateTime(e.modified)}</dd>
          <dt>Date created</dt><dd>{dateTime(e.created)}</dd>
          <dt>Location</dt><dd className="wrap">{folderPath}</dd>
        </dl>
      </aside>
    );
  }

  if (selected.length > 1) {
    const files = selected.filter((e) => !e.is_dir);
    const bytes = files.reduce((s, e) => s + e.size, 0);
    return (
      <aside className="details-pane">
        <div className="dp-preview"><FileIcon isDir={false} ext="" size={96} /></div>
        <div className="dp-name">{selected.length} items selected</div>
        <dl className="dp-facts">
          {files.length > 0 && <><dt>Total size</dt><dd>{sizeHuman(bytes)}{files.length < selected.length ? " (files only)" : ""}</dd></>}
          <dt>Location</dt><dd className="wrap">{folderPath}</dd>
        </dl>
      </aside>
    );
  }

  return (
    <aside className="details-pane">
      <div className="dp-preview"><FileIcon isDir ext="" size={96} /></div>
      <div className="dp-name">{baseName(folderPath)}</div>
      <div className="dp-type">{folderCount.toLocaleString()} {folderCount === 1 ? "item" : "items"}</div>
      <div className="dp-hint">Select a file to see its preview and details.</div>
    </aside>
  );
}
