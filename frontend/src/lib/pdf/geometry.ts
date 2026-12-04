/**
 * Pure geometry helpers for PDF annotations. All coordinates are PDF
 * user-space points: origin at the bottom-left of the page, y grows upward,
 * 1 unit = 1/72 inch. Keeping annotations in this space makes them
 * independent of zoom level and device pixel ratio.
 */

export interface PdfRect {
  x: number;
  y: number; // bottom edge
  w: number;
  h: number;
}

export interface PdfPoint {
  x: number;
  y: number;
}

export const rectRight = (r: PdfRect): number => r.x + r.w;
export const rectTop = (r: PdfRect): number => r.y + r.h;

/** Apply a 2D affine transform [a,b,c,d,e,f] to a point (same as pdf.js Util.transform point math). */
export function transformPoint(m: number[], x: number, y: number): [number, number] {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}

/** Compose two affine transforms: composeTransform(a, b) == Util.transform(a, b) in pdf.js. */
export function composeTransform(a: number[], b: number[]): number[] {
  return [
    a[0] * b[0] + a[2] * b[1],
    a[1] * b[0] + a[3] * b[1],
    a[0] * b[2] + a[2] * b[3],
    a[1] * b[2] + a[3] * b[3],
    a[0] * b[4] + a[2] * b[5] + a[4],
    a[1] * b[4] + a[3] * b[5] + a[5]
  ];
}

export interface PdfTextItemRaw {
  transform: number[];
  width: number; // in PDF points (user space), already includes font size/matrix scaling
  height: number; // in PDF points
}

/**
 * Rect of a pdf.js text item in PDF user-space coordinates.
 *
 * pdf.js reports item.width/height in points, while item.transform maps
 * em-based text space (glyph box (0,0)-(1,1) at the baseline origin) to PDF
 * user space. So the glyph box in text space is (0,0)-(width/sx, height/sy)
 * with sx/sy the transform scales; applying item.transform gives PDF points
 * directly (no viewport involved). Verified against pdf.js's own text layer:
 * compose(viewport.transform, item.transform) maps the same box to screen.
 */
export function textItemToPdfRect(item: PdfTextItemRaw): PdfRect {
  const t = item.transform;
  const sx = Math.hypot(t[0], t[1]) || 1;
  const sy = Math.hypot(t[2], t[3]) || 1;
  const corners: [number, number][] = [
    [0, 0],
    [item.width / sx, 0],
    [0, item.height / sy],
    [item.width / sx, item.height / sy]
  ];
  const pts = corners.map(([x, y]) => transformPoint(t, x, y));
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  const x0 = Math.min(...xs);
  const y0 = Math.min(...ys);
  return { x: x0, y: y0, w: Math.max(...xs) - x0, h: Math.max(...ys) - y0 };
}

export function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

/** Pick the line index nearest to a point (vertical containment with padding). */
function pickLineIndex(lines: TextItemLike[][], p: PdfPoint): number {
  let best = 0;
  let bestScore = Infinity;
  lines.forEach((line, i) => {
    const r = lineBoundingRect(line);
    const pad = r.h * 0.5;
    const inside = p.y >= r.y - pad && p.y <= rectTop(r) + pad;
    const score = (inside ? 0 : 1000) + Math.abs(p.y - (r.y + r.h / 2));
    if (score < bestScore) {
      bestScore = score;
      best = i;
    }
  });
  return best;
}

export interface CharPos {
  ch: string;
  rect: PdfRect;
}

/**
 * Flatten a text line into per-character positions. pdf.js items don't carry
 * per-glyph widths, so each item's width is subdivided evenly across its
 * characters — close enough for selection geometry on proportional fonts.
 */
export function lineChars<T extends TextItemLike>(line: T[]): CharPos[] {
  const out: CharPos[] = [];
  for (const it of line) {
    const s = it.str ?? '';
    if (!s.length) continue;
    const cw = it.rect.w / s.length;
    for (let i = 0; i < s.length; i++) {
      out.push({ ch: s[i], rect: { x: it.rect.x + i * cw, y: it.rect.y, w: cw, h: it.rect.h } });
    }
  }
  return out;
}

interface CharLoc {
  li: number; // line index (top-to-bottom)
  ci: number; // char index within the line
}

/** Locate the character nearest to a point (line by vertical position, then char by x). */
function locateChar(lines: TextItemLike[][], p: PdfPoint): CharLoc {
  const li = pickLineIndex(lines, p);
  const chars = lineChars(lines[li]);
  let ci = 0;
  let bd = Infinity;
  chars.forEach((c, i) => {
    const d = Math.abs(p.x - (c.rect.x + c.rect.w / 2));
    if (d < bd) {
      bd = d;
      ci = i;
    }
  });
  return { li, ci };
}

/** The character rect under a point (for the hover indicator), or null. */
export function charRectAt<T extends TextItemLike>(items: T[], point: PdfPoint): PdfRect | null {
  const lines = groupIntoLines(items);
  if (!lines.length) return null;
  const { li, ci } = locateChar(lines, point);
  const chars = lineChars(lines[li]);
  return chars.length ? chars[ci].rect : null;
}

/**
 * Quad covering the whole WORD under a point (double-click), splitting on
 * whitespace at character level — works even when a pdf.js item contains
 * several words. Returns null when there is no text.
 */
