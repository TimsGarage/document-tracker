import { describe, expect, it } from 'vitest';
import { strokeLivePath, strokeOutline } from '../src/lib/editor/render';
import type { PageView } from '../src/lib/pdf/pdf';

// Regression guard for the iPad freeze incident: the in-progress stroke
// preview rebuilt the full variable-width outline (strokeOutline) on every
// Pencil sample — O(n²) per stroke, multi-second main-thread freezes while
// writing. The preview now uses strokeLivePath (one L command per point,
// rebuilt at most once per animation frame thanks to sample buffering in
// pointer.ts); the expensive outline is computed once when the op lands.
const pv = {
  viewport: {
    scale: 2,
    convertToViewportPoint: (x: number, y: number): [number, number] => [x * 2, y * 2]
  }
} as PageView;

describe('strokeLivePath (live pen preview)', () => {
  it('emits one M then one L per point — no curves, no width outline', () => {
    const path = strokeLivePath(pv, [
      [1, 1],
      [2, 2],
      [3, 3]
    ]);
    expect(path).toBe('M2.00,2.00L4.00,4.00L6.00,6.00');
    expect(path).not.toContain('Q');
    expect(path).not.toContain('A');
    expect(path).not.toContain('Z');
  });

  it('handles a single point (tap dot) and empty input', () => {
    expect(strokeLivePath(pv, [[5, 5]])).toBe('M10.00,10.00');
    expect(strokeLivePath(pv, [])).toBe('');
  });

  it('stays linear in cost: a 10k-point stroke is a single flat string', () => {
    const pts: [number, number][] = Array.from(
      { length: 10_000 },
      (_, i) => [i, i] as [number, number]
    );
    const t0 = performance.now();
    const path = strokeLivePath(pv, pts);
    const dt = performance.now() - t0;
    expect(path.startsWith('M0.00,0.00')).toBe(true);
    expect(path.endsWith('19998.00,19998.00')).toBe(true);
    // generous bound for slow CI machines; the old per-sample outline rebuild
    // at this length took seconds per call
    expect(dt).toBeLessThan(500);
  });
});

describe('strokeOutline memoization', () => {
  it('returns the identical path for repeated calls with the same data + scale', () => {
    const data = {
      points: [
        [0, 0],
        [10, 10],
        [20, 0]
      ] as [number, number][],
      widths: [2, 2, 2],
      color: '#000',
      width: 2
    };
    const a = strokeOutline(pv, data);
    const b = strokeOutline(pv, data);
    expect(a).toBe(b);
    // a different scale must NOT hit the cache
    const pv2 = {
      viewport: {
        scale: 3,
        convertToViewportPoint: (x: number, y: number): [number, number] => [x * 3, y * 3]
      }
    } as PageView;
    const c = strokeOutline(pv2, data);
    expect(c).not.toBe(a);
  });
});
