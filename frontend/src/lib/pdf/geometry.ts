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
function pickLineIndex(lines: TextItemLike[][], p: PdfPoint, split: number | null = null): number {
  // Column-aware: prefer lines whose horizontal span (padded) contains the
  // point, so a click in the right column never snaps to a left-column line
  // at the same height. Falls back to vertical-only when no line qualifies
  // (e.g. the point is out in the margin) — identical to the old behavior.
  const hPad = (r: PdfRect) => Math.max(r.h, 4);
  const xQualified = lines
    .map((line, i) => ({ i, r: lineBoundingRect(line) }))
    .filter(({ r }) => p.x >= r.x - hPad(r) && p.x <= rectRight(r) + hPad(r));
  let candidates = xQualified;
  if (!candidates.length && split !== null) {
    // No line's span contains the point (short line, gutter click): stay on
    // the point's side of the gutter instead of jumping to the other column.
    const side = p.x < split ? -1 : 1;
    const sameSide = lines
      .map((line, i) => ({ i, r: lineBoundingRect(line) }))
      .filter(({ r }) => Math.sign(r.x + r.w / 2 - split) === side);
    if (sameSide.length) candidates = sameSide;
  }
  if (!candidates.length) {
    candidates = lines.map((line, i) => ({ i, r: lineBoundingRect(line) }));
  }
  let best = candidates[0]?.i ?? 0;
  let bestScore = Infinity;
  for (const { i, r } of candidates) {
    const pad = r.h * 0.5;
    const inside = p.y >= r.y - pad && p.y <= rectTop(r) + pad;
    const score = (inside ? 0 : 1000) + Math.abs(p.y - (r.y + r.h / 2));
    if (score < bestScore) {
      bestScore = score;
      best = i;
    }
  }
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
function locateChar(lines: TextItemLike[][], p: PdfPoint, split: number | null = null): CharLoc {
  const li = pickLineIndex(lines, p, split);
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
  const { li, ci } = locateChar(lines, point, detectColumnSplit(items));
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
  const { li, ci } = locateChar(lines, point, detectColumnSplit(items));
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
  return quadFromRect(
    lineBoundingRect(lines[pickLineIndex(lines, point, detectColumnSplit(items))])
  );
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
  const split = detectColumnSplit(items);
  const A = locateChar(lines, anchor, split);
  const C = locateChar(lines, caret, split);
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

/**
 * Detect a vertical gutter that splits the page's text into two independent
 * columns (two-page scan spreads, two-column paper layouts). Returns the x
 * of the gutter midpoint, or null for normal single-column pages.
 *
 * A gutter is a vertical strip at least MIN_GUTTER wide that no text item
 * enters (except a few full-width crossers like headers, assigned by center).
 * Requiring the strip to be empty across the WHOLE page height is what keeps
 * single-column pages (word gaps never align vertically through every line)
 * from being misdetected.
 */
const MIN_GUTTER = 14;
const splitCache = new WeakMap<object, number | null>();

export function detectColumnSplit<T extends TextItemLike>(items: T[]): number | null {
  if (items.length < 6) return null;
  const cached = splitCache.get(items);
  if (cached !== undefined) return cached;
  const result = computeColumnSplit(items);
  splitCache.set(items, result);
  return result;
}

function computeColumnSplit<T extends TextItemLike>(items: T[]): number | null {
  const its = items.filter((it) => it.rect.w > 0);
  const edges = new Set<number>();
  for (const it of its) {
    edges.add(it.rect.x);
    edges.add(rectRight(it.rect));
  }
  const sorted = [...edges].sort((a, b) => a - b);
  // Full-width elements (title, authors, abstract, footers) may cross the
  // gutter; allow a few, capped so dense single-column text (where the
  // crossing count at any x approx the line count) can never qualify.
  const maxCrossers = Math.min(Math.max(4, Math.ceil(its.length * 0.05)), 12);
  // Crossing count is constant between consecutive edges; evaluate each
  // interval at its midpoint and find the widest run of low-crossing
  // intervals. Unlike a single empty strip, this tolerates items that end
  // inside the gutter (page numbers, footers) — they only raise the count
  // across their own span.
  const iv: { a: number; b: number; c: number }[] = [];
  for (let i = 0; i + 1 < sorted.length; i++) {
    const a = sorted[i];
    const b = sorted[i + 1];
    const m = (a + b) / 2;
    let c = 0;
    for (const it of its) if (it.rect.x < m && rectRight(it.rect) > m) c++;
    iv.push({ a, b, c });
  }
  let best: { x: number; balance: number; width: number } | null = null;
  let runStart = -1;
  for (let i = 0; i <= iv.length; i++) {
    const low = i < iv.length && iv[i].c <= maxCrossers;
    if (low && runStart < 0) runStart = i;
    if (!low && runStart >= 0) {
      const a = iv[runStart].a;
      const b = iv[i - 1].b;
      if (b - a >= MIN_GUTTER) {
        let left = 0;
        let right = 0;
        for (const it of its) {
          const cx = it.rect.x + it.rect.w / 2;
          if (cx < a) left++;
          else if (cx > b) right++;
        }
        if (left >= 3 && right >= 3) {
          const balance = Math.min(left, right);
          const width = b - a;
          if (!best || balance > best.balance || (balance === best.balance && width > best.width)) {
            best = { x: (a + b) / 2, balance, width };
          }
        }
      }
      runStart = -1;
    }
  }
  return best ? best.x : null;
}

/** Group text items into lines (each line sorted left-to-right, lines top-to-bottom). */
export function groupIntoLines<T extends TextItemLike>(items: T[]): T[][] {
  const split = detectColumnSplit(items);
  if (split === null) return groupRows(items);
  // Gutter page: each column reads top-to-bottom on its own; the left column
  // comes first in reading order (left page, then right page of a spread).
  const left: T[] = [];
  const right: T[] = [];
  for (const it of items) {
    (it.rect.x + it.rect.w / 2 < split ? left : right).push(it);
  }
  return [...groupRows(left), ...groupRows(right)];
}

function groupRows<T extends TextItemLike>(items: T[]): T[][] {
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
export function snapToText<T extends TextItemLike>(items: T[], point: PdfPoint): PdfPoint | null {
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