export function wordQuadAt<T extends TextItemLike>(items: T[], point: PdfPoint): number[] | null {
  const lines = groupIntoLines(items);
  if (!lines.length) return null;
  const { li, ci } = locateChar(lines, point);
  const chars = lineChars(lines[li]);
  if (!chars.length) return null;
  let a = ci;
  let b = ci;
  while (a > 0 && chars[a - 1].ch.trim() !== '') a--;
  while (b < chars.length - 1 && chars[b + 1].ch.trim() !== '') b++;
  const lineRect = lineBoundingRect(lines[li]);
  const x0 = chars[a].rect.x;
  const x1 = rectRight(chars[b].rect);
  return quadFromRect({ x: x0, y: lineRect.y, w: x1 - x0, h: lineRect.h });
}

/**
 * Quad covering the whole LINE under a point (triple-click), or null.
 */
export function lineQuadAt<T extends TextItemLike>(items: T[], point: PdfPoint): number[] | null {
  const lines = groupIntoLines(items);
  if (!lines.length) return null;
  return quadFromRect(lineBoundingRect(lines[pickLineIndex(lines, point)]));
}

/**
 * Compute highlight quads for a text-selection gesture from `anchor` to
 * `caret` (PDF coords) at CHARACTER level, exactly like marking text in Word:
 * both endpoints snap to the nearest character (anchor to its left edge,
 * caret to its right edge), lines between are covered fully, and the
 * direction of the drag does not matter.
 */
export function selectionQuads<T extends TextItemLike>(
  items: T[],
  anchor: PdfPoint,
  caret: PdfPoint
): number[][] {
  const lines = groupIntoLines(items); // top-to-bottom
  if (!lines.length) return [];
  const A = locateChar(lines, anchor);
  const C = locateChar(lines, caret);
  // normalize to reading order: line asc, then char asc
  const aBeforeC = A.li < C.li || (A.li === C.li && A.ci <= C.ci);
  const S = aBeforeC ? A : C;
  const E = aBeforeC ? C : A;

  const quads: number[][] = [];
  for (let i = S.li; i <= E.li; i++) {
    const chars = lineChars(lines[i]);
    if (!chars.length) continue;
    const r = lineBoundingRect(lines[i]);
    let x0: number;
    let x1: number;
    if (i === S.li && i === E.li) {
      x0 = chars[S.ci].rect.x;
      x1 = rectRight(chars[E.ci].rect);
    } else if (i === S.li) {
      x0 = chars[S.ci].rect.x;
      x1 = rectRight(chars[chars.length - 1].rect);
    } else if (i === E.li) {
      x0 = chars[0].rect.x;
      x1 = rectRight(chars[E.ci].rect);
    } else {
      x0 = r.x;
      x1 = rectRight(r);
    }
    if (x1 <= x0) continue;
    quads.push(quadFromRect({ x: x0, y: r.y, w: x1 - x0, h: r.h }));
  }
  return quads;
}

export interface TextItemLike {
  rect: PdfRect;
  str?: string;
}

/** Two items are on the same text line if their vertical centers are close. */
function sameLine(a: PdfRect, b: PdfRect): boolean {
  const ca = a.y + a.h / 2;
  const cb = b.y + b.h / 2;
  const tol = Math.max(Math.min(a.h, b.h) * 0.5, 1);
  return Math.abs(ca - cb) <= tol;
}

/** Group text items into lines (each line sorted left-to-right, lines top-to-bottom). */
export function groupIntoLines<T extends TextItemLike>(items: T[]): T[][] {
  const sorted = [...items].sort(
    (a, b) => rectTop(b.rect) - rectTop(a.rect) || a.rect.x - b.rect.x
  );
  const lines: T[][] = [];
  for (const item of sorted) {
    const line = lines[lines.length - 1];
    if (line && sameLine(line[0].rect, item.rect)) line.push(item);
    else lines.push([item]);
  }
  for (const line of lines) line.sort((a, b) => a.rect.x - b.rect.x);
  lines.sort((a, b) => rectTop(b[0].rect) - rectTop(a[0].rect));
  return lines;
}

/** Bounding rect of a whole line. */
export function lineBoundingRect<T extends TextItemLike>(line: T[]): PdfRect {
  const x0 = Math.min(...line.map((i) => i.rect.x));
  const x1 = Math.max(...line.map((i) => rectRight(i.rect)));
  const y0 = Math.min(...line.map((i) => i.rect.y));
  const y1 = Math.max(...line.map((i) => rectTop(i.rect)));
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/**
 * Convert a rect to a PDF text-markup quad:
 * [ulx, uly, urx, ury, lrx, lry, llx, lly] (PDF coords, y up).
 */
export function quadFromRect(r: PdfRect): number[] {
  return [r.x, rectTop(r), rectRight(r), rectTop(r), rectRight(r), r.y, r.x, r.y];
}

/**
 * Snap a point to the nearest text item: the result lies on the item's
 * baseline (y = rect bottom) with x clamped into the item's horizontal span.
 * Returns null when there are no text items.
 */
export function snapToText<T extends TextItemLike>(
  items: T[],
  point: PdfPoint
): PdfPoint | null {
  if (items.length === 0) return null;
  let best: T | null = null;
  let bestD = Infinity;
  for (const it of items) {
    const cx = clamp(point.x, it.rect.x, rectRight(it.rect));
    const cy = clamp(point.y, it.rect.y, rectTop(it.rect));
    const d = (point.x - cx) * (point.x - cx) + (point.y - cy) * (point.y - cy);
    if (d < bestD) {
      bestD = d;
      best = it;
    }
  }
  const r = best!.rect;
  return { x: clamp(point.x, r.x, rectRight(r)), y: r.y };
}
