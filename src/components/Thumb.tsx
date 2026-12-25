import { useEffect, useId, useRef, useState } from "react";
import type { Entry, Peek } from "../api";
import { cachedPeek, cachedThumb, getPeek, getThumbnail, hasThumbnail, isPhoto, isVideo } from "../api";
import { FileIcon } from "../fileIcons";

/** Is this element still in the document (not scrolled away and unmounted)? */
function useAlive() {
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  return alive;
}

/**
 * The icon for an item in the big icon views, like Windows 11: pictures, videos, PDFs and
 * documents show a preview, folders show a peek of what's inside, everything else its icon.
 */
export function Thumb({ entry, size, iconSize, quality }: { entry: Entry; size: number; iconSize: number; quality?: number }) {
  if (entry.is_dir && entry.extension !== "app") return <FolderThumb entry={entry} size={size} />;
  return <FileThumb entry={entry} size={size} iconSize={iconSize} quality={quality} />;
}

function FileThumb({ entry, size, iconSize, quality }: { entry: Entry; size: number; iconSize: number; quality?: number }) {
  const can = !entry.is_dir && hasThumbnail(entry.extension);
  // Ask for enough pixels for a sharp picture on a Retina screen.
  const px = quality ?? (size * (window.devicePixelRatio || 2) > 300 ? 512 : 256);
  const alive = useAlive();
  const [src, setSrc] = useState<string | null | undefined>(() => (can ? cachedThumb(entry.path, entry.modified, px) : null));

  useEffect(() => {
    if (!can) { setSrc(null); return; }
    let on = true;
    const c = cachedThumb(entry.path, entry.modified, px);
    if (c !== undefined) setSrc(c);
    else {
      setSrc(undefined);
      getThumbnail(entry.path, entry.modified, px, () => on && alive.current).then((v) => { if (on) setSrc(v); });
    }
    return () => { on = false; };
  }, [entry.path, entry.modified, can, px]);

  if (src) {
    const kind = isVideo(entry.extension) ? "video" : isPhoto(entry.extension) ? "photo" : "doc";
    return (
      <div className={`thumb thumb-${kind}`} style={{ width: size, height: size }}>
        <span className="thumb-pic">
          <img src={src} alt="" draggable={false} style={{ maxWidth: size, maxHeight: size }} />
          {kind === "video" && size >= 40 && (
            <span className="thumb-play" style={{ width: Math.max(14, size * 0.22), height: Math.max(14, size * 0.22) }} aria-hidden>
              <svg viewBox="0 0 16 16"><path d="M5.5 3.8v8.4L12.3 8z" fill="currentColor" /></svg>
            </span>
          )}
        </span>
      </div>
    );
  }
  return (
    <div className="thumb" style={{ width: size, height: size }}>
      <FileIcon isDir={entry.is_dir} ext={entry.extension} size={iconSize} path={entry.path} />
    </div>
  );
}

/** A Windows 11 style folder: what's inside peeks out between the back and the front. */
function FolderThumb({ entry, size }: { entry: Entry; size: number }) {
  const alive = useAlive();
  const [peek, setPeek] = useState<Peek | undefined>(() => cachedPeek(entry.path, entry.modified));
  useEffect(() => {
    const c = cachedPeek(entry.path, entry.modified);
    if (c) { setPeek(c); return; }
    let on = true;
    getPeek(entry.path, entry.modified).then((v) => { if (on && alive.current) setPeek(v); });
    return () => { on = false; };
  }, [entry.path, entry.modified]);
  return (
    <div className="thumb" style={{ width: size, height: size }}>
      <PeekFolder peek={peek} size={size} />
    </div>
  );
}

type Card = { kind: "pic"; src: string } | { kind: "file"; path: string; ext: string };

