import {
  Menu, MenuTrigger, MenuPopover, MenuList, MenuItem, MenuItemRadio, MenuDivider, MenuGroupHeader,
  MenuItemCheckbox,
} from "@fluentui/react-components";
import {
  AddCircle20Regular, Cut20Regular, Copy20Regular, ClipboardPaste20Regular, Rename20Regular,
 Delete20Regular, ArrowSort20Regular, Grid20Regular, MoreHorizontal20Regular,
  FolderAdd20Regular, DocumentAdd20Regular, TextBulletListLtr20Regular, ChevronDown12Regular,
  Info20Regular, Eye20Regular, ArrowUndo20Regular,
} from "@fluentui/react-icons";
import type { SortKey, ViewMode } from "../types";

interface Props {
  hasSelection: boolean;
  singleSelection: boolean;
  canPaste: boolean;
  sortKey: SortKey;
  sortAsc: boolean;
  view: ViewMode;
  showHidden: boolean;
  onNewFolder: () => void;
  onNewFile: () => void;
  onCut: () => void;
  onCopy: () => void;
  onPaste: () => void;
  onRename: () => void;
  onDelete: () => void;
  onSort: (k: SortKey, asc: boolean) => void;
  onView: (v: ViewMode) => void;
  onToggleHidden: () => void;
  onSelectAll: () => void;
  onProperties: () => void;
  detailsOpen: boolean;
  canUndo: boolean;
  canCreate: boolean;
  onUndo: () => void;
  onToggleDetails: () => void;
}

const SORTS: [SortKey, string][] = [["name", "Name"], ["modified", "Date modified"], ["type", "Type"], ["size", "Size"]];

/** The Windows 11 Explorer command bar. */
export function CommandBar(p: Props) {
  return (
    <div className="commandbar">
      <Menu>
        <MenuTrigger>
          <button className="cmd primary" disabled={!p.canCreate}><AddCircle20Regular /><span>New</span><ChevronDown12Regular /></button>
        </MenuTrigger>
        <MenuPopover>
          <MenuList>
            <MenuItem icon={<FolderAdd20Regular />} secondaryContent="Ctrl+Shift+N" onClick={p.onNewFolder}>Folder</MenuItem>
            <MenuDivider />
            <MenuItem icon={<DocumentAdd20Regular />} onClick={p.onNewFile}>Text Document</MenuItem>
          </MenuList>
        </MenuPopover>
      </Menu>

      <div className="cmd-divider" />

      <button className="cmd icon" disabled={!p.hasSelection} onClick={p.onCut} title="Cut (Ctrl+X)"><Cut20Regular /></button>
      <button className="cmd icon" disabled={!p.hasSelection} onClick={p.onCopy} title="Copy (Ctrl+C)"><Copy20Regular /></button>
      <button className="cmd icon" disabled={!p.canPaste} onClick={p.onPaste} title="Paste (Ctrl+V)"><ClipboardPaste20Regular /></button>
      <button className="cmd icon" disabled={!p.singleSelection} onClick={p.onRename} title="Rename (F2)"><Rename20Regular /></button>
      <button className="cmd icon" disabled={!p.hasSelection} onClick={p.onDelete} title="Delete (Delete)"><Delete20Regular /></button>

      <div className="cmd-divider" />

      <Menu
        checkedValues={{ sort: [p.sortKey], dir: [p.sortAsc ? "asc" : "desc"] }}
        onCheckedValueChange={(_, d) => {
          if (d.name === "sort") p.onSort(d.checkedItems[0] as SortKey, p.sortAsc);
          else p.onSort(p.sortKey, d.checkedItems[0] === "asc");
        }}
      >
        <MenuTrigger>
          <button className="cmd"><ArrowSort20Regular /><span>Sort</span><ChevronDown12Regular /></button>
        </MenuTrigger>
        <MenuPopover>
          <MenuList>
            {SORTS.map(([k, label]) => <MenuItemRadio key={k} name="sort" value={k}>{label}</MenuItemRadio>)}
            <MenuDivider />
            <MenuItemRadio name="dir" value="asc">Ascending</MenuItemRadio>
            <MenuItemRadio name="dir" value="desc">Descending</MenuItemRadio>
          </MenuList>
        </MenuPopover>
      </Menu>

      <Menu
        checkedValues={{ view: [p.view], show: p.showHidden ? ["hidden"] : [] }}
        onCheckedValueChange={(_, d) => {
          if (d.name === "view") p.onView(d.checkedItems[0] as ViewMode);
          else p.onToggleHidden();
        }}
      >
        <MenuTrigger>
          <button className="cmd"><Grid20Regular /><span>View</span><ChevronDown12Regular /></button>
        </MenuTrigger>
        <MenuPopover>
          <MenuList>
            <MenuItemRadio name="view" value="icons" icon={<Grid20Regular />}>Large icons</MenuItemRadio>
            <MenuItemRadio name="view" value="details" icon={<TextBulletListLtr20Regular />}>Details</MenuItemRadio>
            <MenuDivider />
            <MenuGroupHeader>Show</MenuGroupHeader>
            <MenuItemCheckbox name="show" value="hidden" icon={<Eye20Regular />}>Hidden items</MenuItemCheckbox>
          </MenuList>
        </MenuPopover>
      </Menu>

      <Menu>
        <MenuTrigger>
          <button className="cmd icon" title="See more"><MoreHorizontal20Regular /></button>
        </MenuTrigger>
        <MenuPopover>
          <MenuList>
            <MenuItem icon={<ArrowUndo20Regular />} secondaryContent="Ctrl+Z" disabled={!p.canUndo} onClick={p.onUndo}>Undo</MenuItem>
            <MenuItem secondaryContent="Ctrl+A" onClick={p.onSelectAll}>Select all</MenuItem>
            <MenuDivider />
            <MenuItem icon={<Info20Regular />} secondaryContent="Alt+Enter" onClick={p.onProperties}>Properties</MenuItem>
          </MenuList>
        </MenuPopover>
      </Menu>

      <div className="cmd-spacer" />
      <button className={"cmd" + (p.detailsOpen ? " on" : "")} onClick={p.onToggleDetails} title="Details pane (Alt+Shift+P)"><Info20Regular /><span>Details</span></button>
    </div>
  );
}
