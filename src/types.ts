export type SortKey = "name" | "modified" | "type" | "size" | "folder";
export type ViewMode = "details" | "icons";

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
