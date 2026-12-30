<script lang="ts">
  import { onMount } from 'svelte';
  import AnnotationLayer from './AnnotationLayer.svelte';
  import TextLayer from './TextLayer.svelte';
  import Icon from '$lib/components/Icon.svelte';
  import { pageOps, submitTextDraft } from './ops';
  import { prefs } from '$lib/prefs.svelte';
  import { renderOnce } from './document';
  import { scheduleTextExtraction } from '$lib/pdf/pdf';
  import { pdfToScreen } from './render';
  import type { StrokeData, TextData } from '$lib/types';
  import type { PageView } from '$lib/pdf/pdf';
  import type { EditorStore } from './store.svelte';

  let { store, pv }: { store: EditorStore; pv: PageView } = $props();

  /** margin notes strip widths in CSS px (at rendered zoom) */
  const NOTE_W_LEFT = 300;
  const NOTE_W_RIGHT = 600;
  // The page column is zoom-scaled; keep the margin controls at their actual
  // Stitch touch-target size instead of shrinking them with the PDF.
  const controlScale = $derived(1 / (store.cssScale || 1));

  // strokes whose points fall outside the page rect are margin notes
  const marginOps = $derived(
    pageOps(store, pv.num).filter((op) => {
      if (op.kind !== 'stroke') return false;
      return (op.data as StrokeData).points.some(([x, y]) => {
        const [sx] = pv.viewport.convertToViewportPoint(x, y);
        return sx < -2 || sx > pv.width + 2;
      });
    })
  );
  const hasLeftNotes = $derived(
    marginOps.some((op) =>
      (op.data as StrokeData).points.some(([x]) => pv.viewport.convertToViewportPoint(x, 0)[0] < -2)
    )
  );
  const hasRightNotes = $derived(
    marginOps.length > 0 && !hasLeftNotes
      ? true
      : marginOps.some((op) =>
          (op.data as StrokeData).points.some(
            ([x]) => pv.viewport.convertToViewportPoint(x, 0)[0] > pv.width + 2
          )
        )
  );

  const sides = $derived(store.noteSides[pv.num]);
  // strips open when toggled, or automatically when the page already has margin notes
  const stripW = $derived.by(() => {
    const w = { left: 0, right: 0 };
    if (sides === 'left' || sides === 'both' || (!sides && hasLeftNotes)) w.left = NOTE_W_LEFT;
    if (sides === 'right' || sides === 'both' || (!sides && hasRightNotes)) w.right = NOTE_W_RIGHT;
    return w;
  });
  const lw = $derived(stripW.left);
  const rw = $derived(stripW.right);

  // only mounted (visible) pages pay for text extraction; re-run when the
  // page view object is rebuilt (zoom change). Extractions are serialized
  // through a shared chain (scheduleTextExtraction) so a window of newly
  // mounted pages can't burst the main thread all at once. The view is
  // $state (see pageView.svelte.ts), so textItems updates are reactive.
  $effect(() => {
    scheduleTextExtraction(pv);
  });

  // windowing unmounts offscreen pages; when a page remounts its canvas is a
  // fresh blank element — repaint it (rerender only paints at zoom time)
  onMount(() => {
    const c = store.int.canvases[pv.num];
    if (!c) return;
    // remount (window shift while zooming/scrolling): blit the cached bitmap
    // synchronously so the page is never blank, then repaint async if stale
    const bmp = store.int.bitmap.get(pv.num);
    if (bmp && store.int.painted.get(pv.num) === pv) {
      c.style.width = bmp.style.width;
      c.style.height = bmp.style.height;
      c.width = bmp.width;
      c.height = bmp.height;
      c.getContext('2d')?.drawImage(bmp, 0, 0);
      return;
    }
    void renderOnce(store, pv, c);
  });
</script>

<div
  class="page"
  data-page={pv.num}
  bind:this={store.int.pageEls[pv.num]}
  style:width="{pv.width}px"
  style:height="{pv.height}px"
