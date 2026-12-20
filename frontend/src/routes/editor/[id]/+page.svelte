<script lang="ts">
  import { onMount, onDestroy } from 'svelte';
  import { page } from '$app/stores';
  import { EditorStore } from '$lib/editor/store.svelte';
  import { loadDocument, rerender, connectSync, disconnectSync } from '$lib/editor/document';
  import {
    onScroll,
    loadToolbarPos,
    persistToolbarPos,
    loadViewState,
    applyViewState,
    persistViewState,
    schedulePersistView,
    gotoPage
  } from '$lib/editor/view';
  import { undo, deleteSelected } from '$lib/editor/ops';
  import { canvasContentStyle } from '$lib/gestures';
  import { isDrawTool } from '$lib/editor/types';
  import EditorHeader from '$lib/editor/EditorHeader.svelte';
  import Toolbar from '$lib/editor/Toolbar.svelte';
  import PageCanvas from '$lib/editor/PageCanvas.svelte';

  const store = new EditorStore(Number($page.params.id));

  // CSS `zoom` is unsupported on iOS Safari < 17.4 — apply the preview scale as
  // transform:scale on the content, with the wrapper sized to the scaled box so
  // scroll offsets stay in scaled pixels exactly like CSS zoom would give us.
  let contentEl: HTMLElement | undefined;
  let zoomW = $state(0);
  let zoomH = $state(0);
  const cssScale = $derived(store.renderedZoom > 0 ? store.zoom / store.renderedZoom : 1);
  // ResizeObserver (not a one-shot measure): spacer heights change on every
  // scroll as the render window moves — a stale wrapper height made pages
  // unreachable by scrolling after zooming on touch devices.
  $effect(() => {
    void cssScale; // re-measure when the pinch scale changes
    if (!contentEl) return;
    const measure = () => {
      // scrollWidth/Height = real content size; offsetWidth/Height would read the
      // flex-stretched box (feedback loop: zoomH = zoomH * scale -> overlap)
      zoomW = Math.max(contentEl!.scrollWidth * cssScale, store.scrollEl?.clientWidth ?? 0);
      zoomH = contentEl!.scrollHeight * cssScale;
    };
    const ro = new ResizeObserver(measure);
    ro.observe(contentEl);
    measure();
    return () => ro.disconnect();
  });

  // debounced real re-render on zoom change (CSS `zoom` gives the instant preview)
  $effect(() => {
    void store.zoom;
    clearTimeout(store.int.zoomTimer);
    store.int.zoomTimer = setTimeout(() => rerender(store), 200);
    schedulePersistView(store);
  });

  $effect(() => {
    void store.tbMode;
    void store.tbX;
    void store.tbY;
    persistToolbarPos(store);
  });

  $effect(() => {
    store.pageInput = store.currentPage;
  });

  // hard guarantee on top of touch-action (Safari): in draw mode a touch never becomes a scroll
  $effect(() => {
    const el = store.scrollEl;
    if (!el) return;
    const prevent = (e: TouchEvent) => {
      if (isDrawTool(store.tool)) e.preventDefault();
    };
    el.addEventListener('touchstart', prevent, { passive: false });
    return () => el.removeEventListener('touchstart', prevent);
  });

  function onKey(e: KeyboardEvent) {
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === 'TEXTAREA' || tag === 'INPUT') return;
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      undo(store);
      return;
    }
    if ((e.key === 'Delete' || e.key === 'Backspace') && store.selected) deleteSelected(store);
    if (e.key === 'Escape') {
      store.selected = null;
      store.textDraft = null;
    }
  }

  onMount(async () => {
    loadToolbarPos(store);
    // restore the saved zoom before rendering so pages build at that zoom
    const savedView = await loadViewState(store);
    if (savedView) store.zoom = savedView.zoom;
    try {
      await loadDocument(store);
    } catch (e) {
      store.error = e instanceof Error ? e.message : String(e);
      return;
    }
    // deep link ?page=N (from search results) wins over the saved position —
    // otherwise the saved-position restore would scroll back after the jump
    const pageParam = Number($page.url.searchParams.get('page'));
    const hasPageParam = pageParam >= 1 && pageParam <= store.pages.length;
    if (savedView && !hasPageParam) {
      store.int.maxScrollTop = savedView.scrollTop;
      store.int.savedTop = savedView.scrollTop;
      applyViewState(store, savedView);
    }
    if (hasPageParam) {
      store.currentPage = pageParam;
      gotoPage(store);
    }
    connectSync(store);
    window.addEventListener('keydown', onKey);
  });

  onDestroy(() => {
    disconnectSync(store);
    clearTimeout(store.int.zoomTimer);
    clearTimeout(store.int.viewSaveTimer);
    // keepalive save on unload; only send a pending reset if the session never
    // scrolled deep again (otherwise the reset would erase a deeper position)
    persistViewState(store, true, store.int.resetPending && store.int.maxScrollTop === 0);
    window.removeEventListener('keydown', onKey);
  });
</script>

<div class="editor">
  {#if store.error}<div class="error-banner">{store.error}</div>{/if}
  <EditorHeader {store} />

  <div
    class="canvas-scroll"
    class:draw-mode={isDrawTool(store.tool)}
    bind:this={store.scrollEl}
    onscroll={() => onScroll(store)}
  >
    <div class="canvas-zoom" style:width="{zoomW}px" style:height="{zoomH}px">
      <div
        class="canvas-content"
        bind:this={contentEl}
        style="{canvasContentStyle(store.zoom, store.renderedZoom)}transform:scale({cssScale});transform-origin:top center"
      >
        {#if store.visibleWindow.topPad > 0}<div style:height="{store.visibleWindow.topPad}px"></div>{/if}
        {#each store.visiblePages as pv (pv.num)}
          <PageCanvas {store} {pv} />
        {/each}
        {#if store.visibleWindow.bottomPad > 0}<div style:height="{store.visibleWindow.bottomPad}px"></div>{/if}
      </div>
    </div>
  </div>

  <Toolbar {store} />
</div>

<style>
  .editor {
    display: flex;
    flex-direction: column;
    height: 100vh;
    overflow: hidden;
  }

  .canvas-scroll {
    position: relative; /* offsetParent for page tracking */
    flex: 1;
    overflow: auto;
    touch-action: pan-y;
    /* we compensate scroll ourselves on zoom changes; native anchoring would double-correct */
    overflow-anchor: none;
  }

  .canvas-scroll.draw-mode {
    touch-action: none;
  }

  .canvas-zoom {
    margin: 0 auto;
    overflow: visible;
    display: flex;
    justify-content: center; /* keep the (possibly narrower) page centered when scaled */
    align-items: flex-start; /* don't stretch the content box to the wrapper height */
  }

  .canvas-content {
    display: flex;
    flex-direction: column;
    align-items: center;
    width: max-content;
    box-sizing: border-box;
  }

  .error-banner {
    background: #4c1d1d;
    color: #fecaca;
    padding: 10px 20px;
    font-size: 14px;
  }
</style>
