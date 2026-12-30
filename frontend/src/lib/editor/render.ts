import type { PageView } from '$lib/pdf/pdf';
import type { HighlightData, StrokeData, TextData } from '$lib/types';
import type { EditorStore } from './store.svelte';

/** Client (viewport) coords -> PDF user-space point, undoing the CSS zoom preview. */
export function toPdf(
  store: EditorStore,
  pv: PageView,
  e: PointerEvent,
  rect?: { left: number; top: number }
): [number, number] {
  // Measure once per pointer event, not once per coalesced sample. The annotation
  // overlay extends into the margin strips, so its left edge != page left edge.
  const pageEl = store.int.pageEls[pv.num];
  const r = rect ?? (pageEl ?? (e.currentTarget as HTMLElement)).getBoundingClientRect();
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

type Point = [number, number];

/** Smooth centerline for legacy constant-width strokes. Memoized per data
 *  object + scale because scroll-frame re-culls and sync-driven ops swaps
 *  re-evaluate every path string on every frame. */
const centerlineCache = new WeakMap<object, { scale: number; path: string }>();

export function strokeCenterlinePath(pv: PageView, d: StrokeData): string {
  const scale = pv.viewport.scale;
  const hit = centerlineCache.get(d as object);
  if (hit && hit.scale === scale) return hit.path;
  const path = smoothOpenPath(d.points.map(([x, y]) => pdfToScreen(pv, x, y)));
  centerlineCache.set(d as object, { scale, path });
  return path;
}

const pointString = ([x, y]: Point): string => `${x.toFixed(2)},${y.toFixed(2)}`;

/**
 * Cheap polyline for the in-progress stroke preview: one L command per point,
 * no width outline, no curve smoothing. Rebuilt at most once per animation
 * frame while drawing (samples are buffered — see pointer.ts); the full
 * variable-width outline appears when the stroke lands as an op. The old
 * preview rebuilt the complete outline per Pencil sample, which froze the
 * main thread for seconds on long strokes.
 */
export function strokeLivePath(pv: PageView, points: [number, number][]): string {
  let path = '';
  for (let i = 0; i < points.length; i++) {
    const [sx, sy] = pdfToScreen(pv, points[i][0], points[i][1]);
    path += (i === 0 ? 'M' : 'L') + pointString([sx, sy]);
  }
  return path;
}
const midpoint = (a: Point, b: Point): Point => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];

/** Smooth an open polyline without adding points to the stored stroke. */
export function smoothOpenPath(points: Point[]): string {
  if (points.length === 0) return '';
  if (points.length === 1) return `M${pointString(points[0])}`;
  if (points.length === 2) return `M${pointString(points[0])}L${pointString(points[1])}`;
  let path = `M${pointString(points[0])}`;
  for (let i = 1; i < points.length - 1; i++) {
    path += `Q${pointString(points[i])} ${pointString(midpoint(points[i], points[i + 1]))}`;
  }
  const last = points[points.length - 1];
  return `${path}Q${pointString(last)} ${pointString(last)}`;
}

/**
 * Filled outline path for a variable-width stroke (per-point widths). One path
 * element regardless of point count, so dense smoothed strokes stay cheap.
 * Falls back to constant width when `widths` is absent.
 * Memoized per data object + scale (see strokeCenterlinePath). */
const outlineCache = new WeakMap<object, { scale: number; path: string }>();

export function strokeOutline(pv: PageView, d: StrokeData): string {
  const scale = pv.viewport.scale;
  const hit = outlineCache.get(d as object);
  if (hit && hit.scale === scale) return hit.path;
  const path = computeStrokeOutline(pv, d);
  outlineCache.set(d as object, { scale, path });
  return path;
}

function computeStrokeOutline(pv: PageView, d: StrokeData): string {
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
  if (n === 2) {
    // A flick can produce only two samples. Use a closed capsule rather than
    // a flat, tapered quad; the caller fills this path and adds no stroke.
    const [a, b] = pts;
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const len = Math.hypot(dx, dy) || 1;
    const width = d.widths ? (d.widths[0] + d.widths[1]) / 2 : d.width;
    const r = (width * scale) / 2;
    const nx = (-dy / len) * r;
    const ny = (dx / len) * r;
    const p = (x: number, y: number): string => pointString([x, y]);
    return `M${p(a[0] - nx, a[1] - ny)}L${p(b[0] - nx, b[1] - ny)}A${r},${r} 0 0 1 ${p(b[0] + nx, b[1] + ny)}L${p(a[0] + nx, a[1] + ny)}A${r},${r} 0 0 1 ${p(a[0] - nx, a[1] - ny)}Z`;
  }
  const left: Point[] = [];
  const right: Point[] = [];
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
    left.push([p[0] - dy * w, p[1] + dx * w]);
    right.push([p[0] + dy * w, p[1] - dx * w]);
  }
  const forward = smoothOpenPath(left);
  const backward = smoothOpenPath(right.slice().reverse());
  const endRadius = half(n - 1);
  const startRadius = half(0);
  const endCap = `A${endRadius},${endRadius} 0 0 0 ${pointString(right[n - 1])}`;
  const startCap = `A${startRadius},${startRadius} 0 0 0 ${pointString(left[0])}`;
  return `${forward}${endCap}${backward.replace(/^M/, 'L')}${startCap}Z`;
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
export function opScreenBBox(
  pv: PageView,
  op: import('$lib/types').AnnotationOp
): [number, number, number, number] {
  const scale = pv.viewport.scale;
  const cached = bboxCache.get(op.data as object);
  if (cached && cached.scale === scale) return cached.box;
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity;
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
