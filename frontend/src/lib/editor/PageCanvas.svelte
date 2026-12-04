<script lang="ts">
  import AnnotationLayer from './AnnotationLayer.svelte';
  import { pageOps, submitTextDraft } from './ops';
  import { pdfToScreen } from './render';
  import type { TextData } from '$lib/types';
  import type { PageView } from '$lib/pdf/pdf';
  import type { EditorStore } from './store.svelte';

  let { store, pv }: { store: EditorStore; pv: PageView } = $props();
</script>

<div
  class="page"
  bind:this={store.int.pageEls[pv.num]}
  style:width="{pv.width}px"
  style:height="{pv.height}px"
>
  <canvas bind:this={store.int.canvases[pv.num]}></canvas>
  <AnnotationLayer {store} {pv} />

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
        onpointerdown={(e) => { if (store.tool === 'select') { e.stopPropagation(); store.selected = op.id; } }}
      >{d.text}</div>
    {/if}
  {/each}

  {#if store.textDraft && store.textDraft.page === pv.num}
    <div class="text-draft" style:left="{store.textDraft.sx}px" style:top="{store.textDraft.sy}px">
      <textarea
        bind:value={store.textDraft.value}
        autofocus
        placeholder="Type note… (Enter to save, Esc to cancel)"
        onkeydown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submitTextDraft(store); }
          if (e.key === 'Escape') store.textDraft = null;
        }}
        onblur={() => submitTextDraft(store)}
      ></textarea>
    </div>
  {/if}
</div>

<style>
  .page {
    position: relative;
    box-shadow: 0 4px 24px rgba(0, 0, 0, 0.5);
    background: white;
  }

  canvas {
    display: block;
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
