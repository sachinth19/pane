import { Menu, MenuTrigger, MenuPopover, MenuList, MenuItem, MenuDivider, Spinner } from "@fluentui/react-components";
import type { PositioningVirtualElement } from "@fluentui/react-components";
import {
  Open20Regular, Cut20Regular, Copy20Regular, ClipboardPaste20Regular, Rename20Regular,
  Delete20Regular, Info20Regular, FolderAdd20Regular, DocumentAdd20Regular, ArrowClockwise20Regular,
  DocumentCopy20Regular, AppsList20Regular, AppGeneric20Regular, TabAdd20Regular, StarAdd20Regular,
  StarDismiss20Regular, ArrowUndo20Regular, FolderOpen20Regular, WindowConsole20Regular, Code20Regular,
  FolderZip20Regular, ArrowExportUp20Regular, DocumentText20Regular, Table20Regular, SlideText20Regular,
  TextDescription20Regular, AddCircle20Regular, AppsListDetail20Regular,
} from "@fluentui/react-icons";
import type { AppInfo, NewFileKind } from "../api";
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
  onNewKind: (kind: NewFileKind) => void;
  devApps: { vscode: boolean; iterm: boolean };
  /** Terminal / iTerm / VS Code at the selected item (or this folder, from the background menu). */
  onOpenIn: (app: "terminal" | "iterm" | "vscode") => void;
  /** Exactly one archive (.zip, .rar, .7z, .tar…) is selected. */
  isArchive: boolean;
  /** Exactly one app is selected. */
  isApp: boolean;
  onUninstall: () => void;
  onExtract: () => void;
  onCompress: () => void;
}

/** New ▸ submenu, like Windows: folder plus common document types. */
export function NewMenu({ onNewFolder, onNewKind, label = "New" }: { onNewFolder: () => void; onNewKind: (k: NewFileKind) => void; label?: string }) {
  return (
    <Menu positioning={{ position: "after", align: "top" }}>
      <MenuTrigger disableButtonEnhancement>
        <MenuItem icon={<AddCircle20Regular />}>{label}</MenuItem>
      </MenuTrigger>
      <MenuPopover>
        <MenuList>
          <MenuItem icon={<FolderAdd20Regular />} secondaryContent="Ctrl+Shift+N" onClick={onNewFolder}>Folder</MenuItem>
          <MenuDivider />
          <NewItems onNewKind={onNewKind} />
        </MenuList>
      </MenuPopover>
    </Menu>
  );
}

export function NewItems({ onNewKind }: { onNewKind: (k: NewFileKind) => void }) {
  return (
    <>
      <MenuItem icon={<DocumentText20Regular style={{ color: "#185ABD" }} />} onClick={() => onNewKind("docx")}>Microsoft Word Document</MenuItem>
      <MenuItem icon={<Table20Regular style={{ color: "#107C41" }} />} onClick={() => onNewKind("xlsx")}>Microsoft Excel Worksheet</MenuItem>
      <MenuItem icon={<SlideText20Regular style={{ color: "#C43E1C" }} />} onClick={() => onNewKind("pptx")}>Microsoft PowerPoint Presentation</MenuItem>
      <MenuDivider />
      <MenuItem icon={<DocumentAdd20Regular />} onClick={() => onNewKind("txt")}>Text Document</MenuItem>
      <MenuItem icon={<TextDescription20Regular />} onClick={() => onNewKind("md")}>Markdown File</MenuItem>
      <MenuItem icon={<DocumentText20Regular />} onClick={() => onNewKind("rtf")}>Rich Text Document</MenuItem>
    </>
  );
}

/** "Open in Terminal" and, when installed, iTerm and VS Code. */
function OpenIn({ devApps, onOpenIn, here }: { devApps: { vscode: boolean; iterm: boolean }; onOpenIn: Props["onOpenIn"]; here?: boolean }) {
  return (
    <>
      <MenuItem icon={<WindowConsole20Regular />} onClick={() => onOpenIn("terminal")}>Open in Terminal{here ? " here" : ""}</MenuItem>
      {devApps.iterm && <MenuItem icon={<WindowConsole20Regular />} onClick={() => onOpenIn("iterm")}>Open in iTerm{here ? " here" : ""}</MenuItem>}
      {devApps.vscode && <MenuItem icon={<Code20Regular />} onClick={() => onOpenIn("vscode")}>Open in VS Code</MenuItem>}
    </>
  );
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
            {p.isArchive && <MenuItem icon={<ArrowExportUp20Regular />} onClick={p.onExtract}>Extract here</MenuItem>}
            {p.isApp && <MenuItem icon={<AppsListDetail20Regular />} onClick={p.onUninstall}>Uninstall…</MenuItem>}
            <MenuItem icon={<FolderZip20Regular />} onClick={p.onCompress}>Compress to ZIP file…</MenuItem>
            {p.single && <OpenIn devApps={p.devApps} onOpenIn={p.onOpenIn} />}
            {p.singleFolder && (
              p.isFavorite
                ? <MenuItem icon={<StarDismiss20Regular />} onClick={p.onToggleFavorite}>Remove from Favourites</MenuItem>
                : <MenuItem icon={<StarAdd20Regular />} onClick={p.onToggleFavorite}>Add to Favourites</MenuItem>
            )}
            <MenuDivider />
            <MenuItem icon={<Cut20Regular />} secondaryContent="Ctrl+X" onClick={p.onCut}>Cut</MenuItem>
            <MenuItem icon={<Copy20Regular />} secondaryContent="Ctrl+C" onClick={p.onCopy}>Copy</MenuItem>
            <MenuItem icon={<Rename20Regular />} secondaryContent="F2" onClick={p.onRename}>{p.single ? "Rename" : "Rename…"}</MenuItem>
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
            <NewMenu onNewFolder={p.onNewFolder} onNewKind={p.onNewKind} />
            <OpenIn devApps={p.devApps} onOpenIn={p.onOpenIn} here />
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
