import { useEffect, useMemo, useState } from "react";
import {
  Dialog, DialogSurface, DialogBody, DialogTitle, DialogContent, DialogActions, Button, Input, Tab, TabList,
} from "@fluentui/react-components";
import { CheckmarkCircle16Filled, ErrorCircle16Filled, Search16Regular } from "@fluentui/react-icons";
import { clearLog, logEntries, onLog } from "../oplog";
import type { LogEntry } from "../oplog";
import { baseName } from "../format";

interface Props {
  open: boolean;
  onClose: () => void;
  /** Show an item in Pane (opens its folder with it selected). */
  onShow: (path: string) => void;
}

const when = (t: number) => {
  const d = new Date(t);
  const today = new Date().toDateString() === d.toDateString();
  return today ? d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" }) : d.toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
};

const itemsText = (e: LogEntry) =>
  e.items.length === 0 ? "" : e.items.length === 1 ? baseName(e.items[0]) : `${baseName(e.items[0])} and ${e.items.length - 1} more`;

const asText = (e: LogEntry) =>
  `${new Date(e.time).toLocaleString()}\t${e.action}\t${e.items.join(", ")}${e.target ? `\t→ ${e.target}` : ""}\t${e.ok ? "OK" : "Problem"}${e.detail ? `\t${e.detail}` : ""}`;

/** Every change Pane made to files, newest first, with any problems. */
export function ActivityLog({ open, onClose, onShow }: Props) {
  const [entries, setEntries] = useState<LogEntry[]>(logEntries());
  const [filter, setFilter] = useState<"all" | "problems">("all");
  const [q, setQ] = useState("");
  const [copied, setCopied] = useState(false);
  useEffect(() => onLog(() => setEntries([...logEntries()])), []);
  useEffect(() => { if (open) { setEntries([...logEntries()]); setCopied(false); } }, [open]);

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return entries.filter((e) => (filter === "all" || !e.ok) &&
      (!needle || [e.action, e.target ?? "", e.detail ?? "", ...e.items].some((s) => s.toLowerCase().includes(needle))));
  }, [entries, filter, q]);
  const problems = entries.filter((e) => !e.ok).length;

  // The item to show: the result if there is one (a new file, an archive), else the first item.
  const showTarget = (e: LogEntry) => {
    if (e.target?.startsWith("/") && /New|Compressed|Extracted|Made PDF/.test(e.action)) return e.target;
    if ((e.action === "Copied" || e.action === "Moved") && e.target && e.items[0]) return `${e.target}/${baseName(e.items[0])}`;
    return e.items[0];
  };

  return (
    <Dialog open={open} onOpenChange={(_, d) => !d.open && onClose()}>
      <DialogSurface style={{ maxWidth: 860, width: "92vw" }}>
        <DialogBody>
          <DialogTitle>Activity log</DialogTitle>
          <DialogContent>
            <div className="log-tools">
              <TabList selectedValue={filter} onTabSelect={(_, d) => setFilter(d.value as "all" | "problems")} size="small">
                <Tab value="all">Everything ({entries.length})</Tab>
                <Tab value="problems">Problems ({problems})</Tab>
              </TabList>
              <Input size="small" contentBefore={<Search16Regular />} placeholder="Search the log" value={q} onChange={(_, d) => setQ(d.value)} style={{ marginLeft: "auto", width: 220 }} />
            </div>
            <div className="log-list">
              {shown.length === 0 && <div className="log-empty">{entries.length ? "Nothing matches." : "Nothing yet. Copies, moves, renames, deletes and other changes Pane makes will be listed here."}</div>}
              {shown.slice(0, 500).map((e) => {
                const target = showTarget(e);
                return (
                  <div key={e.id} className={"log-row" + (e.ok ? "" : " bad")}>
                    {e.ok ? <CheckmarkCircle16Filled className="log-ok" /> : <ErrorCircle16Filled className="log-bad" />}
                    <span className="log-time">{when(e.time)}</span>
                    <span className="log-action">{e.action}</span>
                    <span className="log-what" title={[...e.items, e.target ? `→ ${e.target}` : ""].filter(Boolean).join("\n")}>
                      {itemsText(e)}
                      {e.target && <span className="log-target"> {e.items.length ? "→ " : ""}{e.target.startsWith("/") ? baseName(e.target) || e.target : e.target}</span>}
                      {e.detail && <span className="log-detail">{e.detail}</span>}
                    </span>
                    {target && e.action !== "Moved to Trash" && e.action !== "Emptied the Trash" && (
                      <Button size="small" appearance="subtle" onClick={() => { onShow(target); onClose(); }}>Show</Button>
                    )}
                  </div>
                );
              })}
            </div>
          </DialogContent>
          <DialogActions>
            <Button onClick={() => { navigator.clipboard?.writeText(shown.map(asText).join("\n")).then(() => setCopied(true)).catch(() => {}); }} disabled={!shown.length}>
              {copied ? "Copied" : "Copy log"}
            </Button>
            <Button onClick={() => clearLog()} disabled={!entries.length}>Clear log</Button>
            <Button appearance="primary" onClick={onClose}>Close</Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}
