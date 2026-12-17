<script lang="ts">
  import { charRectAt, rectTop, rectRight } from '$lib/pdf/geometry';
  import { pageOps, liveSelectionQuads } from './ops';
  import {
    onPointerDown,
    onPointerMove,
    onPointerUp,
    onPointerEnd,
    cancelDrawing
  } from './pointer';
  import { strokePoints, strokeOutline, quadPoints, pdfToScreen, opScreenBBox } from './render';
  import { prefs } from '$lib/prefs.svelte';
  import type { HighlightData, StrokeData } from '$lib/types';
  import type { PageView } from '$lib/pdf/pdf';
  import { isDrawTool } from './types';
  import type { EditorStore } from './store.svelte';

  let {
    store,
    pv,
    lw = 0,
    rw = 0
  }: { store: EditorStore; pv: PageView; lw?: number; rw?: number } = $props();

  const isDrawMode = $derived(isDrawTool(store.tool));

  // cull ops that are entirely outside the visible band of this page (huge
  // note-heavy pages would otherwise render hundreds of off-screen strokes)
  const visibleOps = $derived.by(() => {
    void store.scrollTick; // re-cull on every scroll frame (scrollTop is not reactive)
    const el = store.scrollEl;
    let ops = pageOps(store, pv.num);
    // no culling in select/eraser (culled strokes must stay clickable), and not
    // during the CSS-zoom preview (scrollTop units change until rerender commits)
    if (!el || store.tool === 'select' || store.tool === 'eraser' || store.zoom !== store.renderedZoom) {
      return ops;
    }
    const top = store.topOf(pv.num);
    const s = store.cssScale;
    const lo = el.scrollTop / s - top - 40;
    const hi = (el.scrollTop + el.clientHeight) / s - top + 40;
    const culled = ops.filter((op) => {
      const [, minY, , maxY] = opScreenBBox(pv, op);
      return maxY >= lo && minY <= hi;
    });
    // cap rendered ops per page (after culling) so note-heavy pages can't
    // create 10k SVG nodes; keep the most recent ops when over the cap
    return culled.length > 2000 ? culled.slice(-2000) : culled;
  });
  // the overlay spans the margin note strips too, so strokes with x outside
  // the page rect render (and can be drawn) there; toPdf() maps them back
  const overlayW = $derived(pv.width + lw + rw);
</script>

<svg
  class="overlay"
  class:select-mode={store.tool === 'select'}
  class:hl-mode={store.tool === 'highlight'}
  class:eraser-mode={store.tool === 'eraser'}
  class:draw-mode={isDrawMode}
  style:left="{-lw}px"
  width={overlayW}
  height={pv.height}
  viewBox="{-lw} 0 {overlayW} {pv.height}"
  onpointerdown={(e) => onPointerDown(store, pv, e)}
  onpointermove={(e) => onPointerMove(store, pv, e)}
  onpointerup={(e) => { onPointerEnd(store, e); onPointerUp(store, pv); }}
  onpointercancel={(e) => { onPointerEnd(store, e); cancelDrawing(store); }}
  onpointerleave={(e) => { onPointerEnd(store, e); store.hover = null; }}
>
  {#if store.tool === 'highlight' && store.hover && store.hover.page === pv.num && !store.drawing}
    {@const cr = charRectAt(pv.textItems, store.hover)}
    {#if cr}
      {@const [hx1, hy1] = pdfToScreen(pv, cr.x, rectTop(cr))}
      {@const [hx2, hy2] = pdfToScreen(pv, rectRight(cr), cr.y)}
      <rect class="hover-char" x={hx1} y={hy1} width={Math.max(1, hx2 - hx1)} height={Math.max(1, hy2 - hy1)} />
      <rect class="hover-char-bar" x={hx1} y={hy2 - 2} width={Math.max(1, hx2 - hx1)} height="2" />
    {/if}
  {/if}

  {#each visibleOps as op (op.id)}
    {#if op.kind === 'stroke'}
      {@const d = op.data as StrokeData}
      {#if d.widths}
        <path
          class="shape"
          class:selected={store.selected === op.id}
          d={strokeOutline(pv, d)}
          fill={d.color}
          onpointerdown={(e) => { if (store.tool === 'select') { e.stopPropagation(); store.selected = op.id; } }}
        />
      {:else}
        <polyline
          class="shape"
          class:selected={store.selected === op.id}
          points={strokePoints(pv, d)}
          fill="none"
          stroke={d.color}
          stroke-width={d.width * pv.viewport.scale}
          stroke-linecap="round"
          stroke-linejoin="round"
          onpointerdown={(e) => { if (store.tool === 'select') { e.stopPropagation(); store.selected = op.id; } }}
        />
      {/if}
    {:else if op.kind === 'highlight'}
      {@const d = op.data as HighlightData}
      {#each d.quads as q, qi (qi)}
        <polygon
          class="shape"
          class:selected={store.selected === op.id}
          points={quadPoints(pv, q)}
          fill={d.color}
          opacity="0.45"
          onpointerdown={(e) => { if (store.tool === 'select') { e.stopPropagation(); store.selected = op.id; } }}
        />
      {/each}
    {/if}
  {/each}

  {#if store.drawing && store.drawing.page === pv.num && store.drawing.kind === 'pen'}
    {@const dd = store.drawing}
    {#if dd.widths.length > 1}
      <path
        d={strokeOutline(pv, { points: dd.points, color: prefs.pen.color, width: prefs.pen.width, widths: dd.widths })}
        fill={prefs.pen.color}
      />
    {:else}
      <polyline
        points={strokePoints(pv, { points: dd.points, color: prefs.pen.color, width: prefs.pen.width })}
        fill="none"
        stroke={prefs.pen.color}
        stroke-width={prefs.pen.width * pv.viewport.scale}
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    {/if}
  {/if}
  {#if store.drawing && store.drawing.page === pv.num && store.drawing.kind === 'highlight'}
    {#each liveSelectionQuads(store, pv, store.drawing) as q, qi (qi)}
      <polygon
        class="live-selection"
        points={quadPoints(pv, q)}
        fill={store.hlColor}
        opacity="0.5"
        stroke={store.hlColor}
        stroke-opacity="0.9"
        stroke-width="1"
      />
    {/each}
  {/if}
</svg>

<style>
  .overlay {
    position: absolute;
    inset: 0;
    /* select/text tools: let vertical drags scroll the page */
    touch-action: pan-y;
  }

  /* pen/highlight: capture the whole gesture (two-finger pan is handled in JS) */
  .overlay.draw-mode {
    touch-action: none;
  }

  .overlay.select-mode {
    pointer-events: none;
  }

  .overlay.select-mode :global(.shape) {
    pointer-events: all;
    cursor: pointer;
  }

  .overlay.hl-mode {
    cursor: text;
  }

  .overlay.eraser-mode {
    cursor: cell;
  }

  .shape.selected {
    filter: drop-shadow(0 0 4px var(--accent));
  }

  .hover-char {
    fill: var(--accent);
    opacity: 0.18;
    pointer-events: none;
  }

  .hover-char-bar {
    fill: var(--accent);
    opacity: 0.9;
    pointer-events: none;
  }

  .live-selection {
    pointer-events: none;
  }
</style>
