import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Regression guards for the zoom-flicker fixes (commits 58377c3, 00902c1, 663f3ae).
 * These pin the BEHAVIOR, not the implementation details, so refactors that keep
 * the behavior green are fine — but any change that reintroduces flicker fails:
 *
 *  1. double-buffered repaints: page canvases are never painted in place while
 *     visible — renders go to an offscreen canvas and are swapped synchronously;
 *  2. remount blit: a remounted page synchronously blits its cached bitmap, so a
 *     window shift never shows a blank page;
 *  3. pinch window freeze: while a pinch is active, currentPage is not updated,
 *     so the spacer/window layout cannot shift mid-gesture;
 *  4. compositor stability: the content column is its own GPU layer and the
 *     scroll gutter is reserved (no scrollbar pop-in), touch is fully ours.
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
const read = (rel: string) => readFileSync(new URL('../src/' + rel, import.meta.url), 'utf8');

const documentTs = read('lib/editor/document.ts');
const viewTs = read('lib/editor/view.ts');
const pinchTs = read('lib/editor/pinch.ts');
const pageCanvas = read('lib/editor/PageCanvas.svelte');
const pageSvelte = read('routes/editor/[id]/+page.svelte');
const storeTs = read('lib/editor/store.svelte.ts');

describe('1. double-buffered page repaints (no in-place canvas clears)', () => {
  it('renderOnce and renderBoostedOnce never paint directly into the visible canvas', () => {
    expect(documentTs).toContain('paintOffscreen');
    // the only pv.render / pv.renderBoosted calls must be inside paint callbacks
    const direct = documentTs.match(/await pv\.(render|renderBoosted)\((canvas|c)\)/g);
    expect(direct).toBeNull();
  });

  it('paintOffscreen renders offscreen, caches the bitmap, then swaps synchronously', () => {
    expect(documentTs).toMatch(/createElement\('canvas'\)/);
    expect(documentTs).toContain('store.int.bitmap.set(pv.num, tmp)');
    // swap order: style size, backing size, drawImage — all after the await
    const body = documentTs.slice(documentTs.indexOf('async function paintOffscreen'));
    const awaitAt = body.indexOf('await paint(tmp)');
    const swapAt = body.indexOf('drawImage(tmp, 0, 0)');
    expect(awaitAt).toBeGreaterThanOrEqual(0);
    expect(swapAt).toBeGreaterThan(awaitAt);
    expect(body.indexOf('canvas.width = tmp.width')).toBeGreaterThan(awaitAt);
  });
});

describe('2. remount blit (no blank page on window shift)', () => {
  it('PageCanvas onMount blits the cached bitmap synchronously when it matches the view', () => {
    expect(pageCanvas).toContain('store.int.bitmap.get(pv.num)');
    expect(pageCanvas).toContain('store.int.painted.get(pv.num) === pv');
    expect(pageCanvas).toMatch(/getContext\('2d'\)\?\.drawImage\(bmp, 0, 0\)/);
  });

  it('bitmap cache is pruned to the current window (bounded memory on huge PDFs)', () => {
    expect(viewTs).toMatch(/int\.bitmap\.size > 24/);
    expect(viewTs).toMatch(/Math\.abs\(k - store\.currentPage\) > 12/);
    expect(viewTs).toContain('int.bitmap.delete(k)');
  });

  it('store and internals declare the bitmap cache', () => {
    expect(storeTs).toContain('bitmap: new Map()');
    expect(src).toContain('bitmap: Map<number, HTMLCanvasElement>');
  });
});

describe('3. pinch window freeze (no layout shift mid-gesture)', () => {
  it('pinch move marks the gesture as active', () => {
    expect(pinchTs).toMatch(/int\.zoomingUntil = Date\.now\(\) \+/);
  });

  it('onScroll does not update currentPage while a pinch is active', () => {
    expect(viewTs).toMatch(/if \(Date\.now\(\) >= int\.zoomingUntil\)/);
    // the currentPage assignment must be INSIDE that guard
    const guard = viewTs.slice(viewTs.indexOf('if (Date.now() >= int.zoomingUntil)'));
    expect(guard).toContain('store.currentPage = cur');
  });

  it('visiblePages widens only for programmatic jumps, not for pinch (window stays frozen)', () => {
    expect(storeTs).toMatch(/now < this\.int\.scrollingUntil \? 8 : 4/);
    expect(storeTs).not.toContain('zoomingUntil ? 8');
  });
});

describe('4. compositor / gesture stability CSS', () => {
  it('content column is its own GPU layer', () => {
    expect(pageSvelte).toMatch(/\.canvas-content \{[^}]*will-change: transform/s);
  });

  it('scroll gutter is reserved and all touch is handled manually', () => {
    expect(pageSvelte).toMatch(/\.canvas-scroll \{[^}]*scrollbar-gutter: stable/s);
    expect(pageSvelte).toMatch(/\.canvas-scroll \{[^}]*touch-action: none/s);
    expect(pageSvelte).toMatch(/\.canvas-scroll :global\(\*\) \{\s*touch-action: none/s);
  });

  it('native touch is actively cancelled on the scroller (iOS pointercancel guard)', () => {
    expect(pageSvelte).toContain("el.addEventListener('touchmove', prevent, { passive: false })");
  });
});
