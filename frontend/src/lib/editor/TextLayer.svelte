<script lang="ts">
  import type { PageView } from '$lib/pdf/pdf';

  let { pv }: { pv: PageView } = $props();

  /**
   * Invisible text layer over the PDF page so the BROWSER's find-in-page
   * (Ctrl+F / Cmd+F) can search the PDF text. PDF text lives on a canvas,
   * which find cannot see; mirroring it into the DOM as transparent,
   * pointer-events:none spans makes matches findable and scrollable while
   * leaving every gesture (pointer events pass straight through) and the
   * visual rendering untouched.
   */
  interface Span {
    str: string;
    left: number;
    top: number;
    width: number;
    height: number;
  }

  const spans = $derived.by<Span[]>(() => {
    const out: Span[] = [];
    for (const item of pv.textItems) {
      const r = item.rect;
      // PDF y grows upward (r.y is the bottom edge); viewport conversion flips it.
      const [x1, y1] = pv.viewport.convertToViewportPoint(r.x, r.y + r.h);
      const [x2, y2] = pv.viewport.convertToViewportPoint(r.x + r.w, r.y);
      out.push({
        str: item.str,
        left: x1,
        top: y1,
        width: Math.max(1, x2 - x1),
        height: Math.max(1, y2 - y1)
      });
    }
    return out;
  });
</script>

{#if spans.length > 0}
  <div
    class="text-layer"
    style:width="{pv.width}px"
    style:height="{pv.height}px"
    aria-hidden="true"
  >
    {#each spans as s, i (i)}
      <span
        class="tx"
        style:left="{s.left}px"
        style:top="{s.top}px"
        style:width="{s.width}px"
        style:height="{s.height}px"
        style:font-size="{s.height}px"
      >
        {s.str}
      </span>
    {/each}
  </div>
{/if}

<style>
  .text-layer {
    position: absolute;
    left: 0;
    top: 0;
    overflow: hidden;
    pointer-events: none; /* all gestures pass through to the canvas/overlay */
    z-index: 1; /* above the canvas, below the annotation overlay */
  }

  .tx {
    position: absolute;
    color: transparent; /* invisible but findable by browser find-in-page */
    white-space: pre;
    line-height: 1;
    overflow: hidden;
    transform-origin: left top;
  }
</style>
