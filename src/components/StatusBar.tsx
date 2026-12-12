import { Grid20Regular, TextBulletListLtr20Regular } from "@fluentui/react-icons";
import type { ViewMode } from "../types";
import { sizeHuman } from "../format";

interface Props {
  count: number;
  selectedCount: number;
  selectedBytes: number | null;
  note?: string | null;
  view: ViewMode;
  onView: (v: ViewMode) => void;
}

export function StatusBar({ count, selectedCount, selectedBytes, note, view, onView }: Props) {
  return (
    <div className="statusbar">
      <span>{count.toLocaleString()} {count === 1 ? "item" : "items"}</span>
      {selectedCount > 0 && (
        <>
          <span className="status-sep">|</span>
          <span>
            {selectedCount} {selectedCount === 1 ? "item" : "items"} selected
            {selectedBytes != null && selectedBytes > 0 ? `  ${sizeHuman(selectedBytes)}` : ""}
          </span>
        </>
      )}
      {note && <><span className="status-sep">|</span><span className="status-note">{note}</span></>}
      <div className="cmd-spacer" />
      <button className={"status-btn" + (view === "details" ? " on" : "")} onClick={() => onView("details")} title="Details">
        <TextBulletListLtr20Regular />
      </button>
      <button className={"status-btn" + (view === "large" ? " on" : "")} onClick={() => onView("large")} title="Large icons">
        <Grid20Regular />
      </button>
    </div>
  );
}
