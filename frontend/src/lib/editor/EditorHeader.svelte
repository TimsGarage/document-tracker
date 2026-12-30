<script lang="ts">
  import { goto } from '$app/navigation';
  import { page } from '$app/state';
  import IconButton from '$lib/components/IconButton.svelte';
  import ToolButton from '$lib/components/ToolButton.svelte';
  import ToolGroup from '$lib/components/ToolGroup.svelte';
  import ThemeToggle from '$lib/components/ThemeToggle.svelte';
  import { zoomBy, gotoPage } from './view';
  import {
    exportAnnotationsJson,
    importAnnotationsJson,
    exportPdfBurnIn,
    ocrScannedPages
  } from './export';
  import { loadLibraryUrl, sanitizeLibraryUrl } from '$lib/library/returnState';
  import type { EditorStore } from './store.svelte';

  let { store }: { store: EditorStore } = $props();

  let importInput: HTMLInputElement;
  let ocrBusy = $state(false);
  let ocrProgress = $state('');

  /** Back to the library view the user came from. Primary source is the
   *  `?from=` param carried in the navigation itself (works even when the
   *  library tab runs an older cached bundle); the per-session remembered
   *  URL is the fallback, then the root. */
  function backToLibrary(): void {
    const from = sanitizeLibraryUrl(page.url.searchParams.get('from'));
    goto(from ?? loadLibraryUrl() ?? '/');
  }
</script>

<header class="app-header">
  <IconButton icon="arrow_back" title="Back to library" onclick={backToLibrary} />
  <span class="doc-title" title={store.doc?.title}>{store.doc?.title ?? '…'}</span>
  <span class="sep"></span>

  <ToolGroup label="Go to page">
    <input
      class="page-input"
      type="number"
      min="1"
      max={store.pages.length}
      bind:value={store.pageInput}
      onchange={() => gotoPage(store)}
      onkeydown={(e) => e.key === 'Enter' && gotoPage(store)}
      title="Go to page"
    />
    <span class="zoom-label">/ {store.pages.length || '…'}</span>
  </ToolGroup>

  <span class="sep"></span>
  <ToolGroup label="Zoom">
    <ToolButton icon="zoom_out" title="Zoom out" onclick={() => zoomBy(store, -0.2)} />
    <span class="zoom-label">{Math.round(store.zoom * 100)}%</span>
    <ToolButton icon="zoom_in" title="Zoom in" onclick={() => zoomBy(store, 0.2)} />
  </ToolGroup>

  <span class="presence" title="Sync status">
    <span class="status-dot {store.status}"></span>
    {store.status === 'live' ? `${store.presence} online` : store.status}
  </span>

  <ThemeToggle />

  <span class="sep"></span>
  <ToolGroup label="Export / import / OCR">
    <ToolButton
      icon="download"
      title="Export annotations as JSON"
      onclick={() => exportAnnotationsJson(store)}
    />
    <ToolButton
      icon="upload"
      title="Import annotations from JSON"
      onclick={() => importInput.click()}
    />
    <ToolButton
      icon="picture_as_pdf"
      title="Export PDF with annotations burned in"
      onclick={() => void exportPdfBurnIn(store)}
    />
    <ToolButton
      icon="document_scanner"
      title="OCR scanned pages (pages without a text layer)"
      onclick={() => {
        if (ocrBusy) return;
        ocrBusy = true;
        ocrProgress = 'detecting scans…';
        void ocrScannedPages(store, (d, t) => (ocrProgress = `OCR ${d}/${t}`))
          .then((n) => (ocrProgress = n ? `OCR done: ${n} page(s) indexed` : 'no scanned pages'))
          .catch(() => (ocrProgress = 'OCR failed'))
          .finally(() => {
            ocrBusy = false;
            setTimeout(() => (ocrProgress = ''), 4000);
          });
      }}
    />
    {#if ocrProgress}<span class="zoom-label">{ocrProgress}</span>{/if}
  </ToolGroup>
  <input
    bind:this={importInput}
    type="file"
    accept="application/json"
    style="display:none"
    onchange={(e) => {
      const f = e.currentTarget.files?.[0];
      if (f) void importAnnotationsJson(store, f);
      e.currentTarget.value = '';
    }}
  />
</header>

<style>
  .app-header {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 8px 12px;
    background: color-mix(in srgb, var(--panel) 95%, transparent);
    backdrop-filter: blur(6px);
    border-bottom: 1px solid var(--border);
    flex-wrap: nowrap;
    overflow-x: auto;
    scrollbar-width: none;
  }

  .app-header::-webkit-scrollbar {
    display: none;
  }

  .doc-title {
    font-family: var(--font-display);
    font-weight: 600;
    font-size: 15px;
    max-width: 34vw;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .sep {
    width: 1px;
    height: 24px;
    background: var(--border);
    margin: 0 2px;
  }

  .page-input {
    width: 58px;
    padding: 5px 8px;
    text-align: center;
    appearance: textfield;
    background: transparent;
    border: none;
    color: var(--text);
    font-family: var(--font-mono);
    font-size: 12px;
    font-variant-numeric: tabular-nums;
  }

  .page-input::-webkit-outer-spin-button,
  .page-input::-webkit-inner-spin-button {
    -webkit-appearance: none;
    margin: 0;
  }

  .zoom-label {
    min-width: 48px;
    text-align: center;
    color: var(--muted);
    font-family: var(--font-mono);
    font-size: 12px;
    font-variant-numeric: tabular-nums;
  }

  .presence {
    margin-left: auto;
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 12px;
    font-weight: 500;
    color: var(--muted);
    padding: 6px 12px;
    border-radius: 999px;
    background: var(--panel-2);
    border: 1px solid var(--border-strong);
    white-space: nowrap;
  }

  .status-dot {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--muted);
  }

  .status-dot.live {
    background: var(--success);
  }

  .status-dot.connecting {
    background: #f59e0b;
  }

  .status-dot.offline {
    background: var(--danger);
  }

  @media (max-width: 640px) {
    .app-header {
      gap: 6px;
      padding: 6px 10px;
    }

    .doc-title {
      max-width: 30vw;
      font-size: 14px;
    }

    .page-input {
      width: 48px;
      padding: 4px 6px;
    }

    .zoom-label {
      min-width: 40px;
      font-size: 11px;
    }

    .presence {
      padding: 5px 9px;
      font-size: 11px;
    }
  }
</style>
