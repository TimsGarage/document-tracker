import { describe, expect, it } from 'vitest';
import { distToSegment, hitTestOp, pointInQuad } from '../src/lib/editor/hitTest';
import type { AnnotationOp } from '../src/lib/types';

const stroke = (points: [number, number][], width = 2): AnnotationOp => ({
  id: 's',
  docId: 1,
  kind: 'stroke',
  page: 1,
  data: { points, color: '#000', width },
  updatedAt: ''
});

const highlight = (quads: number[][]): AnnotationOp => ({
  id: 'h',
  docId: 1,
  kind: 'highlight',
  page: 1,
  data: { quads, color: '#ff0' },
  updatedAt: ''
});

const text = (x: number, y: number, t: string, size = 12): AnnotationOp => ({
  id: 't',
  docId: 1,
  kind: 'text',
  page: 1,
  data: { x, y, text: t, color: '#000', size },
  updatedAt: ''
});

describe('hitTestOp (eraser)', () => {
  it('hits a stroke near its segments, respecting pen width', () => {
    const op = stroke(
      [
        [0, 0],
        [100, 0]
      ],
      8
    );
    expect(hitTestOp(op, { x: 50, y: 3 })).toBe(true); // within width/2=4
    expect(hitTestOp(op, { x: 50, y: 10 })).toBe(false);
    expect(hitTestOp(op, { x: 200, y: 0 })).toBe(false);
  });

  it('hits a single-point stroke', () => {
    const op = stroke([[10, 10]]);
    expect(hitTestOp(op, { x: 12, y: 10 })).toBe(true);
    expect(hitTestOp(op, { x: 30, y: 10 })).toBe(false);
  });

  it('hits inside a highlight quad but not outside', () => {
    const op = highlight([[0, 20, 100, 20, 100, 0, 0, 0]]);
    expect(hitTestOp(op, { x: 50, y: 10 })).toBe(true);
    expect(hitTestOp(op, { x: 150, y: 10 })).toBe(false);
    expect(hitTestOp(op, { x: 50, y: 30 })).toBe(false);
  });

  it('hits a text note within its estimated box', () => {
    const op = text(100, 700, 'hello', 12); // width ≈ 5 * 12 * 0.5 = 30
    expect(hitTestOp(op, { x: 110, y: 705 })).toBe(true);
    expect(hitTestOp(op, { x: 200, y: 705 })).toBe(false);
    expect(hitTestOp(op, { x: 110, y: 730 })).toBe(false);
  });
});

describe('pointInQuad / distToSegment', () => {
  it('pointInQuad handles quad point order', () => {
    expect(pointInQuad([1, 6, 4, 6, 4, 2, 1, 2], { x: 2, y: 4 })).toBe(true);
    expect(pointInQuad([1, 6, 4, 6, 4, 2, 1, 2], { x: 5, y: 4 })).toBe(false);
  });

  it('distToSegment clamps to endpoints', () => {
    expect(distToSegment({ x: 5, y: 3 }, [0, 0], [10, 0])).toBeCloseTo(3);
    expect(distToSegment({ x: -4, y: 0 }, [0, 0], [10, 0])).toBeCloseTo(4);
    expect(distToSegment({ x: 0, y: 0 }, [0, 0], [0, 0])).toBeCloseTo(0);
  });
});

describe('eraser size scaling', () => {
  const stroke = {
    id: 's1',
    docId: 1,
    kind: 'stroke' as const,
    page: 1,
    data: {
      points: [
        [100, 100],
        [200, 100]
      ],
      color: '#000',
      width: 1
    },
    updatedAt: '2024-01-01T00:00:00Z'
  };

  it('a larger eraser radius hits annotations a smaller one misses', () => {
    // point 10pt away from the stroke segment
    const p = { x: 150, y: 110 };
    expect(hitTestOp(stroke as never, p, 4)).toBe(false);
    expect(hitTestOp(stroke as never, p, 12)).toBe(true);
  });

  it('default tolerance matches the default eraser pref (6pt)', () => {
    // point 5pt away from the stroke segment
    expect(hitTestOp(stroke as never, { x: 150, y: 105 })).toBe(true); // default 6pt hits
    expect(hitTestOp(stroke as never, { x: 150, y: 105 }, 6)).toBe(true);
    expect(hitTestOp(stroke as never, { x: 150, y: 105 }, 4)).toBe(false); // 4pt misses
  });
});
