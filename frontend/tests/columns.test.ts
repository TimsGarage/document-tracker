import { describe, expect, it } from 'vitest';
import {
  charRectAt,
  detectColumnSplit,
  groupIntoLines,
  selectionQuads,
  wordQuadAt,
  type TextItemLike
} from '../src/lib/pdf/geometry';

const item = (
  x: number,
  y: number,
  w: number,
  h: number,
  str = 'x'
): TextItemLike & { str: string } => ({
  rect: { x, y, w, h },
  str
});

// Synthetic two-page spread: left page text at x 50..250, right page at
// x 350..550, gutter strip 250..350 empty across all rows.
function spreadItems(): (TextItemLike & { str: string })[] {
  const items: (TextItemLike & { str: string })[] = [];
  for (let row = 0; row < 6; row++) {
    const y = 700 - row * 20;
    items.push(item(50, y, 80, 10, `L${row}a`));
    items.push(item(140, y, 100, 10, `L${row}b`));
    items.push(item(350, y, 90, 10, `R${row}a`));
    items.push(item(450, y, 90, 10, `R${row}b`));
  }
  return items;
}

describe('detectColumnSplit', () => {
  it('returns null for single-column text', () => {
    const items = [
      item(50, 700, 200, 10, 'hello world'),
      item(50, 680, 200, 10, 'second line'),
      item(50, 660, 150, 10, 'third'),
      item(50, 640, 200, 10, 'fourth'),
      item(50, 620, 180, 10, 'fifth'),
      item(50, 600, 200, 10, 'sixth')
    ];
    expect(detectColumnSplit(items)).toBeNull();
  });

  it('returns null for tiny item sets', () => {
    expect(detectColumnSplit([item(0, 0, 10, 10), item(100, 0, 10, 10)])).toBeNull();
  });

  it('detects the gutter of a two-page spread', () => {
    const split = detectColumnSplit(spreadItems());
    expect(split).not.toBeNull();
    expect(split!).toBeGreaterThan(250);
    expect(split!).toBeLessThan(350);
  });

  it('tolerates a full-width header crossing the gutter', () => {
    const items = [item(50, 740, 500, 12, 'Full width title'), ...spreadItems()];
    expect(detectColumnSplit(items)).not.toBeNull();
  });
});

describe('groupIntoLines on split pages', () => {
  it('keeps columns separate, left column first in reading order', () => {
    const lines = groupIntoLines(spreadItems());
    expect(lines).toHaveLength(12);
    // first 6 lines are the left column, top-to-bottom
    expect(lines[0].map((i) => i.str)).toEqual(['L0a', 'L0b']);
    expect(lines[5].map((i) => i.str)).toEqual(['L5a', 'L5b']);
    // then the right column
    expect(lines[6].map((i) => i.str)).toEqual(['R0a', 'R0b']);
    expect(lines[11].map((i) => i.str)).toEqual(['R5a', 'R5b']);
  });
});

describe('hit testing on split pages', () => {
  it('charRectAt in the right column returns right-column chars', () => {
    const rect = charRectAt(spreadItems(), { x: 360, y: 705 });
    expect(rect).not.toBeNull();
    expect(rect!.x).toBeGreaterThanOrEqual(350);
  });

  it('wordQuadAt in the right column covers only right-column text', () => {
    const quad = wordQuadAt(spreadItems(), { x: 355, y: 705 });
    expect(quad).not.toBeNull();
    const xs = [quad![0], quad![2], quad![4], quad![6]];
    expect(Math.min(...xs)).toBeGreaterThanOrEqual(350);
    expect(Math.max(...xs)).toBeLessThanOrEqual(550);
  });
});

describe('selectionQuads on split pages', () => {
  it('drag within the right column yields only right-column quads', () => {
    const quads = selectionQuads(spreadItems(), { x: 352, y: 705 }, { x: 540, y: 625 });
    expect(quads.length).toBeGreaterThan(0);
    for (const q of quads) {
      const xs = [q[0], q[2], q[4], q[6]];
      expect(Math.min(...xs)).toBeGreaterThanOrEqual(350);
    }
  });

  it('drag across the gutter marks left column then right column', () => {
    // from left column row 0 to right column row 1
    const quads = selectionQuads(spreadItems(), { x: 55, y: 705 }, { x: 460, y: 685 });
    expect(quads.length).toBeGreaterThanOrEqual(2);
    const minXs = quads.map((q) => Math.min(q[0], q[2], q[4], q[6]));
    // first quad(s) in the left column, later ones in the right column
    expect(minXs[0]).toBeLessThan(250);
    expect(minXs[minXs.length - 1]).toBeGreaterThanOrEqual(350);
    // no quad spans the gutter
    for (const q of quads) {
      const xs = [q[0], q[2], q[4], q[6]];
      const w = Math.max(...xs) - Math.min(...xs);
      expect(w).toBeLessThan(300);
    }
  });
});