export function PeekFolder({ peek, size }: { peek?: Peek; size: number }) {
  const id = useId().replace(/:/g, "");
  // Pictures and videos peek out as previews; other files (PDF, Word...) as their type's icon.
  const cards: Card[] = [
    ...(peek?.thumbs ?? []).map((src) => ({ kind: "pic" as const, src })),
    ...(peek?.files ?? []).map((f) => ({ kind: "file" as const, ...f })),
  ].slice(0, 2);
  const sheets = !cards.length && !!peek?.items;
  // The front panel sits lower when there's something to show, so more of it peeks out.
  const frontTop = cards.length ? 30 : sheets ? 24 : 17;
  const slots = cards.length > 1
    ? [{ x: 24, y: 9, w: 33, h: 40, rot: "rotate(6 40 29)" }, { x: 7, y: 12, w: 33, h: 42, rot: "rotate(-4 23 33)" }]
    : [{ x: 12, y: 11, w: 40, h: 42, rot: "" }];
  // Draw the back card first: cards[1] in slot 0, cards[0] in the front slot.
  const order = cards.length > 1 ? [cards[1], cards[0]] : cards;
  return (
    <svg className="peek-folder" width={size} height={size} viewBox="0 0 64 64" aria-hidden>
      <defs>
        <linearGradient id={`f${id}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#FFD766" />
          <stop offset="1" stopColor="#F4B93A" />
        </linearGradient>
        <linearGradient id={`b${id}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#E9AD2E" />
          <stop offset="1" stopColor="#D99A1E" />
        </linearGradient>
        <filter id={`s${id}`} x="-20%" y="-20%" width="140%" height="140%">
          <feDropShadow dx="0" dy="0.6" stdDeviation="0.8" floodOpacity="0.28" />
        </filter>
      </defs>
      {/* back with its tab */}
      <path d="M4 12.5A3.5 3.5 0 0 1 7.5 9h15.2a3.5 3.5 0 0 1 2.5 1l3.3 3.3h28a3.5 3.5 0 0 1 3.5 3.5V53a3.5 3.5 0 0 1-3.5 3.5h-49A3.5 3.5 0 0 1 4 53z" fill={`url(#b${id})`} />
      {/* what's inside */}
      {order.map((c, i) => {
        const s = slots[i];
        return (
          <g key={i} filter={`url(#s${id})`} transform={s.rot || undefined}>
            <rect x={s.x} y={s.y} width={s.w} height={s.h} rx="2.5" fill="#fff" />
            {c.kind === "pic" ? (
              <>
                <clipPath id={`c${i}${id}`}><rect x={s.x + 1} y={s.y + 1} width={s.w - 2} height={s.h - 2} rx="2" /></clipPath>
                <image href={c.src} x={s.x + 1} y={s.y + 1} width={s.w - 2} height={s.h - 2} preserveAspectRatio="xMidYMid slice" clipPath={`url(#c${i}${id})`} />
              </>
            ) : (
              // the file's icon, near the top of its card so it shows above the folder's front
              // (the back card's icon sits at its right edge, clear of the front card)
              <foreignObject x={cards.length > 1 && i === 0 ? s.x + s.w - 19 : s.x + s.w / 2 - 9} y={s.y + 1.5} width="18" height="18">
                <div className="peek-icon"><FileIcon isDir={false} ext={c.ext} size={18} path={c.path} /></div>
              </foreignObject>
            )}
          </g>
        );
      })}
      {sheets && (
        <g filter={`url(#s${id})`}>
          <rect x="15" y="13" width="36" height="36" rx="1.5" fill="#F4F4F4" transform="rotate(4 33 31)" />
          <rect x="12" y="15" width="38" height="36" rx="1.5" fill="#fff" />
          <path d="M17 21h22M17 25h26M17 29h18" stroke="#C9CED6" strokeWidth="1.4" strokeLinecap="round" />
        </g>
      )}
      {/* front: only the top edge moves; the bottom stays level with the back */}
      <path d={`M3 ${frontTop + 3.5}A3.5 3.5 0 0 1 6.5 ${frontTop}h51a3.5 3.5 0 0 1 3.5 3.6L59.7 53.1a3.5 3.5 0 0 1-3.5 3.4H7.8a3.5 3.5 0 0 1-3.5-3.4z`} fill={`url(#f${id})`} />
      <path d={`M6.5 ${frontTop + 0.6}h51`} stroke="#FFE9A6" strokeWidth="0.9" opacity="0.9" />
    </svg>
  );
}
