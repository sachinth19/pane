import { useEffect, useMemo, useRef, useState } from "react";
import { Button, Spinner } from "@fluentui/react-components";
import { api } from "../api";
import type { MapNode } from "../api";
import { sizeHuman } from "../format";

interface Props {
  root: string;
  onShow: (path: string) => void;
}

const HUES = [210, 28, 145, 280, 0, 50, 190, 320, 95, 240, 15, 170, 260, 120, 340];
let mapSeq = 1;

interface Arc { node: MapNode; depth: number; a0: number; a1: number; hue: number }

function arcPath(cx: number, cy: number, r0: number, r1: number, a0: number, a1: number) {
  const big = a1 - a0 > Math.PI ? 1 : 0;
  const p = (r: number, a: number) => `${cx + r * Math.sin(a)} ${cy - r * Math.cos(a)}`;
  if (a1 - a0 >= Math.PI * 2 - 1e-6) a1 = a0 + Math.PI * 2 - 1e-4;
  return `M${p(r1, a0)} A${r1} ${r1} 0 ${big} 1 ${p(r1, a1)} L${p(r0, a1)} A${r0} ${r0} 0 ${big} 0 ${p(r0, a0)} Z`;
}

/** A ring chart of what fills a folder: each ring is one level deeper. Click a ring to zoom in. */
export function DiskMap({ root, onShow }: Props) {
  const [tree, setTree] = useState<MapNode | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [stack, setStack] = useState<MapNode[]>([]);
  const [hover, setHover] = useState<MapNode | null>(null);
  const id = useRef(0);

  useEffect(() => {
    const my = (id.current = ++mapSeq);
    setTree(null); setError(null); setStack([]);
    api.diskMap(root, my)
      .then((t) => { if (id.current === my) { setTree(t); setStack([t]); } })
      .catch((e) => { if (id.current === my && String(e) !== "__cancelled__") setError(String(e)); });
    return () => { id.current = 0; api.cancelScan().catch(() => {}); };
  }, [root]);

  const current = stack[stack.length - 1] ?? null;
  const arcs = useMemo(() => {
    const out: Arc[] = [];
    if (!current || current.size === 0) return out;
    const walk = (n: MapNode, depth: number, a0: number, a1: number, hue: number) => {
      let a = a0;
      n.children.forEach((c, i) => {
        const span = ((a1 - a0) * c.size) / Math.max(1, n.size);
        const h = depth === 1 ? HUES[i % HUES.length] : hue;
        if (span > 0.004) {
          out.push({ node: c, depth, a0: a, a1: a + span, hue: h });
          if (depth < 3) walk(c, depth + 1, a, a + span, h);
        }
        a += span;
      });
    };
    walk(current, 1, 0, Math.PI * 2, 0);
    return out;
  }, [current]);

  if (error) return <div className="scan-busy">{error}</div>;
  if (!tree || !current) return <div className="scan-busy"><Spinner size="tiny" /> Measuring everything inside… big folders take a minute.</div>;
  const size = 340, c = size / 2, ring = 46, hole = 62;
  const shown = hover ?? current;

  return (
    <div className="diskmap">
      <svg viewBox={`0 0 ${size} ${size}`} width={size} height={size} onMouseLeave={() => setHover(null)}>
        {arcs.map((a, i) => (
          <path
            key={i}
            d={arcPath(c, c, hole + (a.depth - 1) * ring, hole + a.depth * ring - 2, a.a0, a.a1)}
            fill={`hsl(${a.hue} ${a.node.path ? 62 : 8}% ${44 + a.depth * 10}%)`}
            stroke="var(--content)"
            strokeWidth={1}
            className={a.node.is_dir && a.node.children.length ? "diskmap-arc zoom" : "diskmap-arc"}
            onMouseEnter={() => setHover(a.node)}
            onClick={() => { if (a.node.is_dir && a.node.children.length) setStack((s) => [...s, a.node]); }}
          />
        ))}
        <circle cx={c} cy={c} r={hole - 4} fill="var(--hover-subtle)" className={stack.length > 1 ? "diskmap-center zoom" : "diskmap-center"}
          onClick={() => setStack((s) => (s.length > 1 ? s.slice(0, -1) : s))} />
        <text x={c} y={c - 4} textAnchor="middle" className="diskmap-name">{current.name.length > 14 ? current.name.slice(0, 13) + "…" : current.name}</text>
        <text x={c} y={c + 14} textAnchor="middle" className="diskmap-size">{sizeHuman(current.size)}</text>
      </svg>
      <div className="diskmap-side">
        <div className="diskmap-hover">
          <b title={shown.path}>{shown.name}</b>
          <span>{sizeHuman(shown.size)}{current.size ? ` · ${Math.round((shown.size / current.size) * 100)}%` : ""}</span>
          {shown.path && <Button size="small" appearance="subtle" onClick={() => onShow(shown.path)}>Show in Pane</Button>}
        </div>
        <div className="diskmap-list">
          {current.children.map((k, i) => (
            <button key={k.name + i} className="diskmap-item" onMouseEnter={() => setHover(k)}
              onClick={() => { if (k.is_dir && k.children.length) setStack((s) => [...s, k]); }}>
              <span className="diskmap-swatch" style={{ background: `hsl(${HUES[i % HUES.length]} ${k.path ? 62 : 8}% 54%)` }} />
              <span className="diskmap-label">{k.name}</span>
              <span className="scan-size">{sizeHuman(k.size)}</span>
            </button>
          ))}
        </div>
        {stack.length > 1 && <Button size="small" onClick={() => setStack((s) => s.slice(0, -1))}>Back to {stack[stack.length - 2].name}</Button>}
      </div>
    </div>
  );
}
