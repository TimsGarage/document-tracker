import { describe, expect, it } from 'vitest';
import {
  charRectAt,
  clamp,
  composeTransform,
  groupIntoLines,
  lineBoundingRect,
  lineChars,
  lineQuadAt,
  quadFromRect,
  selectionQuads,
  snapToText,
  textItemToPdfRect,
  transformPoint,
  wordQuadAt,
  type PdfRect,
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

describe('transform math', () => {
  it('transformPoint applies affine transform', () => {
    // scale by 2 and translate (10, 20)
    const m = [2, 0, 0, 2, 10, 20];
    expect(transformPoint(m, 3, 4)).toEqual([16, 28]);
  });

  it('composeTransform matches manual composition', () => {
    // a: scale 2; b: flip y (pdf->screen) then translate
    const a = [2, 0, 0, 2, 0, 0];
    const b = [1, 0, 0, -1, 0, 100];
    const m = composeTransform(a, b);
    // point (1,1) -> b: (1, 99) -> a: (2, 198)
    expect(transformPoint(m, 1, 1)).toEqual([2, 198]);
  });
});

describe('clamp', () => {
  it('clamp bounds values', () => {
    expect(clamp(5, 0, 3)).toBe(3);
    expect(clamp(-1, 0, 3)).toBe(0);
    expect(clamp(2, 0, 3)).toBe(2);
  });
});

describe('groupIntoLines', () => {
  it('groups items on the same baseline and splits lines', () => {
    const items = [
      item(0, 100, 20, 10, 'a'),
      item(22, 100, 20, 10, 'b'), // same line
      item(0, 80, 30, 10, 'c'), // next line up? y smaller = lower line
      item(5, 101, 10, 9, 'd') // same line as first (center within tolerance)
    ];
    const lines = groupIntoLines(items);
    expect(lines).toHaveLength(2);
    // lines sorted top-to-bottom (descending top): first line has y=100 items
    expect(lines[0].map((i) => i.str).sort()).toEqual(['a', 'b', 'd']);
    expect(lines[1].map((i) => i.str)).toEqual(['c']);
    // within a line, sorted by x
    expect(lines[0].map((i) => i.rect.x)).toEqual([0, 5, 22]);
  });

  it('lineBoundingRect covers the whole line', () => {
    const line = [item(10, 50, 20, 8), item(35, 51, 20, 8)];
    expect(lineBoundingRect(line)).toEqual({ x: 10, y: 50, w: 45, h: 9 });
  });
});

describe('lineChars / charRectAt (character level)', () => {
  const line = [item(0, 700, 50, 12, 'hello'), item(52, 700, 50, 12, 'world')];

  it('subdivides items into per-character rects', () => {
    const chars = lineChars(line);
    expect(chars).toHaveLength(10);
    expect(chars[0]).toEqual({ ch: 'h', rect: { x: 0, y: 700, w: 10, h: 12 } });
    expect(chars[1].ch).toBe('e');
    expect(chars[1].rect.x).toBeCloseTo(10);
    expect(chars[5].ch).toBe('w'); // first char of second item
    expect(chars[5].rect.x).toBeCloseTo(52);
  });

  it('charRectAt returns the char under a point', () => {
    expect(charRectAt(line, { x: 15, y: 705 })).toEqual({ x: 10, y: 700, w: 10, h: 12 });
    expect(charRectAt([], { x: 0, y: 0 })).toBeNull();
  });
});

describe('selectionQuads (character-level, Word-style)', () => {
  // line1 y=700: "hello"(0..50) "world"(52..102); line2 y=680: "second"(0..55) "line"(57..102)
  const items = [
    item(0, 700, 50, 12, 'hello'),
    item(52, 700, 50, 12, 'world'),
    item(0, 680, 55, 12, 'second'),
    item(57, 680, 45, 12, 'line')
  ];

  it('selects at character level within one line', () => {
    // anchor on 'e' of hello (center x=15), caret on 'w' of world (center x=57)
    const quads = selectionQuads(items, { x: 15, y: 705 }, { x: 57, y: 705 });
    expect(quads).toHaveLength(1);
    // from left edge of 'e' (x=10) to right edge of 'w' (x=62)
    expect(quads[0]).toEqual([10, 712, 62, 712, 62, 700, 10, 700]);
  });

  it('does not mark the whole line for a small drag', () => {
    // drag from 'l' (x=25) to 'l' (x=35) within "hello"
    const quads = selectionQuads(items, { x: 25, y: 705 }, { x: 35, y: 705 });
    expect(quads).toHaveLength(1);
    expect(quads[0][0]).toBeCloseTo(20); // left edge of 3rd char
    expect(quads[0][2]).toBeCloseTo(40); // right edge of 4th char
  });

  it('is direction independent (dragging leftwards gives the same quads)', () => {
    const fwd = selectionQuads(items, { x: 15, y: 705 }, { x: 57, y: 705 });
    const rev = selectionQuads(items, { x: 57, y: 705 }, { x: 15, y: 705 });
    expect(rev).toEqual(fwd);
  });

  it('multi-line: partial start/end lines, full lines between', () => {
    // anchor on 'e' of hello (line1, x=15), caret on 'c' of second (line2, x≈22.9)
    const quads = selectionQuads(items, { x: 15, y: 705 }, { x: 20, y: 685 });
    expect(quads).toHaveLength(2);
    // top line: from x=10 to end of line1 (102)
    expect(quads[0][0]).toBeCloseTo(10);
    expect(quads[0][2]).toBeCloseTo(102);
    // bottom line: from 0 to right edge of 'c' (3 * 55/6 = 27.5)
    expect(quads[1][0]).toBeCloseTo(0);
    expect(quads[1][2]).toBeCloseTo(27.5);
    expect(quads[1][5]).toBeCloseTo(680);
  });

  it('multi-line upwards drag normalizes to reading order', () => {
    const down = selectionQuads(items, { x: 15, y: 705 }, { x: 20, y: 685 });
    const up = selectionQuads(items, { x: 20, y: 685 }, { x: 15, y: 705 });
    expect(up).toEqual(down);
  });

  it('returns nothing without text items', () => {
    expect(selectionQuads([], { x: 0, y: 0 }, { x: 10, y: 10 })).toEqual([]);
  });

  it('quadFromRect uses PDF quad point order (ul, ur, lr, ll)', () => {
    expect(quadFromRect({ x: 1, y: 2, w: 3, h: 4 })).toEqual([1, 6, 4, 6, 4, 2, 1, 2]);
  });
});

describe('wordQuadAt (double-click) / lineQuadAt (triple-click)', () => {
  // one item with TWO words, to prove word splitting works inside an item
  const items = [
    item(0, 700, 110, 12, 'Hello World'), // 11 chars, cw = 10
    item(0, 680, 60, 12, 'second')
  ];

  it('double-click selects exactly one word, even inside a multi-word item', () => {
    // click on 'W' of "World": chars of "Hello World": H0 e10 l20 l30 o40 ' '50 W60 o70 r80 l90 d100
    const q = wordQuadAt(items, { x: 65, y: 705 });
    expect(q).toEqual([60, 712, 110, 712, 110, 700, 60, 700]); // "World" only
    // click on 'o' of "Hello"
    const q2 = wordQuadAt(items, { x: 15, y: 705 });
    expect(q2).toEqual([0, 712, 50, 712, 50, 700, 0, 700]); // "Hello" only
  });

  it('triple-click selects the whole line', () => {
    const q = lineQuadAt(items, { x: 65, y: 705 });
    expect(q).toEqual([0, 712, 110, 712, 110, 700, 0, 700]);
    const q2 = lineQuadAt(items, { x: 10, y: 685 });
    expect(q2).toEqual([0, 692, 60, 692, 60, 680, 0, 680]);
  });

  it('returns null without text', () => {
    expect(wordQuadAt([], { x: 0, y: 0 })).toBeNull();
    expect(lineQuadAt([], { x: 0, y: 0 })).toBeNull();
  });
});

describe('textItemToPdfRect (real pdf.js item shapes)', () => {
  // captured from pdf.js getTextContent() on a real PDF:
  // "Hello World" at BT /F1 24 Tf 100 700 Td -> transform [24,0,0,24,100,700], width 124.008, height 24
  it('maps an unscaled horizontal item to its PDF-space rect', () => {
    const rect = textItemToPdfRect({
      transform: [24, 0, 0, 24, 100, 700],
      width: 124.008,
      height: 24
    });
    expect(rect.x).toBeCloseTo(100);
    expect(rect.y).toBeCloseTo(700);
    expect(rect.w).toBeCloseTo(124.008);
    expect(rect.h).toBeCloseTo(24);
  });

  it('handles a 12pt item (half size)', () => {
    const rect = textItemToPdfRect({ transform: [12, 0, 0, 12, 50, 600], width: 60, height: 12 });
    expect(rect).toEqual({ x: 50, y: 600, w: 60, h: 12 });
  });

  it('handles rotated text via the transform (90 degrees)', () => {
    // text space rotated: (1,0) maps to (0, s) in pdf space
    const rect = textItemToPdfRect({
      transform: [0, 24, -24, 0, 100, 700],
      width: 124,
      height: 24
    });
    // box spans y from 700 to 700+124, x from 100-24 to 100
    expect(rect.x).toBeCloseTo(76);
    expect(rect.y).toBeCloseTo(700);
    expect(rect.w).toBeCloseTo(24);
    expect(rect.h).toBeCloseTo(124);
  });

  it('end-to-end: marking across the probe text snaps to character edges', () => {
    const it = {
      str: 'Hello World',
      rect: textItemToPdfRect({ transform: [24, 0, 0, 24, 100, 700], width: 124.008, height: 24 })
    };
    // mark from x=110 to x=200 on the line (y=705); 11 chars, cw = 124.008/11 ≈ 11.273
    const quads = selectionQuads([it], { x: 110, y: 705 }, { x: 200, y: 705 });
    expect(quads).toHaveLength(1);
    const cw = 124.008 / 11;
    expect(quads[0][0]).toBeCloseTo(100); // anchor snaps to left edge of nearest char (ci=0)
    expect(quads[0][1]).toBeCloseTo(724); // uly
    expect(quads[0][2]).toBeCloseTo(100 + 9 * cw); // caret on char ci=8 -> right edge at 9*cw
    expect(quads[0][5]).toBeCloseTo(700); // lly
  });
});

describe('snapToText', () => {
  const items = [item(0, 700, 100, 12, 'line1'), item(0, 680, 80, 12, 'line2')];

  it('snaps to baseline with clamped x inside the item', () => {
    expect(snapToText(items, { x: 40, y: 705 })).toEqual({ x: 40, y: 700 });
  });

  it('clamps x to the nearest edge when clicking past the text', () => {
    expect(snapToText(items, { x: 500, y: 703 })).toEqual({ x: 100, y: 700 });
    expect(snapToText(items, { x: -50, y: 690 })).toEqual({ x: 0, y: 680 });
  });

  it('picks the vertically nearest item', () => {
    expect(snapToText(items, { x: 10, y: 683 })).toEqual({ x: 10, y: 680 });
    expect(snapToText(items, { x: 10, y: 701 })).toEqual({ x: 10, y: 700 });
  });

  it('returns null when there is no text', () => {
    expect(snapToText([], { x: 0, y: 0 })).toBeNull();
  });
});
