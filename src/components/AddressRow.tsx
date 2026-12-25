import {
  ArrowLeft20Regular, ArrowRight20Regular, ArrowUp20Regular, ArrowClockwise20Regular,
  ChevronRight16Regular, Search20Regular,
} from "@fluentui/react-icons";
import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import { crumbs, THIS_PC } from "../format";
import { suggest, recentSearches, forgetSearches, SEARCH_TIPS } from "../searchQuery";
import type { Suggestion } from "../searchQuery";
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
  // search suggestions: keywords and values while typing, recent searches when empty
  const [sugOpen, setSugOpen] = useState(false);
  const [sugIdx, setSugIdx] = useState(0);
  const [cursor, setCursor] = useState(0);
  const sug = (() => {
    if (!sugOpen) return { from: 0, to: 0, items: [] as Suggestion[], recent: false };
    if (!p.search.trim()) {
      const rec: Suggestion[] = recentSearches().map((r) => ({ insert: r, label: r }));
      return { from: 0, to: p.search.length, items: rec.length ? rec : SEARCH_TIPS, recent: rec.length > 0 };
    }
    return { ...suggest(p.search, cursor), recent: false };
  })();
  const pick = (it: Suggestion) => {
    if (!it.insert && !sug.recent) return;
    const next = sug.recent ? it.insert : p.search.slice(0, sug.from) + it.insert + p.search.slice(sug.to);
    p.onSearch(next);
    const at = sug.recent ? next.length : sug.from + it.insert.length;
    window.setTimeout(() => { searchRef.current?.focus(); searchRef.current?.setSelectionRange(at, at); setCursor(at); }, 0);
    setSugIdx(0);
  };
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
          spellCheck={false}
          aria-autocomplete="list"
          onFocus={() => { setSugOpen(true); setSugIdx(0); }}
          onBlur={() => window.setTimeout(() => setSugOpen(false), 120)}
          onSelect={(e) => setCursor(e.currentTarget.selectionStart ?? 0)}
          onChange={(e) => { p.onSearch(e.target.value); setCursor(e.target.selectionStart ?? e.target.value.length); setSugOpen(true); setSugIdx(0); }}
          onKeyDown={(e) => {
            const n = sug.items.length;
            if (n && e.key === "ArrowDown") { e.preventDefault(); setSugIdx((i) => (i + 1) % n); }
            else if (n && e.key === "ArrowUp") { e.preventDefault(); setSugIdx((i) => (i - 1 + n) % n); }
            else if (n && (e.key === "Tab" || (e.key === "Enter" && !sug.recent && sug.items[sugIdx]?.insert))) { e.preventDefault(); pick(sug.items[sugIdx]); }
            else if (n && e.key === "Enter" && sug.recent) { e.preventDefault(); pick(sug.items[sugIdx]); setSugOpen(false); }
            else if (e.key === "Escape") { if (sugOpen && n) setSugOpen(false); else { p.onSearch(""); e.currentTarget.blur(); } }
            e.stopPropagation();
          }}
        />
        {sugOpen && sug.items.length > 0 && (
          <div className="search-sug" role="listbox" onMouseDown={(e) => e.preventDefault()}>
            {sug.recent && <div className="sug-head"><span>Recent searches</span><button onClick={() => { forgetSearches(); setSugOpen(false); }}>Clear</button></div>}
            {!sug.recent && !p.search.trim() && <div className="sug-head"><span>Search tips</span></div>}
            {sug.items.map((it, i) => (
              <div key={it.label} role="option" aria-selected={i === sugIdx} className={"sug" + (i === sugIdx ? " on" : "") + (!it.insert && !sug.recent ? " plain" : "")}
                onMouseEnter={() => setSugIdx(i)} onClick={() => pick(it)}>
                <code>{it.label}</code>{it.hint && <span>{it.hint}</span>}
              </div>
            ))}
          </div>
        )}
        <Search20Regular className="search-icon" />
      </div>
    </div>
  );
});
