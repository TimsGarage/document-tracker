import type { PageView } from '$lib/pdf/pdf';
import type { HighlightData, StrokeData, TextData } from '$lib/types';
import type { EditorStore } from './store.svelte';

/** Client (viewport) coords -> PDF user-space point, undoing the CSS zoom preview. */
export function toPdf(store: EditorStore, pv: PageView, e: PointerEvent): [number, number] {
  // measure from the page element, not the event target: the annotation overlay
  // extends into the margin note strips, so its left edge != page left edge
  const pageEl = store.int.pageEls[pv.num];
  const r = (pageEl ?? (e.currentTarget as HTMLElement)).getBoundingClientRect();
  const s = store.cssScale;
  return pv.viewport.convertToPdfPoint((e.clientX - r.left) / s, (e.clientY - r.top) / s);
}

/** PDF user-space point -> client (viewport) coords. */
export function pdfToScreen(pv: PageView, x: number, y: number): [number, number] {
  return pv.viewport.convertToViewportPoint(x, y);
}

export function strokePoints(pv: PageView, d: StrokeData): string {
  return d.points.map(([x, y]) => pdfToScreen(pv, x, y).join(',')).join(' ');
}

/**
 * Filled outline path for a variable-width stroke (per-point widths). One path
 * element regardless of point count, so dense smoothed strokes stay cheap.
 * Falls back to constant width when `widths` is absent.
 */
export function strokeOutline(pv: PageView, d: StrokeData): string {
  const pts = d.points.map(([x, y]) => pdfToScreen(pv, x, y));
  const n = pts.length;
  if (n === 0) return '';
  const scale = pv.viewport.scale;
  const half = (i: number): number => ((d.widths ? d.widths[i] : d.width) * scale) / 2;
  if (n === 1) {
    // single tap = dot: use the untapered base width so it stays visible
    const [x, y] = pts[0];
    const r = (d.width * scale) / 2;
    return `M${x - r},${y}a${r},${r} 0 1,0 ${2 * r},0a${r},${r} 0 1,0 ${-2 * r},0Z`;
  }
  const left: string[] = [];
  const right: string[] = [];
  for (let i = 0; i < n; i++) {
    const p = pts[i];
    const prev = pts[Math.max(0, i - 1)];
    const next = pts[Math.min(n - 1, i + 1)];
    let dx = next[0] - prev[0];
    let dy = next[1] - prev[1];
    const len = Math.hypot(dx, dy) || 1;
    dx /= len;
    dy /= len;
    const w = half(i);
    left.push(`${(p[0] - dy * w).toFixed(2)},${(p[1] + dx * w).toFixed(2)}`);
    right.push(`${(p[0] + dy * w).toFixed(2)},${(p[1] - dx * w).toFixed(2)}`);
  }
  return `M${left.join('L')}L${right.reverse().join('L')}Z`;
}

export function quadPoints(pv: PageView, q: number[]): string {
  const pairs: [number, number][] = [
    [q[0], q[1]],
    [q[2], q[3]],
    [q[4], q[5]],
    [q[6], q[7]]
  ];
  return pairs.map(([x, y]) => pdfToScreen(pv, x, y).join(',')).join(' ');
}

export function highlightColor(d: HighlightData): string {
  return d.color;
}

const bboxCache = new WeakMap<object, { scale: number; box: [number, number, number, number] }>();

/** Screen-space bbox of an op on a page (rendered px), for viewport culling.
 *  Cached per op.data at the page's current scale (ops are replaced on update). */
export function opScreenBBox(pv: PageView, op: import('$lib/types').AnnotationOp): [number, number, number, number] {
  const scale = pv.viewport.scale;
  const cached = bboxCache.get(op.data as object);
  if (cached && cached.scale === scale) return cached.box;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const acc = (x: number, y: number): void => {
    const [sx, sy] = pdfToScreen(pv, x, y);
    if (sx < minX) minX = sx;
    if (sy < minY) minY = sy;
    if (sx > maxX) maxX = sx;
    if (sy > maxY) maxY = sy;
  };
  if (op.kind === 'stroke') {
    for (const p of (op.data as StrokeData).points) acc(p[0], p[1]);
  } else if (op.kind === 'highlight') {
    for (const q of (op.data as HighlightData).quads) {
      for (let i = 0; i < q.length; i += 2) acc(q[i], q[i + 1]);
    }
  } else {
    const d = op.data as TextData;
    acc(d.x, d.y);
    acc(d.x + d.text.length * d.size * 0.5, d.y + d.size * 1.3);
  }
  const box: [number, number, number, number] = [minX, minY, maxX, maxY];
  bboxCache.set(op.data as object, { scale, box });
  return box;
}
