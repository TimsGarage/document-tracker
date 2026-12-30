<script lang="ts">
  import { onMount, onDestroy } from 'svelte';
  import { page } from '$app/stores';
  import { EditorStore } from '$lib/editor/store.svelte';
  import { loadPrefs } from '$lib/prefs.svelte';
  import { loadToolbarPos, persistToolbarPos } from '$lib/editor/toolbarPrefs';
  import {
    loadDocument,
    connectSync,
    disconnectSync,
    boostVisiblePages
  } from '$lib/editor/document';
  import { applyEditorPrefs } from '$lib/editor/applyPrefs';
  import {
    onScroll,
    loadViewState,
    applyViewState,
    persistViewState,
    schedulePersistView,
    gotoPage
  } from '$lib/editor/view';
  import { undo, deleteSelected } from '$lib/editor/ops';
  import {
    onPointerDown,
    onPointerMove,
    onPointerUp,
    onPointerEnd,
    cancelDrawing,
    pvFromEvent
  } from '$lib/editor/pointer';
  import { canvasContentStyle } from '$lib/gestures';
  import { isDrawTool } from '$lib/editor/types';
  import Icon from '$lib/components/Icon.svelte';
  import EditorHeader from '$lib/editor/EditorHeader.svelte';
  import Toolbar from '$lib/editor/Toolbar.svelte';
  import PageCanvas from '$lib/editor/PageCanvas.svelte';

  const store = new EditorStore(Number($page.params.id));
  let toolbarReady = false;

  // CSS `zoom` is unsupported on iOS Safari < 17.4 — zoom is a pure
  // transform:scale on the content (pages always render at RENDER_SCALE), and
  // the wrapper is sized analytically from the known page sizes × cssScale, so
  // no DOM measurement / ResizeObserver is needed and scroll offsets are always
  // scaled px = content px × cssScale.
  const cssScale = $derived(store.renderedZoom > 0 ? store.zoom / store.renderedZoom : 1);
  const zoomW = $derived(
    Math.max(store.contentSize.w * cssScale, store.scrollEl?.clientWidth ?? 0)
  );
  const zoomH = $derived(store.contentSize.h * cssScale);

  // on zoom change: persist the view, and after the gesture rests give visible
  // pages a sharper backing resolution when zoomed in far (no layout change)
  $effect(() => {
    void store.zoom;
    clearTimeout(store.int.boostTimer);
    store.int.boostTimer = setTimeout(() => boostVisiblePages(store), 250);
    schedulePersistView(store);
  });

  $effect(() => {
    void store.tbMode;
    void store.tbX;
    void store.tbY;
    if (toolbarReady) persistToolbarPos(store);
  });

  $effect(() => {
    store.pageInput = store.currentPage;
  });

  // hard guarantee on top of touch-action (iOS Safari fires pointercancel and
  // hijacks the gesture ~0.5s in unless touch events are actively cancelled):
  // all our gestures are pointer-driven, so native touch handling is always off
  $effect(() => {
    const el = store.scrollEl;
    if (!el) return;
    const prevent = (e: TouchEvent) => e.preventDefault();
    el.addEventListener('touchstart', prevent, { passive: false });
    el.addEventListener('touchmove', prevent, { passive: false });
    return () => {
      el.removeEventListener('touchstart', prevent);
      el.removeEventListener('touchmove', prevent);
    };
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
    await loadPrefs();
    applyEditorPrefs(store); // server-persisted active tool + colors
    loadToolbarPos(store);
    toolbarReady = true;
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
      // Don't await — blocking onMount would delay connectSync and the
      // pagehide listener registration by up to 5s, losing saves on tab close.
      // applyViewState sets viewRestored atomically when the restore settles;
      // until then it stays false so no premature save can clobber the server
      // position. If restore fails, onScroll enables saves on first user scroll.
      void applyViewState(store, savedView);
    } else {
      // No saved view to restore (or deep-link wins) — safe to enable saves now.
      store.int.viewRestored = true;
    }
    if (hasPageParam) {
      store.currentPage = pageParam;
      gotoPage(store);
    }
    schedulePersistView(store);
    connectSync(store);
    window.addEventListener('keydown', onKey);
    // tab close / backgrounding does NOT reliably run onDestroy — pagehide does;
    // without it the last save would be the mount-time idle save at scrollTop 0
    window.addEventListener('pagehide', onPageHide);
    document.addEventListener('visibilitychange', onVis);
  });

  const onPageHide = () => persistViewState(store, true);
  const onVis = () => {
    if (document.visibilityState === 'hidden') persistViewState(store, true);
  };

  onDestroy(() => {
    // save FIRST — during teardown the scrollEl binding may already be nulled,
    // so this relies on the lastScroll fallback; run it before anything that
    // could throw (sync disconnect etc.)
    persistViewState(store, true);
    disconnectSync(store);
    clearTimeout(store.int.zoomTimer);
    clearTimeout(store.int.boostTimer);
    clearTimeout(store.int.viewSaveTimer);
    window.removeEventListener('keydown', onKey);
    window.removeEventListener('pagehide', onPageHide);
    document.removeEventListener('visibilitychange', onVis);
  });
