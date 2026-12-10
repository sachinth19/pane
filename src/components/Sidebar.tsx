import { useState } from "react";
import { Menu, MenuPopover, MenuList, MenuItem, MenuDivider } from "@fluentui/react-components";
import type { PositioningVirtualElement } from "@fluentui/react-components";
import {
  ChevronDown12Regular, ChevronRight12Regular, Laptop20Regular, Star20Regular, Open20Regular,
  TabAdd20Regular, StarAdd20Regular, StarDismiss20Regular, ArrowUp20Regular, ArrowDown20Regular,
  ArrowEject20Regular,
} from "@fluentui/react-icons";
import type { Location, Volume } from "../api";
import { LocationIcon, FavoriteStar, DriveIcon } from "../fileIcons";
import { baseName, THIS_PC } from "../format";

interface Props {
  locations: Location[];
  volumes: Volume[];
  favorites: string[];
  onEject: (v: Volume) => void;
  current: string;
  onNavigate: (path: string) => void;
  onOpenInNewTab: (path: string) => void;
  onAddFavorite: (path: string) => void;
  onRemoveFavorite: (path: string) => void;
  onMoveFavorite: (path: string, delta: number) => void;
}

interface Ctx { x: number; y: number; path: string; favorite: boolean; volume?: Volume }

/** Navigation pane: Quick access, This PC (Home, Applications, drives) and the user's Favourites. */
export function Sidebar(p: Props) {
  const [quickOpen, setQuickOpen] = useState(true);
  const [pcOpen, setPcOpen] = useState(true);
  const [favOpen, setFavOpen] = useState(true);
  const [ctx, setCtx] = useState<Ctx | null>(null);
  // Home and Applications sit under This PC, next to the drives.
  const quick = p.locations.filter((l) => l.kind !== "drive" && l.kind !== "home" && l.kind !== "applications");
  const pcPlaces = ["home", "applications"].flatMap((k) => p.locations.filter((l) => l.kind === k));
  const item = (key: string, path: string, label: string, icon: React.ReactNode, favorite = false, volume?: Volume) => (
    <button
      key={key}
      className={"nav-item" + (path === p.current ? " selected" : "")}
      data-drop={path}
      style={{ paddingLeft: 24 }}
      onClick={() => p.onNavigate(path)}
      onMouseDown={(e) => { if (e.button === 1) { e.preventDefault(); p.onOpenInNewTab(path); } }}
      onContextMenu={(e) => { e.preventDefault(); setCtx({ x: e.clientX, y: e.clientY, path, favorite, volume }); }}
      title={path}
    >
      {icon}
      <span>{label}</span>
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
      {quickOpen && quick.map((l) => item(l.kind + l.path, l.path, l.name, <LocationIcon kind={l.kind} />))}

      <div className="nav-sep" />

      {group(pcOpen, () => setPcOpen(!pcOpen), <Laptop20Regular style={{ color: "#0067C0" }} />, "This PC", { path: THIS_PC })}
      {pcOpen && pcPlaces.map((l) => item(l.kind + l.path, l.path, l.name, <LocationIcon kind={l.kind} />))}
      {pcOpen && p.volumes.map((v) => item("drive" + v.path, v.path, v.name, <DriveIcon kind={v.kind} />, false, v))}

      <div className="nav-sep" />

      {group(favOpen, () => setFavOpen(!favOpen), <FavoriteStar />, "Favourites", { fav: true })}
      {favOpen && p.favorites.map((f) => item("fav" + f, f, baseName(f), <LocationIcon kind="favorite" />, true))}
      {favOpen && p.favorites.length === 0 && (
        <div className="nav-hint">Right-click a folder and choose <b>Add to Favourites</b>.</div>
      )}

      {ctx && (
        <Menu open positioning={{ target, position: "below", align: "start" }} onOpenChange={(_, d) => { if (!d.open) setCtx(null); }}>
          <MenuPopover>
            <MenuList>
              <MenuItem icon={<Open20Regular />} onClick={() => p.onNavigate(ctx.path)}>Open</MenuItem>
              <MenuItem icon={<TabAdd20Regular />} onClick={() => p.onOpenInNewTab(ctx.path)}>Open in new tab</MenuItem>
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
              {ctx.volume?.ejectable && (
                <>
                  <MenuDivider />
                  <MenuItem icon={<ArrowEject20Regular />} onClick={() => p.onEject(ctx.volume!)}>Eject</MenuItem>
                </>
              )}
            </MenuList>
          </MenuPopover>
        </Menu>
      )}
    </nav>
  );
}
