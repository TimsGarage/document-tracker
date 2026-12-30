import { describe, expect, it } from 'vitest';
import { smoothOpenPath, strokeOutline } from '../src/lib/editor/render';
import type { PageView } from '../src/lib/pdf/pdf';
import type { StrokeData } from '../src/lib/types';

const pv = {
  viewport: {
    scale: 1,
    convertToViewportPoint: (x: number, y: number): [number, number] => [x, y]
  }
} as PageView;

describe('stroke geometry', () => {
  it('uses quadratic curves instead of straight joins for three or more points', () => {
    const path = smoothOpenPath([
      [0, 0],
      [10, 10],
      [20, 0],
      [30, 10]
    ]);
    expect(path).toContain('Q');
    expect(path).not.toContain('L');
    expect(path.startsWith('M0.00,0.00')).toBe(true);
    expect(path.endsWith('30.00,10.00')).toBe(true);
  });

  it('keeps two-point strokes as a simple line', () => {
    expect(
      smoothOpenPath([
        [0, 0],
        [10, 10]
      ])
    ).toBe('M0.00,0.00L10.00,10.00');
  });

  it('uses a closed round capsule with average width for two-point flicks', () => {
    const path = strokeOutline(pv, {
      points: [
        [0, 0],
        [10, 0]
      ],
      widths: [2, 4],
      color: '#000000',
      width: 2
    });
    expect(path).toBe(
      'M0.00,-1.50L10.00,-1.50A1.5,1.5 0 0 1 10.00,1.50L0.00,1.50A1.5,1.5 0 0 1 0.00,-1.50Z'
    );
  });

  it('rounds the caps on sparse outlines with three samples', () => {
    const path = strokeOutline(pv, {
      points: [
        [0, 0],
        [10, 10],
        [20, 0]
      ],
      widths: [2, 2, 2],
      color: '#000000',
      width: 2
    });
    expect(path).toContain('A');
    expect(path.endsWith('Z')).toBe(true);
  });

  it('builds a closed curved outline without mutating stroke data', () => {
    const data: StrokeData = {
      points: [
        [0, 0],
        [10, 10],
        [20, 0],
        [30, 10]
      ],
      widths: [2, 2, 2, 2],
      color: '#000000',
      width: 2
    };
    const before = JSON.stringify(data);
    const path = strokeOutline(pv, data);
    expect(path).toContain('Q');
    expect(path.endsWith('Z')).toBe(true);
    expect(path).not.toContain('NaN');
    expect(JSON.stringify(data)).toBe(before);
  });
});