</script>

<div class="editor">
  {#if store.error}<div class="error-banner">{store.error}</div>{/if}
  <EditorHeader {store} />

  {#if store.tbDragging}
    <div class="dock-hint">
      <Icon name="dock_to_bottom" size={15} />
      <span>Drop near top, bottom, or side edge to dock</span>
    </div>
  {/if}

  <div
    class="canvas-scroll"
    class:draw-mode={isDrawTool(store.tool)}
    bind:this={store.scrollEl}
    onscroll={() => onScroll(store)}
    onpointerdown={(e) => onPointerDown(store, pvFromEvent(store, e), e)}
    onpointermove={(e) => onPointerMove(store, pvFromEvent(store, e), e)}
    onpointerup={(e) => {
      onPointerUp(store, pvFromEvent(store, e), e);
      onPointerEnd(store, e);
    }}
    onpointercancel={(e) => {
      onPointerEnd(store, e);
      cancelDrawing(store);
    }}
    onpointerleave={() => (store.hover = null)}
  >
    <div class="canvas-zoom" style:width="{zoomW}px" style:height="{zoomH}px">
      <div
        class="canvas-content"
        style="{canvasContentStyle(
          store.zoom,
          store.renderedZoom
        )}transform:scale({cssScale});transform-origin:top center"
      >
        {#if store.visibleWindow.topPad > 0}<div
            style:height="{store.visibleWindow.topPad}px"
          ></div>{/if}
        {#each store.visiblePages as pv (pv.num)}
          <PageCanvas {store} {pv} />
        {/each}
        {#if store.visibleWindow.bottomPad > 0}<div
            style:height="{store.visibleWindow.bottomPad}px"
          ></div>{/if}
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
    height: 100dvh; /* iOS Safari: 100vh extends under the browser chrome */
    overflow: hidden;
  }

  .canvas-scroll {
    position: relative; /* offsetParent for page tracking */
    flex: 1;
    overflow: auto;
    /* keep the gutter reserved so the scrollbar doesn't pop in/out while the
       zoom wrapper resizes — that shift reads as flicker */
    scrollbar-gutter: stable;
    /* we handle ALL touch gestures ourselves (one-finger pan, two-finger
       pinch) — letting the browser pan natively as well double-applies scroll
       deltas and makes zoom/scroll flaky on iOS */
    touch-action: none;
    /* we compensate scroll ourselves on zoom changes; native anchoring would double-correct */
    overflow-anchor: none;
  }

  /* iOS Safari reads touch-action from the hit element, not the scroller —
     so every descendant must opt out too, or native pan fights our handler */
  .canvas-scroll :global(*) {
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
    /* own compositor layer: without this, every pinch frame re-rasterizes the
       whole page column and pages flicker on iOS */
    will-change: transform;
    backface-visibility: hidden;
  }

  .dock-hint {
    position: fixed;
    top: 70px;
    left: 50%;
    transform: translateX(-50%);
    z-index: 45;
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 6px 16px;
    border-radius: 999px;
    border: 1px dashed var(--accent);
    background: var(--accent-soft);
    color: var(--accent-2);
    font-size: 12px;
    font-weight: 500;
    pointer-events: none;
  }

  :root[data-theme='light'] .dock-hint {
    color: var(--accent);
  }

  .error-banner {
    background: #4c1d1d;
    color: #fecaca;
    padding: 10px 20px;
    font-size: 14px;
  }
</style>
