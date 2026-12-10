import { useEffect, useState } from "react";
import type { Entry } from "../api";
import { cachedThumb, getThumbnail, hasThumbnail } from "../api";
import { FileIcon } from "../fileIcons";

/** Shows a Quick Look thumbnail for photos, videos and PDFs, otherwise the file-type icon. */
export function Thumb({ entry, size, iconSize }: { entry: Entry; size: number; iconSize: number }) {
  const can = !entry.is_dir && hasThumbnail(entry.extension);
  const [src, setSrc] = useState<string | null | undefined>(() => (can ? cachedThumb(entry.path, entry.modified) : null));

  useEffect(() => {
    if (!can) { setSrc(null); return; }
    let alive = true;
    const c = cachedThumb(entry.path, entry.modified);
    if (c !== undefined) setSrc(c);
    else getThumbnail(entry.path, entry.modified).then((v) => { if (alive) setSrc(v); });
    return () => { alive = false; };
  }, [entry.path, entry.modified, can]);

  if (src) {
    return (
      <div className="thumb" style={{ width: size, height: size }}>
        <img src={src} alt="" draggable={false} style={{ maxWidth: size, maxHeight: size }} />
      </div>
    );
  }
  return (
    <div className="thumb" style={{ width: size, height: size }}>
      <FileIcon isDir={entry.is_dir} ext={entry.extension} size={iconSize} path={entry.path} />
    </div>
  );
}
