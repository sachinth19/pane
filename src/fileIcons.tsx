import { useEffect, useState } from "react";
import {
  Folder20Filled, FolderZip20Filled, Document20Regular, DocumentText20Regular, Image20Regular,
  MusicNote220Regular, Video20Regular, DocumentPdf20Regular, Code20Regular, Table20Regular,
  SlideText20Regular, Apps20Regular, Home20Regular, Desktop20Regular, ArrowDownload20Regular,
  HardDrive20Regular, Storage20Regular, Box20Regular, WindowApps20Regular, TextFont20Regular,
  Book20Regular, Database20Regular, Mail20Regular, Calendar20Regular, Settings20Regular,
  Key20Regular, DocumentJavascript20Regular, AppGeneric20Regular, Star20Filled, DocumentData20Regular,
  UsbStick20Regular, Globe20Regular, Laptop20Regular,
} from "@fluentui/react-icons";
import type { FluentIcon } from "@fluentui/react-icons";
import type { Location } from "./api";
import { cachedIcon, cachedTypeIcon, getIcon, getTypeIcon } from "./api";

type IconDef = [FluentIcon, string];

// Colours chosen to echo Windows 11's file-type tints. Look-alike types
// (disk images vs archives vs installers) get clearly different icons.
const FOLDER: IconDef = [Folder20Filled, "#E8B33C"];
const BY_EXT: Record<string, IconDef> = {};
const add = (exts: string, def: IconDef) => exts.split(" ").forEach((e) => (BY_EXT[e] = def));
add("txt md rtf log", [DocumentText20Regular, "#6B7280"]);
add("pdf", [DocumentPdf20Regular, "#D13438"]);
add("doc docx pages odt", [DocumentText20Regular, "#185ABD"]);
add("xls xlsx csv numbers ods", [Table20Regular, "#107C41"]);
add("ppt pptx key odp", [SlideText20Regular, "#C43E1C"]);
add("jpg jpeg png gif heic svg webp bmp tiff tif ico raw", [Image20Regular, "#0F7B9F"]);
add("mp3 wav m4a flac aac ogg aiff", [MusicNote220Regular, "#8E44AD"]);
add("mp4 mov mkv avi webm m4v", [Video20Regular, "#B4009E"]);
// archives: zipped folder, like Windows
add("zip rar 7z tar gz tgz bz2 xz", [FolderZip20Filled, "#D9A21B"]);
// disk images: a drive, blue-grey
add("dmg iso img sparseimage sparsebundle", [Storage20Regular, "#4A6FA5"]);
// installers
add("pkg mpkg", [Box20Regular, "#A0522D"]);
add("exe msi bat cmd", [WindowApps20Regular, "#0078D4"]);
add("js mjs cjs", [DocumentJavascript20Regular, "#C9A100"]);
add("ts tsx jsx json html css scss py rs swift c cpp h java go sh rb php kt", [Code20Regular, "#0063B1"]);
add("ttf otf woff woff2", [TextFont20Regular, "#5C2D91"]);
add("epub mobi", [Book20Regular, "#8B5E3C"]);
add("db sqlite sql", [Database20Regular, "#4A6FA5"]);
// statistics / research data (Stata, R, SPSS, SAS, MATLAB, Parquet...)
add("dta sav zsav por rds rdata rda sas7bdat xpt mat h5 hdf5 parquet feather arrow dat", [DocumentData20Regular, "#1F7A8C"]);
add("do ado r rmd ipynb sas sps m jl", [Code20Regular, "#1F7A8C"]);
add("eml msg", [Mail20Regular, "#0078D4"]);
add("ics", [Calendar20Regular, "#0078D4"]);
add("plist ini conf cfg yaml yml toml env", [Settings20Regular, "#6B7280"]);
add("pem crt cer p12", [Key20Regular, "#C19C00"]);
add("app", [Apps20Regular, "#0063B1"]);

