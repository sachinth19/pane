import { pointMenu } from "../menuPos";
import { useEffect, useState } from "react";
import { Menu, MenuPopover, MenuList, MenuItem, MenuDivider } from "@fluentui/react-components";
import type { PositioningVirtualElement } from "@fluentui/react-components";
import {
  Cloud20Regular, Cloud20Filled,
  ChevronDown12Regular, ChevronRight12Regular, Laptop20Regular, Star20Regular, History20Regular, Open20Regular,
  TabAdd20Regular, WindowNew20Regular, StarAdd20Regular, StarDismiss20Regular, ArrowUp20Regular, ArrowDown20Regular,
  ArrowEject20Regular, Broom20Regular,
  Delete20Regular, Search20Regular, Globe20Regular, Circle12Filled, Dismiss16Regular,
} from "@fluentui/react-icons";
import { TAG_COLORS } from "./ContextMenu";
import type { SavedSearch } from "../settings";
import { api } from "../api";
import type { CloudPlace, Location, Volume } from "../api";
import { LocationIcon, FavoriteStar, DriveIcon } from "../fileIcons";
import { baseName, sizeDrive, RECENTS, THIS_PC } from "../format";

interface Props {
  locations: Location[];
  volumes: Volume[];
  favorites: string[];
  onEject: (v: Volume) => void;
  current: string;
  onNavigate: (path: string) => void;
  onOpenInNewTab: (path: string) => void;
  onOpenInNewWindow: (path: string) => void;
  onAddFavorite: (path: string) => void;
  onRemoveFavorite: (path: string) => void;
  onMoveFavorite: (path: string, delta: number) => void;
  showHidden: boolean;
  /** Remove .DS_Store and "._" files from a drive. */
  onCleanDrive: (v: Volume) => void;
  trashPath: string;
  /** "::tag:Red" style paths for the tag lists. */
  onOpenTag: (name: string) => void;
  savedSearches: SavedSearch[];
  /** iCloud Drive, Google Drive, Dropbox, OneDrive... found on this Mac. */
  cloud: CloudPlace[];
  onOpenSaved: (s: SavedSearch) => void;
  onRemoveSaved: (id: string) => void;
  onConnect: () => void;
}

type RenderItem = (key: string, path: string, label: string, icon: React.ReactNode, favorite?: boolean, volume?: Volume, depth?: number, open?: boolean) => React.ReactNode;

interface NodeProps {
  k: string;
  path: string;
  label: string;
  icon: React.ReactNode;
  depth: number;
  favorite: boolean;
  volume?: Volume;
  expanded: Set<string>;
  showHidden: boolean;
  renderItem: RenderItem;
}

/** One folder in the sidebar tree, with its subfolders underneath when expanded. */
function TreeNode(n: NodeProps) {
  const open = n.expanded.has(n.k);
  const dirs = useSubfolders(n.path, open, n.showHidden);
  return (
    <>
      {n.renderItem(n.k, n.path, n.label, n.icon, n.favorite, n.volume, n.depth, open)}
      {open && dirs?.map((d) => (
        <TreeNode key={n.k + ">" + d} k={n.k + ">" + d} path={d} label={baseName(d)} icon={<LocationIcon kind="favorite" />}
          depth={n.depth + 1} favorite={false} expanded={n.expanded} showHidden={n.showHidden} renderItem={n.renderItem} />
      ))}
      {open && dirs?.length === 0 && <div className="nav-empty" style={{ paddingLeft: 40 + n.depth * 14 }}>No folders</div>}
    </>
  );
}

/** Subfolders of `path`, for the expandable tree. */
function useSubfolders(path: string, open: boolean, showHidden: boolean) {
  const [dirs, setDirs] = useState<string[] | null>(null);
  useEffect(() => {
    if (!open) return;
    let alive = true;
    api.listDir(path)
      .then((list) => {
        if (!alive) return;
        setDirs(list
          .filter((e) => e.is_dir && e.extension !== "app" && (showHidden || !e.hidden))
          .map((e) => e.path)
          .sort((a, b) => baseName(a).localeCompare(baseName(b), undefined, { numeric: true, sensitivity: "base" }))
          .slice(0, 500));
      })
      .catch(() => { if (alive) setDirs([]); });
    return () => { alive = false; };
  }, [path, open, showHidden]);
  return dirs;
}

