<script lang="ts">
  import { goto } from '$app/navigation';
  import IconButton from '$lib/components/IconButton.svelte';
  import ToolButton from '$lib/components/ToolButton.svelte';
  import ToolGroup from '$lib/components/ToolGroup.svelte';
  import { zoomBy, gotoPage } from './view';
  import { exportAnnotationsJson, importAnnotationsJson, exportPdfBurnIn, ocrScannedPages } from './export';
  import type { EditorStore } from './store.svelte';

  let { store }: { store: EditorStore } = $props();

  let importInput: HTMLInputElement;
  let ocrBusy = $state(false);
  let ocrProgress = $state('');
</script>

<header class="app-header">
  <IconButton icon="arrow_back" title="Back to library" onclick={() => goto('/')} />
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

  <span class="presence">
    <span class="status-dot {store.status}"></span>
    {store.status === 'live' ? `${store.presence} online` : store.status}
  </span>

  <span class="sep"></span>
  <ToolGroup label="Export / import / OCR">
    <ToolButton icon="download" title="Export annotations as JSON" onclick={() => exportAnnotationsJson(store)} />
    <ToolButton icon="upload" title="Import annotations from JSON" onclick={() => importInput.click()} />
    <ToolButton icon="picture_as_pdf" title="Export PDF with annotations burned in" onclick={() => void exportPdfBurnIn(store)} />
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
          .finally(() => { ocrBusy = false; setTimeout(() => (ocrProgress = ''), 4000); });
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
    background: var(--panel);
    border-bottom: 1px solid var(--border);
    flex-wrap: nowrap;
    overflow-x: auto;
    scrollbar-width: none;
  }

  .app-header::-webkit-scrollbar {
    display: none;
  }

  .doc-title {
    font-weight: 600;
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
    font: inherit;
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
    font-size: 13px;
  }

  .presence {
    margin-left: auto;
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 13px;
    color: var(--muted);
  }

  .status-dot {
    width: 9px;
    height: 9px;
    border-radius: 50%;
    background: #6b7280;
  }

  .status-dot.live {
    background: #22c55e;
  }

  .status-dot.connecting {
    background: #f59e0b;
  }

  .status-dot.offline {
    background: #ef4444;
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
      font-size: 12px;
    }
  }
</style>
