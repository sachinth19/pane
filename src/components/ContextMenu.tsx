import { Menu, MenuTrigger, MenuPopover, MenuList, MenuItem, MenuDivider, Spinner } from "@fluentui/react-components";
import type { PositioningVirtualElement } from "@fluentui/react-components";
import {
  Open20Regular, Cut20Regular, Copy20Regular, ClipboardPaste20Regular, Rename20Regular,
  Delete20Regular, Info20Regular, FolderAdd20Regular, DocumentAdd20Regular, ArrowClockwise20Regular,
  DocumentCopy20Regular, AppsList20Regular, AppGeneric20Regular, TabAdd20Regular, StarAdd20Regular,
  StarDismiss20Regular, ArrowUndo20Regular, FolderOpen20Regular,
} from "@fluentui/react-icons";
import type { AppInfo } from "../api";
import { AppIcon } from "../fileIcons";

export interface ContextMenuState { x: number; y: number; onItem: boolean }

interface Props {
  state: ContextMenuState | null;
  canPaste: boolean;
  single: boolean;
  /** Every selected item is a file (not a folder): show "Open with". */
  filesOnly: boolean;
  /** Exactly one folder is selected: show tab and favourite actions. */
  singleFolder: boolean;
  isFavorite: boolean;
  currentIsFavorite: boolean;
  openWithApps: AppInfo[] | null;
  undoLabel: string | null;
  inSearch: boolean;
  onOpenLocation: () => void;
  onUndo: () => void;
  onClose: () => void;
  onOpen: () => void;
  onOpenWith: (appPath: string) => void;
  onChooseApp: () => void;
  onOpenInNewTab: () => void;
  onToggleFavorite: () => void;
  onToggleCurrentFavorite: () => void;
  onCut: () => void;
  onCopy: () => void;
  onPaste: () => void;
  onRename: () => void;
  onDelete: () => void;
  onCopyPath: () => void;
  onProperties: () => void;
  onNewFolder: () => void;
  onNewFile: () => void;
  onRefresh: () => void;
}

/** Right-click menu shown at the mouse position. */
export function ContextMenu(p: Props) {
  if (!p.state) return null;
  const { x, y } = p.state;
  const target: PositioningVirtualElement = {
    getBoundingClientRect: () => ({ x, y, top: y, left: x, bottom: y, right: x, width: 0, height: 0 }),
  };

  const openWith = p.filesOnly && (
    <Menu positioning={{ position: "after", align: "top" }}>
      <MenuTrigger disableButtonEnhancement>
        <MenuItem icon={<AppsList20Regular />}>Open with</MenuItem>
      </MenuTrigger>
      <MenuPopover>
        <MenuList>
          {p.openWithApps == null ? (
            <MenuItem disabled icon={<Spinner size="extra-tiny" />}>Finding apps…</MenuItem>
          ) : (
            p.openWithApps.map((a) => (
              <MenuItem
                key={a.path}
                icon={<AppIcon path={a.path} />}
                secondaryContent={a.is_default ? "Default" : undefined}
                onClick={() => p.onOpenWith(a.path)}
              >
                {a.name}
              </MenuItem>
            ))
          )}
          {p.openWithApps != null && p.openWithApps.length > 0 && <MenuDivider />}
          <MenuItem icon={<AppGeneric20Regular />} onClick={p.onChooseApp}>Choose another app</MenuItem>
        </MenuList>
      </MenuPopover>
    </Menu>
  );

  return (
    <Menu open positioning={{ target, position: "below", align: "start" }} onOpenChange={(_, d) => { if (!d.open) p.onClose(); }}>
      <MenuPopover>
        {p.state.onItem ? (
          <MenuList>
            <MenuItem icon={<Open20Regular />} secondaryContent="Enter" onClick={p.onOpen}><b>Open</b></MenuItem>
            {p.singleFolder && <MenuItem icon={<TabAdd20Regular />} onClick={p.onOpenInNewTab}>Open in new tab</MenuItem>}
            {p.inSearch && p.single && <MenuItem icon={<FolderOpen20Regular />} onClick={p.onOpenLocation}>Open file location</MenuItem>}
            {openWith}
            {p.singleFolder && (
              p.isFavorite
                ? <MenuItem icon={<StarDismiss20Regular />} onClick={p.onToggleFavorite}>Remove from Favourites</MenuItem>
                : <MenuItem icon={<StarAdd20Regular />} onClick={p.onToggleFavorite}>Add to Favourites</MenuItem>
            )}
            <MenuDivider />
            <MenuItem icon={<Cut20Regular />} secondaryContent="Ctrl+X" onClick={p.onCut}>Cut</MenuItem>
            <MenuItem icon={<Copy20Regular />} secondaryContent="Ctrl+C" onClick={p.onCopy}>Copy</MenuItem>
            <MenuItem icon={<Rename20Regular />} secondaryContent="F2" disabled={!p.single} onClick={p.onRename}>Rename</MenuItem>
            <MenuItem icon={<Delete20Regular />} secondaryContent="Delete" onClick={p.onDelete}>Delete</MenuItem>
            <MenuDivider />
            <MenuItem icon={<DocumentCopy20Regular />} secondaryContent="Ctrl+Shift+C" onClick={p.onCopyPath}>Copy as path</MenuItem>
            <MenuItem icon={<Info20Regular />} secondaryContent="Alt+Enter" onClick={p.onProperties}>Properties</MenuItem>
          </MenuList>
        ) : (
          <MenuList>
            <MenuItem icon={<ArrowClockwise20Regular />} secondaryContent="F5" onClick={p.onRefresh}>Refresh</MenuItem>
            <MenuDivider />
            <MenuItem icon={<ClipboardPaste20Regular />} secondaryContent="Ctrl+V" disabled={!p.canPaste} onClick={p.onPaste}>Paste</MenuItem>
            {p.undoLabel && <MenuItem icon={<ArrowUndo20Regular />} secondaryContent="Ctrl+Z" onClick={p.onUndo}>{p.undoLabel}</MenuItem>}
            <MenuDivider />
            <MenuItem icon={<FolderAdd20Regular />} secondaryContent="Ctrl+Shift+N" onClick={p.onNewFolder}>New folder</MenuItem>
            <MenuItem icon={<DocumentAdd20Regular />} onClick={p.onNewFile}>New Text Document</MenuItem>
            <MenuDivider />
            {p.currentIsFavorite
              ? <MenuItem icon={<StarDismiss20Regular />} onClick={p.onToggleCurrentFavorite}>Remove this folder from Favourites</MenuItem>
              : <MenuItem icon={<StarAdd20Regular />} onClick={p.onToggleCurrentFavorite}>Add this folder to Favourites</MenuItem>}
            <MenuItem icon={<Info20Regular />} onClick={p.onProperties}>Properties</MenuItem>
          </MenuList>
        )}
      </MenuPopover>
    </Menu>
  );
}
