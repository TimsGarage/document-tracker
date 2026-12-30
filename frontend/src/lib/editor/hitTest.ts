import type { AnnotationOp, HighlightData, StrokeData, TextData } from '$lib/types';
import type { PdfPoint } from '$lib/pdf/geometry';

/** Eraser hit tolerance in PDF points. */
export const ERASE_TOLERANCE = 6;

/** Point inside a (possibly rotated) quad, via its bounding box + winding-free check. */
export function pointInQuad(q: number[], p: PdfPoint): boolean {
  const xs = [q[0], q[2], q[4], q[6]];
  const ys = [q[1], q[3], q[5], q[7]];
  return (
    p.x >= Math.min(...xs) &&
    p.x <= Math.max(...xs) &&
    p.y >= Math.min(...ys) &&
    p.y <= Math.max(...ys)
  );
}

export function distToSegment(p: PdfPoint, a: [number, number], b: [number, number]): number {
  const [px, py] = [p.x, p.y];
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const lenSq = dx * dx + dy * dy;
  let t = lenSq === 0 ? 0 : ((px - a[0]) * dx + (py - a[1]) * dy) / lenSq;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (a[0] + t * dx), py - (a[1] + t * dy));
}

/** Does the eraser at point p hit this annotation? */
export function hitTestOp(op: AnnotationOp, p: PdfPoint, tol = ERASE_TOLERANCE): boolean {
  if (op.kind === 'highlight') {
    return (op.data as HighlightData).quads.some((q) => pointInQuad(q, p));
  }
  if (op.kind === 'stroke') {
    const d = op.data as StrokeData;
    const pts = d.points;
    if (!pts.length) return false;
    // loop instead of Math.max(...widths): spread overflows the call stack on very long strokes
    let maxW = d.width;
    if (d.widths) {
      for (const w of d.widths) if (w > maxW) maxW = w;
    }
    if (pts.length === 1)
      return Math.hypot(p.x - pts[0][0], p.y - pts[0][1]) <= Math.max(tol, maxW / 2);
    const hitTol = Math.max(tol, maxW / 2);
    for (let i = 1; i < pts.length; i++) {
      if (distToSegment(p, pts[i - 1], pts[i]) <= hitTol) return true;
    }
    return false;
  }
  if (op.kind === 'text') {
    const d = op.data as TextData;
    const w = d.text.length * d.size * 0.5; // approx glyph width
    return (
      p.x >= d.x - tol &&
      p.x <= d.x + w + tol &&
      p.y >= d.y - tol &&
      p.y <= d.y + d.size * 1.3 + tol
    );
  }
  return false;
}
