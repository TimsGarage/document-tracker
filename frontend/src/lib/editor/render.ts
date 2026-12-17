import type { PageView } from '$lib/pdf/pdf';
import type { HighlightData, StrokeData } from '$lib/types';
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