>
  {#if lw}<div class="note-strip left" style:width="{lw}px"></div>{/if}
  {#if rw}<div class="note-strip right" style:width="{rw}px"></div>{/if}
  <canvas bind:this={store.int.canvases[pv.num]}></canvas>
  <TextLayer {pv} />
  <AnnotationLayer {store} {pv} {lw} {rw} />
  {#if store.tool === 'eraser' && store.hover && store.hover.page === pv.num}
    {@const [hx, hy] = pdfToScreen(pv, store.hover.x, store.hover.y)}
    {@const r = prefs.eraserSize * pv.viewport.scale}
    <div
      class="eraser-cursor"
      style:left="{hx - r}px"
      style:top="{hy - r}px"
      style:width="{2 * r}px"
      style:height="{2 * r}px"
    ></div>
  {/if}
  <button
    class="note-toggle left"
    class:open={lw > 0}
    style:transform={`scale(${controlScale})`}
    style:transform-origin="top left"
    title="Notes strip on the left"
    onpointerdown={(e) => e.stopPropagation()}
    onpointerup={(e) => {
      if (e.button !== 0) return;
      e.stopPropagation();
      store.toggleNotes(pv.num, 'left');
    }}
    onclick={(e) => {
      if (e.detail === 0) store.toggleNotes(pv.num, 'left');
    }}
  >
    <Icon name={lw > 0 ? 'sticky_note_2' : 'note_add'} size={16} />
    <span class="toggle-label">{lw > 0 ? 'Margin Open' : 'Margin'}</span>
    {#if marginOps.length}<span class="badge">{marginOps.length}</span>{/if}
  </button>
  <button
    class="note-toggle right"
    class:open={rw > 0}
    style:transform={`scale(${controlScale})`}
    style:transform-origin="top right"
    title="Notes strip on the right"
    onpointerdown={(e) => e.stopPropagation()}
    onpointerup={(e) => {
      if (e.button !== 0) return;
      e.stopPropagation();
      store.toggleNotes(pv.num, 'right');
    }}
    onclick={(e) => {
      if (e.detail === 0) store.toggleNotes(pv.num, 'right');
    }}
  >
    <Icon name={rw > 0 ? 'sticky_note_2' : 'note_add'} size={16} />
    <span class="toggle-label">{rw > 0 ? 'Margin Open' : 'Margin'}</span>
    {#if marginOps.length}<span class="badge">{marginOps.length}</span>{/if}
  </button>

  {#each pageOps(store, pv.num) as op (op.id)}
    {#if op.kind === 'text'}
      {@const d = op.data as TextData}
      {@const [sx, sy] = pdfToScreen(pv, d.x, d.y)}
      <div
        class="textnote"
        class:selectable={store.tool === 'select'}
        class:selected={store.selected === op.id}
        style:left="{sx}px"
        style:top="{sy - d.size * pv.viewport.scale}px"
        style:color={d.color}
        style:font-size="{d.size * pv.viewport.scale}px"
        onpointerdown={(e) => {
          if (store.tool === 'select') {
            e.stopPropagation();
            store.selected = op.id;
          }
        }}
      >
        {d.text}
      </div>
    {/if}
  {/each}

  {#if store.textDraft && store.textDraft.page === pv.num}
    <div class="text-draft" style:left="{store.textDraft.sx}px" style:top="{store.textDraft.sy}px">
      <textarea
        bind:value={store.textDraft.value}
        autofocus
        placeholder="Type note… (Enter to save, Esc to cancel)"
        onkeydown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            submitTextDraft(store);
          }
          if (e.key === 'Escape') store.textDraft = null;
        }}
        onblur={() => submitTextDraft(store)}></textarea>
    </div>
  {/if}
</div>

<style>
  .page {
    position: relative;
    box-shadow: var(--shadow-lg);
    background: var(--paper);
    color: var(--paper-ink);
  }

  /* margin notes strips: extra freehand space attached to the page, same
     height, rendered outside the page rect (strokes there have x < 0 or
     x > pageWidth in PDF coords) */
  .note-strip {
    position: absolute;
    top: 0;
    height: 100%;
    background-color: var(--margin-strip);
    background-image: radial-gradient(var(--dot-grid) 1px, transparent 1px);
    background-size: 16px 16px;
    border: 1px solid var(--border-strong);
    box-sizing: border-box;
  }

  /* small gap between the page and the notes strip */
  .note-strip.left {
    right: calc(100% + 8px);
    border-right: none;
    border-radius: 8px;
  }

  .note-strip.right {
    left: calc(100% + 8px);
    border-left: none;
    border-radius: 8px;
  }

  .note-toggle {
    position: absolute;
    top: 10px;
    z-index: 6;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    min-height: 44px;
    padding: 6px 12px;
    border-radius: 8px;
    background: var(--panel-2);
    border: 1px solid var(--border-strong);
    color: var(--muted);
    font-size: 12px;
    font-weight: 500;
    box-shadow: var(--shadow-lg);
    opacity: 0;
    transition: opacity 0.15s;
  }

  .page:hover .note-toggle,
  .note-toggle.open {
    opacity: 1;
  }

  /* Touch devices have no hover — always show the toggle buttons so they can
     be discovered and tapped. Without this they're invisible on iPad. */
  @media (pointer: coarse) {
    .note-toggle {
      opacity: 1;
    }
  }

  .note-toggle:hover {
    color: var(--text);
  }

  .note-toggle.open {
    background: var(--panel-3);
    border-color: var(--accent);
    color: var(--accent-2);
    font-weight: 600;
  }

  .note-toggle.left {
    left: 10px;
  }

  .note-toggle.right {
    right: 10px;
  }

  .toggle-label {
    font-size: 12px;
    font-weight: inherit;
    white-space: nowrap;
  }

  .note-toggle .badge {
    background: var(--panel-4);
    border-radius: 999px;
    padding: 0 5px;
  }

  .note-toggle.open .badge {
    background: color-mix(in srgb, var(--on-accent) 25%, transparent);
  }

  canvas {
    display: block;
  }

  .eraser-cursor {
    position: absolute;
    border: 1.5px solid var(--accent);
    border-radius: 50%;
    background: color-mix(in srgb, var(--accent) 12%, transparent);
    pointer-events: none;
    z-index: 7;
    box-sizing: border-box;
  }

  .textnote {
    position: absolute;
    transform: translateY(-100%);
    white-space: pre-wrap;
    max-width: 320px;
    font-weight: 500;
    line-height: 1.25;
    pointer-events: none;
    text-shadow: 0 1px 2px rgba(255, 255, 255, 0.6);
  }

  .textnote.selectable {
    pointer-events: all;
    cursor: pointer;
  }

  .textnote.selected {
    filter: drop-shadow(0 0 4px var(--accent));
  }

  .text-draft {
    position: absolute;
    transform: translateY(-100%);
    z-index: 10;
  }

  .text-draft textarea {
    min-width: 220px;
    min-height: 60px;
    background: #fffbe6;
    color: #111;
    border: 1px solid #eab308;
    border-radius: 6px;
    padding: 6px 8px;
    font-size: 14px;
    font: inherit;
  }
</style>