/**
 * File or folder icon. Pass `path` to show the real macOS icon when there is one: an app's own icon,
 * or for documents the icon of their default app (Word for .docx, and so on).
 */
export function FileIcon({ isDir, ext, size = 20, path }: { isDir: boolean; ext: string; size?: number; path?: string }) {
  const [src, setSrc] = useState<string | null | undefined>(() => (path ? cachedTypeIcon(path, isDir, ext) : null));
  useEffect(() => {
    if (!path) { setSrc(null); return; }
    let alive = true;
    const c = cachedTypeIcon(path, isDir, ext);
    if (c !== undefined) setSrc(c);
    else { setSrc(null); getTypeIcon(path, isDir, ext).then((v) => { if (alive) setSrc(v); }); }
    return () => { alive = false; };
  }, [path, isDir, ext]);
  if (src) return <img className="sys-icon" src={src} width={size} height={size} alt="" draggable={false} style={{ width: size, height: size, flexShrink: 0, objectFit: "contain" }} />;
  const [Icon, color] = isDir && ext !== "app" ? FOLDER : BY_EXT[ext] ?? [Document20Regular, "#6B7280"];
  return <Icon style={{ color, fontSize: size, width: size, height: size, flexShrink: 0 }} />;
}

const LOC: Record<Location["kind"] | "favorite", IconDef> = {
  home: [Home20Regular, "#0067C0"],
  desktop: [Desktop20Regular, "#0F7B9F"],
  downloads: [ArrowDownload20Regular, "#107C41"],
  documents: [DocumentText20Regular, "#6B7280"],
  pictures: [Image20Regular, "#0F7B9F"],
  music: [MusicNote220Regular, "#D13438"],
  videos: [Video20Regular, "#8E44AD"],
  applications: [Apps20Regular, "#0063B1"],
  drive: [HardDrive20Regular, "#6B7280"],
  favorite: [Folder20Filled, "#E8B33C"],
};

export function LocationIcon({ kind }: { kind: Location["kind"] | "favorite" }) {
  const [Icon, color] = LOC[kind];
  return <Icon style={{ color, fontSize: 20, flexShrink: 0 }} />;
}

/** Drive icon: internal disk, external/USB drive or network share. */
export function DriveIcon({ kind, size = 20 }: { kind: "internal" | "external" | "network"; size?: number }) {
  const [Icon, color]: IconDef = kind === "network" ? [Globe20Regular, "#0F7B9F"] : kind === "external" ? [UsbStick20Regular, "#4A6FA5"] : [HardDrive20Regular, "#6B7280"];
  return <Icon style={{ color, fontSize: size, width: size, height: size, flexShrink: 0 }} />;
}

export function ThisPCIcon({ size = 20 }: { size?: number }) {
  return <Laptop20Regular style={{ color: "#0067C0", fontSize: size, width: size, height: size, flexShrink: 0 }} />;
}

/** Bigger icons for the This PC page. */
export function LocationIconLarge({ kind, size }: { kind: Location["kind"]; size: number }) {
  const [Icon, color] = LOC[kind];
  return <Icon style={{ color, fontSize: size, width: size, height: size, flexShrink: 0 }} />;
}

export function FavoriteStar() {
  return <Star20Filled style={{ color: "#E8B33C" }} />;
}

/** An app's real macOS icon (loaded lazily), with a generic icon until it arrives. */
export function AppIcon({ path, size = 20 }: { path: string; size?: number }) {
  const [src, setSrc] = useState<string | null | undefined>(() => cachedIcon(path));
  useEffect(() => {
    let alive = true;
    if (src === undefined) getIcon(path).then((v) => { if (alive) setSrc(v); });
    return () => { alive = false; };
  }, [path]);
  if (src) return <img src={src} width={size} height={size} alt="" draggable={false} style={{ flexShrink: 0 }} />;
  return <AppGeneric20Regular style={{ fontSize: size, color: "#6B7280", flexShrink: 0 }} />;
}
