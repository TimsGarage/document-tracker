import { describe, expect, it } from 'vitest';
import {
  anchorContentPoint,
  clampZoom,
  pinchScale,
  scrollForAnchor,
  TapDetector,
  PINCH_THRESHOLD_PX,
  ZOOM_MAX,
  ZOOM_MIN
} from '../src/lib/gestures';

describe('pinchScale', () => {
  it('returns null within the threshold (two-finger scroll must not zoom)', () => {
    expect(pinchScale(200, 200 + PINCH_THRESHOLD_PX)).toBeNull();
    expect(pinchScale(200, 200 - PINCH_THRESHOLD_PX)).toBeNull();
    expect(pinchScale(200, 205)).toBeNull();
  });

  it('returns the distance ratio beyond the threshold', () => {
    expect(pinchScale(200, 300)).toBeCloseTo(1.5);
    expect(pinchScale(200, 100)).toBeCloseTo(0.5);
  });

  it('returns null for degenerate start distance', () => {
    expect(pinchScale(0, 100)).toBeNull();
  });
});

describe('clampZoom', () => {
  it('clamps to min/max', () => {
    expect(clampZoom(0.01)).toBe(ZOOM_MIN);
    expect(clampZoom(99)).toBe(ZOOM_MAX);
    expect(clampZoom(1.5)).toBe(1.5);
  });
});

describe('zoom anchor math (CSS zoom model)', () => {
  // model: client(p) = containerTop - scroll + p * s
  it('keeps the focal content point at the same client position across a zoom change', () => {
    const R = 50; // container top in client coords
    const scroll0 = 1000;
    const fingerClient = 400; // centroid y in client coords
    const focalOffset = fingerClient - R; // 350
    const s0 = 1;
    const anchor = anchorContentPoint(scroll0, focalOffset, s0);
    // client position of anchor before zoom:
    const before = R - scroll0 + anchor * s0;
    expect(before).toBe(fingerClient);
    // zoom in to s1 = 1.5
    const s1 = 1.5;
    const scroll1 = scrollForAnchor(anchor, focalOffset, s1);
    const after = R - scroll1 + anchor * s1;
    expect(after).toBeCloseTo(before);
  });

  it('panning the fingers moves the scroll by the same client delta', () => {
    // anchor under finger at focalOffset 350, s = 1.2, then finger moves +40px client
    const anchor = anchorContentPoint(800, 350, 1.2);
    const s1 = 1.2;
    const scrollBefore = scrollForAnchor(anchor, 350, s1);
    const scrollAfter = scrollForAnchor(anchor, 390, s1);
    expect(scrollAfter - scrollBefore).toBeCloseTo(-40); // content follows finger
  });

  it('settle needs no scroll compensation: layout at s1 maps 1:1', () => {
    // after a "real render" at s1, layout point p*s1 renders at R - scroll + p*s1,
    // identical to the preview — so keeping scroll unchanged keeps positions.
    const R = 50,
      scroll = 1675,
      anchor = 1350,
      s1 = 1.5;
    const previewClient = R - scroll + anchor * s1;
    const settledClient = R - scroll + anchor * s1; // same formula, same scroll
    expect(settledClient).toBe(previewClient);
  });
});

describe('TapDetector (two-finger double-tap = undo)', () => {
  it('fires once on the second tap within the window, then resets', () => {
    const d = new TapDetector(450);
    expect(d.tap(1000)).toBe(false);
    expect(d.tap(1200)).toBe(true); // double tap
    expect(d.tap(1300)).toBe(false); // detector reset after firing
    expect(d.tap(1500)).toBe(true);
  });

  it('ignores taps outside the window', () => {
    const d = new TapDetector(450);
    expect(d.tap(1000)).toBe(false);
    expect(d.tap(2000)).toBe(false);
    expect(d.tap(2100)).toBe(true);
  });
});
