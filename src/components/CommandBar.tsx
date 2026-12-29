import { keyLabel } from "../keymap";
import { DROP_MENU } from "../menuPos";
import {
  Menu, MenuTrigger, MenuPopover, MenuList, MenuItem, MenuItemRadio, MenuDivider, MenuGroupHeader,
  MenuItemCheckbox,
} from "@fluentui/react-components";
import {
  AddCircle20Regular, Cut20Regular, Copy20Regular, ClipboardPaste20Regular, Rename20Regular,
 Delete20Regular, ArrowSort20Regular, Grid20Regular, MoreHorizontal20Regular,
  FolderAdd20Regular, TextBulletListLtr20Regular, ChevronDown12Regular,
  Info20Regular, Stack20Regular, Flowchart20Regular, Eye20Regular, ArrowUndo20Regular, AppsList20Regular, SplitVertical20Regular,
  DocumentCopy20Regular, DataPie20Regular, ArrowSync20Regular, Settings20Regular, TabArrowLeft20Regular,
  History20Regular,
  TextBulletListTree20Regular,
} from "@fluentui/react-icons";
import { NewItems } from "./ContextMenu";
import {
  WindowConsole20Regular, Filter20Regular, LayerDiagonal20Regular, Broom20Regular, Globe20Regular, Search20Regular,
  ColumnTriple20Regular, Image20Regular, WindowNew20Regular,
} from "@fluentui/react-icons";
import type { ExtraColumn } from "../settings";
import type { NewFileKind } from "../api";
import type { GroupBy, SortKey, ViewMode } from "../types";
import { VIEW_ORDER, VIEW_LABELS } from "../types";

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
  /** Flat view: every file from the subfolders in one list. */
  flat: boolean;
  onToggleFlat: () => void;
  onSelectAll: () => void;
  onProperties: () => void;
  detailsOpen: boolean;
  canUndo: boolean;
  canCreate: boolean;
  onUndo: () => void;
  onToggleDetails: () => void;
  stackOpen: boolean;
  groupBy: GroupBy;
  onGroupBy: (g: GroupBy) => void;
  /** Showing search results (Group by Folder only makes sense there). */
  searching: boolean;
  onToggleStack: () => void;
  onNewKind: (kind: NewFileKind) => void;
  split: boolean;
  onToggleSplit: () => void;
  canReopenTab: boolean;
  onReopenTab: () => void;
  /** Scans need a real folder (not This PC). */
  canScan: boolean;
  onDuplicates: () => void;
  onBigFiles: () => void;
  onCheckUpdates: () => void;
  onOptions: () => void;
  onNewWindow: () => void;
  terminal: boolean;
  onToggleTerminal: () => void;
  filters: boolean;
  onToggleFilters: () => void;
  onOrganise: () => void;
  onOrphans: () => void;
  onActivityLog: () => void;
  onRules: () => void;
  onConnect: () => void;
  onPalette: () => void;
  columns: ExtraColumn[];
  onToggleColumn: (c: ExtraColumn) => void;
}

const EXTRA: [ExtraColumn, string][] = [["created", "Date created"], ["tags", "Tags"], ["dimensions", "Dimensions"], ["duration", "Length"]];

const SORTS: [SortKey, string][] = [["name", "Name"], ["modified", "Date modified"], ["type", "Type"], ["size", "Size"]];

