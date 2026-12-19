import { pointMenu } from "../menuPos";
import { useEffect, useState } from "react";
import { Menu, MenuPopover, MenuList, MenuItem, MenuDivider } from "@fluentui/react-components";
import type { PositioningVirtualElement } from "@fluentui/react-components";
import {
  ChevronDown12Regular, ChevronRight12Regular, Open20Regular, TabAdd20Regular, ArrowEject20Regular,
  StarAdd20Regular, Broom20Regular,
} from "@fluentui/react-icons";
import type { Location, Volume } from "../api";
import { DriveIcon, LocationIconLarge } from "../fileIcons";
import { baseName, sizeDrive } from "../format";

interface Props {
  folders: Location[];
  home?: Location;
  volumes: Volume[];
  favorites: string[];
  onOpen: (path: string) => void;
  onOpenInNewTab: (path: string) => void;
  onEject: (v: Volume) => void;
  onAddFavorite: (path: string) => void;
  onCleanDrive: (v: Volume) => void;
}

interface Ctx { x: number; y: number; path: string; volume?: Volume }

/** Windows-style "This PC": main folders, then drives with how full they are. */
export function ThisPCView(p: Props) {
  const [selected, setSelected] = useState<string | null>(null);
  const [open, setOpen] = useState({ folders: true, drives: true, network: true });
  const [ctx, setCtx] = useState<Ctx | null>(null);
  // Clicking into another app closes the menu, like a native one.
  useEffect(() => {
    const onBlur = () => setCtx(null);
    window.addEventListener("blur", onBlur);
    return () => window.removeEventListener("blur", onBlur);
  }, []);
  const local = p.volumes.filter((v) => v.kind !== "network");
  const network = p.volumes.filter((v) => v.kind === "network");

  const section = (key: keyof typeof open, title: string, count: number, body: React.ReactNode) => (
    <section className="pc-section">
      <button className="pc-heading" onClick={() => setOpen((o) => ({ ...o, [key]: !o[key] }))}>
        {open[key] ? <ChevronDown12Regular /> : <ChevronRight12Regular />}
        <span>{title} ({count})</span>
        <span className="pc-rule" />
      </button>
      {open[key] && body}
    </section>
  );

  const common = (path: string, volume?: Volume) => ({
    "data-drop": path,
    className: selected === path ? " selected" : "",
    onMouseDown: (e: React.MouseEvent) => { if (e.button !== 1) setSelected(path); },
    onDoubleClick: () => p.onOpen(path),
    onKeyDown: (e: React.KeyboardEvent) => { if (e.key === "Enter") p.onOpen(path); },
    onContextMenu: (e: React.MouseEvent) => { e.preventDefault(); setSelected(path); setCtx({ x: e.clientX, y: e.clientY, path, volume }); },
    title: path,
    tabIndex: 0,
  });

  const drive = (v: Volume) => {
    const used = v.total > 0 ? 1 - v.free / v.total : 0;
    const c = common(v.path, v);
    return (
      <div key={v.path} {...c} className={"pc-drive" + c.className}>
        <DriveIcon kind={v.kind} size={44} />
        <div className="pc-drive-info">
          <div className="pc-drive-name">{v.name}</div>
          {v.total > 0 && (
            <>
              <div className="pc-bar"><div className={"pc-bar-fill" + (used > 0.9 ? " full" : "")} style={{ width: `${Math.round(used * 100)}%` }} /></div>
              <div className="pc-drive-free">{sizeDrive(v.free)} free of {sizeDrive(v.total)}</div>
            </>
          )}
        </div>
      </div>
    );
  };

  const homeTile = (h: Location) => {
    const c = common(h.path);
    return (
      <div key={h.path} {...c} className={"pc-drive" + c.className}>
        <LocationIconLarge kind="home" size={44} />
        <div className="pc-drive-info">
          <div className="pc-drive-name">Home</div>
          <div className="pc-drive-free">{baseName(h.path)}</div>
        </div>
      </div>
    );
  };

  const target: PositioningVirtualElement | undefined = ctx ? {
    getBoundingClientRect: () => ({ x: ctx.x, y: ctx.y, top: ctx.y, left: ctx.x, bottom: ctx.y, right: ctx.x, width: 0, height: 0 }),
  } : undefined;

  return (
    <div className="file-area pc-view" onMouseDown={(e) => { if (e.target === e.currentTarget) setSelected(null); }}>
      {section("folders", "Folders", p.folders.length, (
        <div className="pc-grid">
          {p.folders.map((f) => {
            const c = common(f.path);
            return (
              <div key={f.path} {...c} className={"pc-folder" + c.className}>
                <LocationIconLarge kind={f.kind} size={36} />
                <span>{f.name}</span>
              </div>
            );
          })}
        </div>
      ))}
      {section("drives", "Devices and drives", local.length + (p.home ? 1 : 0), <div className="pc-grid">{p.home && homeTile(p.home)}{local.map(drive)}</div>)}
      {network.length > 0 && section("network", "Network locations", network.length, <div className="pc-grid">{network.map(drive)}</div>)}

      {ctx && (
        <Menu open positioning={pointMenu(target)} onOpenChange={(_, d) => { if (!d.open) setCtx(null); }}>
          <MenuPopover>
            <MenuList>
              <MenuItem icon={<Open20Regular />} onClick={() => p.onOpen(ctx.path)}><b>Open</b></MenuItem>
              <MenuItem icon={<TabAdd20Regular />} onClick={() => p.onOpenInNewTab(ctx.path)}>Open in new tab</MenuItem>
              {!ctx.volume && !p.favorites.includes(ctx.path) && (
                <MenuItem icon={<StarAdd20Regular />} onClick={() => p.onAddFavorite(ctx.path)}>Add to Favourites</MenuItem>
              )}
              {ctx.volume && !ctx.volume.is_boot && (
                <>
                  <MenuDivider />
                  <MenuItem icon={<Broom20Regular />} onClick={() => p.onCleanDrive(ctx.volume!)}>Remove Mac clutter files…</MenuItem>
                </>
              )}
              {ctx.volume?.ejectable && <MenuItem icon={<ArrowEject20Regular />} onClick={() => p.onEject(ctx.volume!)}>Eject</MenuItem>}
            </MenuList>
          </MenuPopover>
        </Menu>
      )}
    </div>
  );
}
