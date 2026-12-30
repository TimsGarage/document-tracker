import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { anchorContentPoint, canvasContentStyle, scrollForAnchor } from '../src/lib/gestures';

/**
 * Regression guard for the pinch-zoom "jump on release" bug.
 *
 * The jump happened when the live preview used `transform: scale()` (visual only)
 * while layout/scroll stayed at the old zoom, combined with non-proportional
 * gaps/padding and scroll compensation at settle. The invariants below pin the
 * fix: CSS `zoom` (real layout) + zoom-proportional gap/padding + no settle
 * compensation + native scroll anchoring disabled.
 */

function readAllSrc(dir: string): string {
  let out = '';
  for (const entry of readdirSync(dir)) {
    const p = join(dir, entry);
    if (statSync(p).isDirectory()) out += readAllSrc(p);
    else if (/\.(svelte|ts|css)$/.test(entry)) out += readFileSync(p, 'utf8') + '\n';
  }
  return out;
}

const src = readAllSrc(new URL('../src', import.meta.url).pathname);

describe('zoom regression guards (source invariants)', () => {
  it('preview scale uses transform:scale inside an explicitly-sized wrapper (no CSS zoom — iOS Safari <17.4 ignores it)', () => {
    expect(src).toMatch(/canvasContentStyle\(\s*store\.zoom,\s*store\.renderedZoom\s*\)/);
    expect(src).toMatch(/transform:scale\(\{cssScale\}\)/);
    expect(src).toContain('transform-origin:top center');
    expect(src).toContain('canvas-zoom');
  });

  it('settle (rerender) performs NO scroll compensation — layout is already identical', () => {
    expect(src).not.toContain('scrollTop *=');
    expect(src).not.toContain('scrollLeft *=');
    expect(src).not.toContain('scrollTop +=');
    expect(src).not.toContain('scrollLeft +=');
  });

  it('native scroll anchoring is disabled on the scroll container', () => {
    expect(src).toContain('overflow-anchor: none');
  });
});

describe('canvasContentStyle', () => {
  it('never emits CSS zoom (unsupported on iOS Safari < 17.4); scale is applied via transform on the wrapper', () => {
    expect(canvasContentStyle(1, 1)).toBe('gap:24px;padding:24px;');
    expect(canvasContentStyle(3, 2)).not.toContain('zoom');
    expect(canvasContentStyle(3, 2)).not.toContain('transform');
  });

  it('gap/padding are exactly proportional to renderedZoom (linear layout)', () => {
    expect(canvasContentStyle(1, 2)).toContain('gap:48px;padding:48px;');
    expect(canvasContentStyle(1, 0.5)).toContain('gap:12px;padding:12px;');
  });
});

describe('pinch settle invariant (model simulation)', () => {
  it('focal point stays at the same client position from preview through settle', () => {
    // model: client(p) = containerTop - scroll + p * layoutScale
    const R = 50;
    let scroll = 1000;
    const renderedZoom0 = 1.4;
    let zoom = renderedZoom0;
    const centroid = 400;
    const focalOffset = centroid - R;
    const s0 = zoom / renderedZoom0;
    const anchor = anchorContentPoint(scroll, focalOffset, s0);
    const z1 = zoom * 1.25;
    const s1 = z1 / renderedZoom0;
    scroll = scrollForAnchor(anchor, focalOffset, s1);
    zoom = z1;
    const focalDuringPreview = R - scroll + anchor * s1;
    expect(focalDuringPreview).toBeCloseTo(centroid);
    const focalAfterSettle = R - scroll + anchor * s1; // same layout scale, same scroll
    expect(focalAfterSettle).toBeCloseTo(focalDuringPreview);
  });

  it('scroll-then-pinch and pinch-then-scroll settle identically (order independence)', () => {
    const R = 50;
    const simulate = (panFirst: boolean) => {
      let scroll = 500;
      const renderedZoom = 1.4;
      let zoom = renderedZoom;
      let anchor: number | null = null;
      const step = (centroid: number, spread: number) => {
        const s0 = zoom / renderedZoom;
        const z1 = Math.min(4, Math.max(0.4, zoom * spread));
        const s1 = z1 / renderedZoom;
        if (anchor === null) anchor = anchorContentPoint(scroll, centroid - R, s0);
        scroll = scrollForAnchor(anchor, centroid - R, s1);
        zoom = z1;
      };
      if (panFirst) {
        step(400, 1);
        scroll -= 120;
        step(300, 1.25);
      } else {
        step(400, 1.25);
        scroll -= 120;
        step(300, 1);
      }
      const sFinal = zoom / renderedZoom;
      return R - scroll + (anchor ?? 0) * sFinal;
    };
    expect(simulate(true)).toBeCloseTo(300);
    expect(simulate(false)).toBeCloseTo(300);
  });
});