/** The Windows 11 Explorer command bar. */
export function CommandBar(p: Props) {
  return (
    <div className="commandbar">
      <Menu positioning={DROP_MENU}>
        <MenuTrigger>
          <button className="cmd primary" disabled={!p.canCreate}><AddCircle20Regular /><span>New</span><ChevronDown12Regular /></button>
        </MenuTrigger>
        <MenuPopover>
          <MenuList>
            <MenuItem icon={<FolderAdd20Regular />} secondaryContent="Ctrl+Shift+N" onClick={p.onNewFolder}>Folder</MenuItem>
            <MenuDivider />
            <NewItems onNewKind={p.onNewKind} />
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
        positioning={DROP_MENU}
        checkedValues={{ sort: [p.sortKey], dir: [p.sortAsc ? "asc" : "desc"], group: [p.groupBy] }}
        onCheckedValueChange={(_, d) => {
          if (d.name === "group") p.onGroupBy(d.checkedItems[0] as GroupBy);
          else if (d.name === "sort") p.onSort(d.checkedItems[0] as SortKey, p.sortAsc);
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
            <MenuDivider />
            <MenuGroupHeader>Group by</MenuGroupHeader>
            <MenuItemRadio name="group" value="none">(None)</MenuItemRadio>
            <MenuItemRadio name="group" value="date">Date modified</MenuItemRadio>
            <MenuItemRadio name="group" value="type">Type</MenuItemRadio>
            <MenuItemRadio name="group" value="size">Size</MenuItemRadio>
            <MenuItemRadio name="group" value="name">Name</MenuItemRadio>
            <MenuItemRadio name="group" value="folder" disabled={!p.searching}>Folder (search results)</MenuItemRadio>
          </MenuList>
        </MenuPopover>
      </Menu>

      <Menu
        positioning={DROP_MENU}
        checkedValues={{ view: [p.view], show: [...(p.showHidden ? ["hidden"] : []), ...(p.flat ? ["flat"] : [])], cols: p.columns }}
        onCheckedValueChange={(_, d) => {
          if (d.name === "view") p.onView(d.checkedItems[0] as ViewMode);
          else if (d.name === "cols") {
            const now = d.checkedItems as ExtraColumn[];
            const changed = EXTRA.map((e) => e[0]).find((c) => now.includes(c) !== p.columns.includes(c));
            if (changed) p.onToggleColumn(changed);
          } else if (d.checkedItems.includes("hidden") !== p.showHidden) p.onToggleHidden();
          else p.onToggleFlat();
        }}
      >
        <MenuTrigger>
          <button className="cmd"><Grid20Regular /><span>View</span><ChevronDown12Regular /></button>
        </MenuTrigger>
        <MenuPopover>
          <MenuList>
            {VIEW_ORDER.map((v) => (
              <MenuItemRadio key={v} name="view" value={v}
                icon={v === "details" ? <TextBulletListLtr20Regular /> : v === "list" || v === "small" ? <AppsList20Regular /> : <Grid20Regular />}>
                {VIEW_LABELS[v]}
              </MenuItemRadio>
            ))}
            <MenuDivider />
            <MenuItemRadio name="view" value="columns" icon={<ColumnTriple20Regular />}>{VIEW_LABELS.columns}</MenuItemRadio>
            <MenuItemRadio name="view" value="gallery" icon={<Image20Regular />}>{VIEW_LABELS.gallery}</MenuItemRadio>
            <MenuDivider />
            <MenuGroupHeader>Show</MenuGroupHeader>
            <MenuItemCheckbox name="show" value="hidden" icon={<Eye20Regular />}>Hidden items</MenuItemCheckbox>
            <MenuItemCheckbox name="show" value="flat" icon={<TextBulletListTree20Regular />} secondaryContent={keyLabel("flatView")}>Files from subfolders (flat view)</MenuItemCheckbox>
            <MenuDivider />
            <MenuGroupHeader><ColumnTriple20Regular style={{ verticalAlign: -5, marginRight: 6 }} />Columns in Details view</MenuGroupHeader>
            {EXTRA.map(([c, label]) => <MenuItemCheckbox key={c} name="cols" value={c}>{label}</MenuItemCheckbox>)}
          </MenuList>
        </MenuPopover>
      </Menu>

      <Menu positioning={DROP_MENU}>
        <MenuTrigger>
          <button className="cmd icon" title="See more"><MoreHorizontal20Regular /></button>
        </MenuTrigger>
        <MenuPopover>
          <MenuList>
            <MenuItem icon={<WindowNew20Regular />} secondaryContent="Ctrl+N" onClick={p.onNewWindow}>New window</MenuItem>
            <MenuDivider />
            <MenuItem icon={<ArrowUndo20Regular />} secondaryContent="Ctrl+Z" disabled={!p.canUndo} onClick={p.onUndo}>Undo</MenuItem>
            <MenuItem secondaryContent="Ctrl+A" onClick={p.onSelectAll}>Select all</MenuItem>
            <MenuItem icon={<TabArrowLeft20Regular />} secondaryContent="Ctrl+Shift+T" disabled={!p.canReopenTab} onClick={p.onReopenTab}>Reopen closed tab</MenuItem>
            <MenuDivider />
            <MenuItem icon={<Search20Regular />} secondaryContent="Ctrl+K" onClick={p.onPalette}>Go to anything…</MenuItem>
            <MenuItem icon={<Globe20Regular />} secondaryContent="Ctrl+Shift+K" onClick={p.onConnect}>Connect to server…</MenuItem>
            <MenuDivider />
            <MenuItem icon={<LayerDiagonal20Regular />} disabled={!p.canScan} onClick={p.onOrganise}>Organise this folder…</MenuItem>
            <MenuItem icon={<DocumentCopy20Regular />} disabled={!p.canScan} onClick={p.onDuplicates}>Find duplicate files…</MenuItem>
            <MenuItem icon={<DataPie20Regular />} disabled={!p.canScan} onClick={p.onBigFiles}>What's taking up space…</MenuItem>
            <MenuItem icon={<Broom20Regular />} onClick={p.onOrphans}>Leftovers of deleted apps…</MenuItem>
            <MenuItem icon={<History20Regular />} onClick={p.onActivityLog}>Activity log</MenuItem>
            <MenuItem icon={<Flowchart20Regular />} onClick={p.onRules}>Folder rules…</MenuItem>
            <MenuDivider />
            <MenuItem icon={<Info20Regular />} secondaryContent="Alt+Enter" onClick={p.onProperties}>Properties</MenuItem>
            <MenuItem icon={<ArrowSync20Regular />} onClick={p.onCheckUpdates}>Check for updates…</MenuItem>
            <MenuItem icon={<Settings20Regular />} onClick={p.onOptions}>Options…</MenuItem>
          </MenuList>
        </MenuPopover>
      </Menu>

      <div className="cmd-spacer" />
      <button className={"cmd" + (p.filters ? " on" : "")} onClick={p.onToggleFilters} title="Filter by kind, size and date; search inside files"><Filter20Regular /><span>Filter</span></button>
      <button className={"cmd" + (p.terminal ? " on" : "")} onClick={p.onToggleTerminal} title={"Terminal (Ctrl+`)"}><WindowConsole20Regular /><span>Terminal</span></button>
      <button className={"cmd" + (p.split ? " on" : "")} onClick={p.onToggleSplit} title={"Show two folders side by side (Ctrl+\\)"}><SplitVertical20Regular /><span>Split</span></button>
      <button className={"cmd" + (p.detailsOpen ? " on" : "")} onClick={p.onToggleDetails} title="Details pane (Alt+Shift+P)"><Info20Regular /><span>Details</span></button>
      <button className={"cmd" + (p.stackOpen ? " on" : "")} onClick={p.onToggleStack} title="Drop Stack: collect files from many folders, then copy or move them together"><Stack20Regular /><span>Stack</span></button>
    </div>
  );
}
