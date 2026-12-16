<script lang="ts">
  import { onMount } from 'svelte';
  import Icon from '$lib/components/Icon.svelte';
  import Button from '$lib/components/Button.svelte';
  import Sidebar from '$lib/library/Sidebar.svelte';
  import DocCard from '$lib/library/DocCard.svelte';
  import FolderCard from '$lib/library/FolderCard.svelte';
  import FolderModal from '$lib/library/FolderModal.svelte';
  import TagModal from '$lib/library/TagModal.svelte';
  import EditDocModal from '$lib/library/EditDocModal.svelte';
  import { LibraryStore } from '$lib/library/store.svelte';

  const store = new LibraryStore();

  let qTimer: ReturnType<typeof setTimeout> | undefined;
  let fileInput: HTMLInputElement;

  $effect(() => {
    void store.q;
    clearTimeout(qTimer);
    qTimer = setTimeout(() => store.refreshDocs(), 250);
  });

  $effect(() => {
    void store.selFolder;
    void store.selTag;
    void store.refreshDocs();
  });

  $effect(() => {
    if (!store.showEditModal) store.editingDoc = null;
  });

  onMount(() => void store.refreshAll());
</script>

<div class="library">
  <Sidebar {store} />

  <main class="main">
    <header class="main-header">
      <input type="search" placeholder="Search documents…" bind:value={store.q} />
      <Button variant="primary" disabled={store.busy} onclick={() => fileInput.click()}>
        <Icon name="upload_file" size={19} />
        {store.busy ? 'Uploading…' : 'Upload PDF'}
      </Button>
      <input
        bind:this={fileInput}
        type="file"
        accept="application/pdf,.pdf"
        multiple
        style="display:none"
        onchange={(e) => store.onUpload(e.currentTarget.files)}
      />
    </header>
    {#if store.error}<div class="error-banner">{store.error}</div>{/if}

    {#if store.browseMode && store.selFolder !== null}
      <nav class="crumbs">
        <button class="crumb" onclick={() => store.openFolder(null)}>All documents</button>
        {#each store.breadcrumb as f (f.id)}
          <span class="sep">/</span>
          {#if f.id === store.selFolder}
            <span class="cur">{f.name}</span>
          {:else}
            <button class="crumb" onclick={() => store.openFolder(f.id)}>{f.name}</button>
          {/if}
        {/each}
      </nav>
    {/if}

    <div
      class="doc-area"
      class:drag={store.dragOver}
      ondragover={(e) => { e.preventDefault(); store.dragOver = true; }}
      ondragleave={() => (store.dragOver = false)}
      ondrop={(e) => { e.preventDefault(); store.dragOver = false; store.onUpload(e.dataTransfer?.files ?? null); }}
    >
      {#if store.childFolders.length === 0 && store.docs.length === 0}
        <p class="empty">Nothing here yet — upload a PDF, drop one onto this area, or create a folder.</p>
      {:else}
        <div class="doc-grid">
          {#each store.childFolders as node (node.folder.id)}
            <FolderCard {store} {node} />
          {/each}
          {#each store.docs as doc (doc.id)}
            <DocCard {store} {doc} />
          {/each}
        </div>
      {/if}
    </div>
  </main>
</div>

<FolderModal {store} />
<TagModal {store} />
<EditDocModal {store} />

<style>
  .library {
    display: grid;
    grid-template-columns: 260px 1fr;
    height: 100vh;
    overflow: hidden;
  }

  .main {
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }

  .main-header {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 14px 20px;
    border-bottom: 1px solid var(--border);
    background: var(--panel);
  }

  .main-header input[type='search'] {
    flex: 1;
    max-width: 420px;
    font: inherit;
    color: var(--text);
    background: var(--panel-2);
    border: 1px solid var(--border);
    border-radius: 8px;
    padding: 8px 10px;
    outline: none;
  }

  .main-header input[type='search']:focus {
    border-color: var(--accent);
  }

  .crumbs {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 10px 20px 0;
    color: var(--muted);
    font-size: 13px;
  }

  .crumbs .crumb {
    color: var(--muted);
    padding: 2px 4px;
    border-radius: 6px;
  }

  .crumbs .crumb:hover {
    color: var(--text);
    background: var(--panel-2);
  }

  .crumbs .cur {
    color: var(--text);
    font-weight: 600;
  }

  .crumbs .sep {
    opacity: 0.5;
  }

  .doc-area {
    flex: 1;
    overflow-y: auto;
    padding: 20px;
  }

  .doc-area.drag {
    outline: 2px dashed var(--accent);
    outline-offset: -8px;
  }

  .doc-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
    gap: 14px;
  }

  .empty {
    color: var(--muted);
    text-align: center;
    margin-top: 80px;
  }

  .error-banner {
    background: #4c1d1d;
    color: #fecaca;
    padding: 10px 20px;
    font-size: 14px;
  }
</style>
