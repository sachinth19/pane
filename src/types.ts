export type SortKey = "name" | "modified" | "type" | "size" | "folder" | "created" | "tags" | "dimensions" | "duration";
/** View sizes, biggest first (the order Cmd/Ctrl + scroll steps through), like Windows. */
export type ViewMode = "xl" | "large" | "medium" | "small" | "list" | "details" | "columns" | "gallery";
export const VIEW_ORDER: ViewMode[] = ["xl", "large", "medium", "small", "list", "details"];
/** Views outside the size steps: Finder-style columns and a photo gallery. */
export const OTHER_VIEWS: ViewMode[] = ["columns", "gallery"];
export const VIEW_LABELS: Record<ViewMode, string> = {
  xl: "Extra large icons", large: "Large icons", medium: "Medium icons", small: "Small icons", list: "List", details: "Details",
  columns: "Columns", gallery: "Gallery",
};
/** Group by (View > Sort > Group by), like Windows. */
export type GroupBy = "none" | "date" | "type" | "size" | "name" | "folder";
export interface Group { key: string; label: string; count: number; collapsed: boolean; start: number; len: number }

export interface Tab {
  id: number;
  path: string;
  back: string[];
  forward: string[];
}

export interface Clipboard {
  mode: "copy" | "cut";
  paths: string[];
}
