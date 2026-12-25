import { useEffect, useState } from "react";
import { Button } from "@fluentui/react-components";
import { Dismiss16Regular, Dismiss20Regular, Copy16Regular, ArrowMove20Regular, Delete16Regular } from "@fluentui/react-icons";
import { api } from "../api";
import type { Entry } from "../api";
import { FileIcon } from "../fileIcons";
import { baseName, parentOf } from "../format";

interface Props {
  items: string[];
  /** The folder "Copy here" and "Move here" use, or null where nothing can be dropped. */
  target: string | null;
  targetName: string;
  onCopyHere: () => void;
  onMoveHere: () => void;
  onRemove: (paths: string[]) => void;
  onClear: () => void;
  onClose: () => void;
  onReveal: (path: string) => void;
  /** Starts dragging items off the shelf, like dragging them from a folder. */
  onStartDrag: (e: React.MouseEvent, paths: string[], entries: Entry[]) => void;
}

const extOf = (name: string) => (name.includes(".") ? name.split(".").pop()!.toLowerCase() : "");

/**
 * Drop Stack: a shelf for collecting files from different folders, then copying or moving them
 * all at once. Drag things onto it, or right-click > Add to Drop Stack.
 */
export function DropStack({ items, target, targetName, onCopyHere, onMoveHere, onRemove, onClear, onClose, onReveal, onStartDrag }: Props) {
  const [entries, setEntries] = useState<Entry[]>([]);

  // facts for the icons; items that no longer exist leave the shelf
  useEffect(() => {
    let on = true;
    Promise.all(items.map((p) => api.itemInfo(p).then((i): Entry => ({
      name: i.name, path: i.path, is_dir: i.is_dir, size: i.size, modified: i.modified, created: i.created,
      extension: i.is_dir && !i.is_package ? "" : extOf(i.name), hidden: i.hidden, readonly: i.readonly, tags: i.tags,
    })).catch(() => null))).then((got) => {
      if (!on) return;
      const gone = items.filter((_, k) => !got[k]);
      if (gone.length) onRemove(gone);
      setEntries(got.filter((x): x is Entry => !!x));
    });
    return () => { on = false; };
  }, [items.join("\n")]);

  return (
    <aside className="drop-stack" data-drop="::stack">
      <div className="ds-head">
        <span className="ds-title">Drop Stack</span>
        <span className="ds-count">{items.length || ""}</span>
        <Button appearance="subtle" size="small" icon={<Dismiss20Regular />} aria-label="Close Drop Stack" title="Close" onClick={onClose} />
      </div>
      {items.length === 0 ? (
        <div className="ds-empty">
          Drag files here from any folder, or right-click them and choose <b>Add to Drop Stack</b>. Then copy or move them all at once.
        </div>
      ) : (
        <>
          <ul className="ds-list">
            {entries.map((e) => (
              <li key={e.path} title={e.path}
                onMouseDown={(ev) => { if (ev.button === 0 && !(ev.target as HTMLElement).closest("button")) onStartDrag(ev, [e.path], entries); }}
                onDoubleClick={() => onReveal(e.path)}>
                <FileIcon isDir={e.is_dir && e.extension === ""} ext={e.extension} size={24} path={e.path} />
                <span className="ds-name">
                  <span>{e.name}</span>
                  <small>{baseName(parentOf(e.path) ?? "")}</small>
                </span>
                <button className="ds-x" aria-label={`Remove ${e.name} from the Drop Stack`} title="Remove from the Drop Stack" onClick={() => onRemove([e.path])}><Dismiss16Regular /></button>
              </li>
            ))}
          </ul>
          <div className="ds-actions">
            <div className="ds-to">{target ? <>To <b>{targetName}</b></> : "Open a folder to copy or move these into it"}</div>
            <Button size="small" icon={<Copy16Regular />} disabled={!target} onClick={onCopyHere}>Copy here</Button>
            <Button size="small" appearance="primary" icon={<ArrowMove20Regular />} disabled={!target} onClick={onMoveHere}>Move here</Button>
            <Button size="small" appearance="subtle" icon={<Delete16Regular />} onClick={onClear}>Clear</Button>
          </div>
        </>
      )}
    </aside>
  );
}
