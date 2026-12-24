import { useEffect, useState } from "react";
import { Dialog, DialogSurface, DialogBody, DialogTitle, DialogContent, DialogActions, Button } from "@fluentui/react-components";
import {
  ArrowSwap20Regular, ArrowSync20Regular, ArrowForward20Regular, DocumentCopy20Regular, Options20Regular,
} from "@fluentui/react-icons";
import type { Conflict, ConflictChoice } from "../api";
import { baseName, dateTime, sizeHuman } from "../format";

export interface ConflictAsk {
  conflicts: Conflict[];
  dest: string;
  move: boolean;
  resolve: (policy: Record<string, ConflictChoice> | null) => void;
}

const CHOICES: [ConflictChoice, string][] = [
  ["replace", "Replace"],
  ["newer", "Replace if newer"],
  ["skip", "Skip"],
  ["keep", "Keep both"],
];

/**
 * Windows-style "Replace or Skip Files" window, with a clearer set of choices than Finder.
 * Folders with the same name are always combined, never wiped out.
 */
export function ConflictDialog({ ask, onClose }: { ask: ConflictAsk | null; onClose: () => void }) {
  const [each, setEach] = useState(false);
  const [picks, setPicks] = useState<Record<string, ConflictChoice>>({});
  useEffect(() => { setEach(false); setPicks({}); }, [ask]);
  if (!ask) return null;

  const n = ask.conflicts.length;
  const folders = ask.conflicts.some((c) => c.src_is_dir && c.dst_is_dir);
  const finish = (policy: Record<string, ConflictChoice> | null) => { ask.resolve(policy); onClose(); };
  const all = (c: ConflictChoice) => finish(Object.fromEntries(ask.conflicts.map((x) => [x.src, c])));
  const verb = ask.move ? "moving" : "copying";

  const option = (icon: React.ReactNode, title: string, hint: string, onClick: () => void) => (
    <button className="conflict-option" onClick={onClick}>
      {icon}
      <span><b>{title}</b><small>{hint}</small></span>
    </button>
  );

  return (
    <Dialog open onOpenChange={(_, d) => { if (!d.open) finish(null); }}>
      <DialogSurface style={{ maxWidth: each ? 760 : 480 }}>
        <DialogBody>
          <DialogTitle>Replace or skip {n === 1 ? "an item" : "items"}</DialogTitle>
          <DialogContent>
            <p className="conflict-lead">
              While {verb} to <b>{baseName(ask.dest)}</b>:{" "}
              {n === 1 ? <>an item named <b>{ask.conflicts[0].name}</b> is already there.</> : <>{n} items with the same names are already there.</>}
              {folders && " Folders with the same name are combined; these choices apply to the files inside."}
            </p>
            {!each ? (
              <div className="conflict-options">
                {option(<ArrowSwap20Regular />, "Replace", "The old items go to the Trash", () => all("replace"))}
                {option(<ArrowSync20Regular />, "Replace only if newer", "Keep whichever was changed most recently", () => all("newer"))}
                {option(<ArrowForward20Regular />, "Skip these items", "Leave what's already there", () => all("skip"))}
                {option(<DocumentCopy20Regular />, "Keep both", "Add the new ones as “name - Copy”", () => all("keep"))}
                {n > 1 && option(<Options20Regular />, "Let me decide for each item", "Compare sizes and dates", () => setEach(true))}
              </div>
            ) : (
              <div className="conflict-table">
                <div className="conflict-row head"><span>Name</span><span>Coming in</span><span>Already there</span><span /></div>
                {ask.conflicts.map((c) => {
                  const newer = (c.src_modified ?? 0) > (c.dst_modified ?? 0);
                  return (
                    <div className="conflict-row" key={c.src}>
                      <span title={c.src}>{c.name}</span>
                      <span className={newer ? "conflict-newer" : ""}>{c.src_is_dir ? "Folder" : sizeHuman(c.src_size)} · {dateTime(c.src_modified)}</span>
                      <span className={!newer ? "conflict-newer" : ""}>{c.dst_is_dir ? "Folder" : sizeHuman(c.dst_size)} · {dateTime(c.dst_modified)}</span>
                      <select value={picks[c.src] ?? "replace"} onChange={(e) => setPicks((p) => ({ ...p, [c.src]: e.target.value as ConflictChoice }))}>
                        {CHOICES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                      </select>
                    </div>
                  );
                })}
              </div>
            )}
          </DialogContent>
          <DialogActions>
            {each && <Button appearance="primary" onClick={() => finish(Object.fromEntries(ask.conflicts.map((c) => [c.src, picks[c.src] ?? "replace"])))}>Continue</Button>}
            {each && <Button onClick={() => setEach(false)}>Back</Button>}
            <Button onClick={() => finish(null)}>Cancel</Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}