interface Ctx { x: number; y: number; path: string; favorite: boolean; volume?: Volume }

/** Navigation pane: Quick access, This PC (Home, Applications, drives) and the user's Favourites. */
export function Sidebar(p: Props) {
  const [quickOpen, setQuickOpen] = useState(true);
  const [pcOpen, setPcOpen] = useState(true);
  const [favOpen, setFavOpen] = useState(true);
  const [tagsOpen, setTagsOpen] = useState(true);
  const [savedOpen, setSavedOpen] = useState(true);
  const [cloudOpen, setCloudOpen] = useState(true);
  const [ctx, setCtx] = useState<Ctx | null>(null);
  // Clicking into another app closes the menu, like a native one.
  useEffect(() => {
    const onBlur = () => setCtx(null);
    window.addEventListener("blur", onBlur);
    return () => window.removeEventListener("blur", onBlur);
  }, []);
  // Home and Applications sit under This PC, next to the drives.
  const quick = p.locations.filter((l) => l.kind !== "drive" && l.kind !== "home" && l.kind !== "applications");
  const pcPlaces = ["home", "applications"].flatMap((k) => p.locations.filter((l) => l.kind === k));
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const toggleOpen = (key: string) => setExpanded((s) => { const n = new Set(s); n.has(key) ? n.delete(key) : n.add(key); return n; });

  /** A folder in the tree: click opens it, the small arrow shows its subfolders. */
  const node = (key: string, path: string, label: string, icon: React.ReactNode, depth: number, favorite = false, volume?: Volume) => (
    <TreeNode key={key} k={key} path={path} label={label} icon={icon} depth={depth} favorite={favorite} volume={volume}
      expanded={expanded} showHidden={p.showHidden} renderItem={item} />
  );

  const item = (key: string, path: string, label: string, icon: React.ReactNode, favorite = false, volume?: Volume, depth = 0, open = false) => (
    <button
      key={key}
      className={"nav-item" + (path === p.current ? " selected" : "")}
      data-drop={path.startsWith("::") ? undefined : path}
      style={{ paddingLeft: 8 + depth * 14 }}
      onClick={() => p.onNavigate(path)}
      onMouseDown={(e) => { if (e.button === 1) { e.preventDefault(); p.onOpenInNewTab(path); } }}
      onContextMenu={(e) => { e.preventDefault(); if (!path.startsWith("::")) setCtx({ x: e.clientX, y: e.clientY, path, favorite, volume }); }}
      title={volume && volume.total > 0 ? `${path}\n${sizeDrive(volume.free)} free of ${sizeDrive(volume.total)}` : path}
    >
      <span
        className="nav-expand"
        role="button"
        title={open ? "Collapse" : "Show subfolders"}
        onClick={(e) => { e.stopPropagation(); toggleOpen(key); }}
        onMouseDown={(e) => e.stopPropagation()}
      >
        {open ? <ChevronDown12Regular /> : <ChevronRight12Regular />}
      </span>
      {icon}
      {volume && volume.total > 0 && depth === 0 ? (
        // drives: a slim free-space bar under the name, like This PC
        <span className="nav-drive">
          <span>{label}</span>
          <span className="nav-bar"><span className={"nav-bar-fill" + (volume.free / volume.total < 0.1 ? " full" : volume.free / volume.total < 0.2 ? " high" : "")}
            style={{ width: `${Math.round((1 - volume.free / volume.total) * 100)}%` }} /></span>
        </span>
      ) : <span>{label}</span>}
      {volume?.ejectable && (
        <span
          className="nav-eject"
          role="button"
          title={`Eject ${volume.name}`}
          onClick={(e) => { e.stopPropagation(); p.onEject(volume); }}
        >
          <ArrowEject20Regular />
        </span>
      )}
    </button>
  );

  /** Group header: the chevron folds it; the label can also open a page (This PC). */
  const group = (open: boolean, toggle: () => void, icon: React.ReactNode, label: string, opts: { fav?: boolean; path?: string } = {}) => (
    <button
      className={"nav-item nav-group" + (opts.path && opts.path === p.current ? " selected" : "")}
      onClick={opts.path ? () => p.onNavigate(opts.path!) : toggle}
      {...(opts.fav ? { "data-drop-fav": "1" } : {})}
    >
      <span className="nav-chevron" onClick={(e) => { e.stopPropagation(); toggle(); }}>
        {open ? <ChevronDown12Regular /> : <ChevronRight12Regular />}
      </span>
      {icon}
      <span>{label}</span>
    </button>
  );

  const target: PositioningVirtualElement | undefined = ctx ? {
    getBoundingClientRect: () => ({ x: ctx.x, y: ctx.y, top: ctx.y, left: ctx.x, bottom: ctx.y, right: ctx.x, width: 0, height: 0 }),
  } : undefined;
  const favIndex = ctx ? p.favorites.indexOf(ctx.path) : -1;

  return (
    <nav className="sidebar">
      {group(quickOpen, () => setQuickOpen(!quickOpen), <Star20Regular style={{ color: "#E8B33C" }} />, "Quick access")}
      {quickOpen && quick.map((l) => node(l.kind + l.path, l.path, l.name, <LocationIcon kind={l.kind} />, 0))}
      {quickOpen && item("recents", RECENTS, "Recents", <History20Regular style={{ color: "#8A8886" }} />, false, undefined, 0)}

      <div className="nav-sep" />

      {group(pcOpen, () => setPcOpen(!pcOpen), <Laptop20Regular style={{ color: "#0067C0" }} />, "This PC", { path: THIS_PC })}
      {pcOpen && pcPlaces.map((l) => node(l.kind + l.path, l.path, l.name, <LocationIcon kind={l.kind} />, 0))}
      {pcOpen && p.volumes.map((v) => node("drive" + v.path, v.path, v.name, <DriveIcon kind={v.kind} />, 0, false, v))}
      {pcOpen && (
        <button className="nav-item" style={{ paddingLeft: 24 }} onClick={p.onConnect} title="Connect to a network drive or server (⌘⇧K)">
          <Globe20Regular style={{ color: "#0F7B9F" }} />
          <span>Connect to server…</span>
        </button>
      )}
      {pcOpen && p.trashPath && (
        <button
          className={"nav-item" + (p.current === p.trashPath ? " selected" : "")}
          style={{ paddingLeft: 24 }}
          data-drop="::trash"
          onClick={() => p.onNavigate(p.trashPath)}
          title="Trash: drop items here to delete them"
        >
          <Delete20Regular style={{ color: "#6B7280" }} />
          <span>Trash</span>
        </button>
      )}

      {p.cloud.length > 0 && (
        <>
          <div className="nav-sep" />
          {group(cloudOpen, () => setCloudOpen(!cloudOpen), <Cloud20Regular style={{ color: "#0F6CBD" }} />, "Cloud")}
          {cloudOpen && p.cloud.map((c) => node("cloud" + c.path, c.path, c.name, <CloudIcon kind={c.kind} />, 0))}
        </>
      )}

      <div className="nav-sep" />

      {group(favOpen, () => setFavOpen(!favOpen), <FavoriteStar />, "Favourites", { fav: true })}
      {favOpen && p.favorites.map((f) => node("fav" + f, f, baseName(f), <LocationIcon kind="favorite" />, 0, true))}
      {favOpen && p.favorites.length === 0 && (
        <div className="nav-hint">Right-click a folder and choose <b>Add to Favourites</b>.</div>
      )}

      {p.savedSearches.length > 0 && (
        <>
          <div className="nav-sep" />
          {group(savedOpen, () => setSavedOpen(!savedOpen), <Search20Regular />, "Saved searches")}
          {savedOpen && p.savedSearches.map((s) => (
            <button key={s.id} className="nav-item" style={{ paddingLeft: 24 }} onClick={() => p.onOpenSaved(s)} title={`"${s.query}" in ${s.root}`}>
              <Search20Regular style={{ color: "var(--muted)" }} />
              <span>{s.name}</span>
              <span className="nav-eject" role="button" title="Remove this saved search" onClick={(e) => { e.stopPropagation(); p.onRemoveSaved(s.id); }}>
                <Dismiss16Regular />
              </span>
            </button>
          ))}
        </>
      )}

      <div className="nav-sep" />
      {group(tagsOpen, () => setTagsOpen(!tagsOpen), <Circle12Filled style={{ color: "#8E8E93", width: 20 }} />, "Tags")}
      {tagsOpen && TAG_COLORS.map((t) => (
        <button key={t.name} className={"nav-item" + (p.current === "::tag:" + t.name ? " selected" : "")} style={{ paddingLeft: 24 }} onClick={() => p.onOpenTag(t.name)}>
          <Circle12Filled style={{ color: t.hex, width: 20 }} />
          <span>{t.name}</span>
        </button>
      ))}

      {ctx && (
        <Menu open positioning={pointMenu(target)} onOpenChange={(_, d) => { if (!d.open) setCtx(null); }}>
          <MenuPopover>
            <MenuList>
              <MenuItem icon={<Open20Regular />} onClick={() => p.onNavigate(ctx.path)}>Open</MenuItem>
              <MenuItem icon={<TabAdd20Regular />} onClick={() => p.onOpenInNewTab(ctx.path)}>Open in new tab</MenuItem>
              <MenuItem icon={<WindowNew20Regular />} onClick={() => p.onOpenInNewWindow(ctx.path)}>Open in new window</MenuItem>
              <MenuDivider />
              {ctx.favorite ? (
                <>
                  <MenuItem icon={<ArrowUp20Regular />} disabled={favIndex <= 0} onClick={() => p.onMoveFavorite(ctx.path, -1)}>Move up</MenuItem>
                  <MenuItem icon={<ArrowDown20Regular />} disabled={favIndex >= p.favorites.length - 1} onClick={() => p.onMoveFavorite(ctx.path, 1)}>Move down</MenuItem>
                  <MenuItem icon={<StarDismiss20Regular />} onClick={() => p.onRemoveFavorite(ctx.path)}>Remove from Favourites</MenuItem>
                </>
              ) : (
                <MenuItem icon={<StarAdd20Regular />} disabled={p.favorites.includes(ctx.path)} onClick={() => p.onAddFavorite(ctx.path)}>
                  Add to Favourites
                </MenuItem>
              )}
              {ctx.volume && !ctx.volume.is_boot && (
                <>
                  <MenuDivider />
                  <MenuItem icon={<Broom20Regular />} onClick={() => p.onCleanDrive(ctx.volume!)}>Remove Mac clutter files…</MenuItem>
                </>
              )}
              {ctx.volume?.ejectable && (
                <MenuItem icon={<ArrowEject20Regular />} onClick={() => p.onEject(ctx.volume!)}>Eject</MenuItem>
              )}
            </MenuList>
          </MenuPopover>
        </Menu>
      )}
    </nav>
  );
}

const CLOUD_COLORS: Record<CloudPlace["kind"], string> = {
  icloud: "#3B9EF5", gdrive: "#1FA463", dropbox: "#0061FF", onedrive: "#0078D4", box: "#0061D5", other: "#6B7280",
};
function CloudIcon({ kind }: { kind: CloudPlace["kind"] }) {
  return <Cloud20Filled style={{ color: CLOUD_COLORS[kind] ?? CLOUD_COLORS.other }} />;
}
