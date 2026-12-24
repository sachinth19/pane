import {
  ArrowLeft20Regular, ArrowRight20Regular, ArrowUp20Regular, ArrowClockwise20Regular,
  ChevronRight16Regular, Search20Regular,
} from "@fluentui/react-icons";
import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import { crumbs, THIS_PC } from "../format";
import { FileIcon, ThisPCIcon } from "../fileIcons";

interface Props {
  path: string;
  canBack: boolean;
  canForward: boolean;
  canUp: boolean;
  onBack: () => void;
  onForward: () => void;
  onUp: () => void;
  onRefresh: () => void;
  onNavigate: (path: string) => Promise<boolean>;
  search: string;
  onSearch: (s: string) => void;
  searchDisabled?: boolean;
}

export interface AddressRowHandle { editAddress: () => void; focusSearch: () => void }

/** Back / forward / up / refresh, the breadcrumb address bar and the search box. */
export const AddressRow = forwardRef<AddressRowHandle, Props>(function AddressRow(p, ref) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(p.path);
  const [bad, setBad] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const crumbsRef = useRef<HTMLDivElement>(null);
  // A long path keeps its end (the folder you're in) in view; the start is what gets hidden.
  useEffect(() => {
    const el = crumbsRef.current;
    if (!el) return;
    const toEnd = () => { el.scrollLeft = el.scrollWidth; };
    toEnd();
    const ro = new ResizeObserver(toEnd);
    ro.observe(el);
    return () => ro.disconnect();
  }, [p.path, editing]);

  useImperativeHandle(ref, () => ({
    editAddress: () => setEditing(true),
    focusSearch: () => { searchRef.current?.focus(); searchRef.current?.select(); },
  }));

  useEffect(() => { setText(p.path === THIS_PC ? "This PC" : p.path); setBad(false); }, [p.path, editing]);
  useEffect(() => { if (editing) { inputRef.current?.focus(); inputRef.current?.select(); } }, [editing]);

  const submit = async () => {
    // The app cleans up quotes, ~, file:// links and so on, and opens a file's folder.
    const typed = text.trim();
    if (await p.onNavigate(typed || p.path)) setEditing(false);
    else setBad(true);
  };

  const list = crumbs(p.path);
  const folderName = list[list.length - 1]?.label ?? "";

  return (
    <div className="address-row">
      <div className="nav-buttons">
        <button className="icon-btn" disabled={!p.canBack} onClick={p.onBack} title="Back (Alt+Left Arrow)"><ArrowLeft20Regular /></button>
        <button className="icon-btn" disabled={!p.canForward} onClick={p.onForward} title="Forward (Alt+Right Arrow)"><ArrowRight20Regular /></button>
        <button className="icon-btn" disabled={!p.canUp} onClick={p.onUp} title="Up to parent folder (Alt+Up Arrow)"><ArrowUp20Regular /></button>
        <button className="icon-btn" onClick={p.onRefresh} title="Refresh (F5)"><ArrowClockwise20Regular /></button>
      </div>

      <div className={"address" + (editing ? " editing" : "") + (bad ? " bad" : "")}
           onClick={(e) => { if (e.target === e.currentTarget) setEditing(true); }}>
        {editing ? (
          <input
            ref={inputRef}
            value={text}
            spellCheck={false}
            onChange={(e) => { setText(e.target.value); setBad(false); }}
            onBlur={() => setEditing(false)}
            onKeyDown={(e) => {
              if (e.key === "Enter") submit();
              if (e.key === "Escape") setEditing(false);
              e.stopPropagation();
            }}
          />
        ) : (
          <>
            <span className="address-icon">{p.path === THIS_PC ? <ThisPCIcon size={16} /> : <FileIcon isDir ext="" size={16} />}</span>
            <div className="crumbs-scroll" ref={crumbsRef}>
            {list.map((c, i) => (
              <span key={c.path} className="crumb-wrap">
                <ChevronRight16Regular className="crumb-sep" />
                <button className="crumb" data-drop={c.path} onClick={() => p.onNavigate(c.path)}
                        title={i === list.length - 1 ? c.path : undefined}>
                  {c.label}
                </button>
              </span>
            ))}
            </div>
            <span className="address-fill" onClick={() => setEditing(true)} />
          </>
        )}
      </div>

      <div className="search">
        <input
          ref={searchRef}
          disabled={p.searchDisabled}
          placeholder={`Search ${folderName}`}
          value={p.search}
          onChange={(e) => p.onSearch(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Escape") { p.onSearch(""); e.currentTarget.blur(); } e.stopPropagation(); }}
        />
        <Search20Regular className="search-icon" />
      </div>
    </div>
  );
});
