import { describe, expect, it } from 'vitest';
import {
  smoothInit,
  smoothStep,
  pointWidth,
  taperWidths,
  MIN_W,
  MAX_W
} from '../src/lib/editor/smoothing';

describe('smoothStep', () => {
  it('amount 0 passes points through nearly raw', () => {
    const s = smoothInit([0, 0], 0);
    const [x, y] = smoothStep(s, [10, 0], 8, 0);
    expect(x).toBeGreaterThan(9);
    expect(y).toBe(0);
  });

  it('higher amount smooths more (lags behind)', () => {
    const a = smoothInit([0, 0], 0);
    const b = smoothInit([0, 0], 0);
    const pa = smoothStep(a, [10, 0], 8, 0.2);
    const pb = smoothStep(b, [10, 0], 8, 0.9);
    expect(pb[0]).toBeLessThan(pa[0]);
  });

  it('large flick jumps stay responsive even with strong smoothing', () => {
    const s = smoothInit([0, 0], 0);
    const [x] = smoothStep(s, [100, 0], 8, 0.9);
    expect(x).toBeGreaterThan(99);
  });

  it('converges to a stationary point', () => {
    const s = smoothInit([0, 0], 0);
    let last: [number, number] = [0, 0];
    for (let i = 1; i <= 200; i++) last = smoothStep(s, [5, 5], i * 8, 0.8);
    expect(Math.hypot(last[0] - 5, last[1] - 5)).toBeLessThan(0.01);
  });
});

describe('pointWidth', () => {
  it('fast strokes get thinner, clamped', () => {
    expect(pointWidth(2, undefined, 100000, false)).toBeLessThan(2);
    expect(pointWidth(2, undefined, 100000, false)).toBeGreaterThanOrEqual(MIN_W);
  });

  it('pressure scales width when enabled, ignored when disabled', () => {
    const w = pointWidth(2, 1, 0, true);
    expect(w).toBeCloseTo(2 * 1.4 * 1.5 > MAX_W ? MAX_W : 2 * 1.4 * 1.5, 5);
    expect(pointWidth(2, 1, 0, false)).toBeCloseTo(Math.min(MAX_W, 2 * 1.4), 5);
  });

  it('clamps to MIN_W..MAX_W', () => {
    expect(pointWidth(100, 1, 0, true)).toBe(MAX_W);
    expect(pointWidth(0.01, undefined, 100000, false)).toBe(MIN_W);
  });
});

describe('taperWidths', () => {
  it('ramps both ends down and leaves the middle intact', () => {
    const out = taperWidths([4, 4, 4, 4, 4, 4, 4, 4], true, 2, 0.5);
    expect(out[0]).toBeLessThan(4);
    expect(out[out.length - 1]).toBeLessThan(4);
    expect(out[0]).toBeCloseTo(out[out.length - 1], 5);
    expect(out[3]).toBe(4);
    expect(out[4]).toBe(4);
  });

  it('is a no-op when off or stroke too short', () => {
    const w = [4, 4];
    expect(taperWidths(w, false)).toBe(w);
    expect(taperWidths(w, true)).toBe(w);
  });
});

describe('pointWidth pen tips', () => {
  it('ballpoint keeps the classic velocity thinning', () => {
    const slow = pointWidth(1, undefined, 0, false, 'ballpoint');
    const fast = pointWidth(1, undefined, 3000, false, 'ballpoint');
    expect(slow).toBeGreaterThan(fast);
  });

  it('fountain thins more aggressively at speed than ballpoint', () => {
    const f = pointWidth(1, undefined, 3000, false, 'fountain');
    const b = pointWidth(1, undefined, 3000, false, 'ballpoint');
    expect(f).toBeLessThan(b);
  });

  it('brush has a broader base width than ballpoint', () => {
    const brush = pointWidth(1, undefined, 0, false, 'brush');
    const ball = pointWidth(1, undefined, 0, false, 'ballpoint');
    expect(brush).toBeGreaterThan(ball);
  });

  it('brush responds more strongly to pressure than ballpoint', () => {
    const lightBrush = pointWidth(1, 0.1, 0, true, 'brush');
    const hardBrush = pointWidth(1, 1.0, 0, true, 'brush');
    const lightBall = pointWidth(1, 0.1, 0, true, 'ballpoint');
    const hardBall = pointWidth(1, 1.0, 0, true, 'ballpoint');
    expect(hardBrush / lightBrush).toBeGreaterThan(hardBall / lightBall);
  });

  it('defaults to ballpoint when no tip is passed (backward compatible)', () => {
    expect(pointWidth(1, 0.5, 100, true)).toBe(pointWidth(1, 0.5, 100, true, 'ballpoint'));
  });
});
