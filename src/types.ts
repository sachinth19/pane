export type SortKey = "name" | "modified" | "type" | "size" | "folder" | "created" | "tags" | "dimensions" | "duration";
/** View sizes, biggest first (the order Cmd/Ctrl + scroll steps through), like Windows. */
export type ViewMode = "xl" | "large" | "medium" | "small" | "list" | "details";
export const VIEW_ORDER: ViewMode[] = ["xl", "large", "medium", "small", "list", "details"];
export const VIEW_LABELS: Record<ViewMode, string> = {
  xl: "Extra large icons", large: "Large icons", medium: "Medium icons", small: "Small icons", list: "List", details: "Details",
};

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
