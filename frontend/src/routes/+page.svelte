<script lang="ts">
  import { onMount, tick } from 'svelte';
  import { goto } from '$app/navigation';
  import Icon from '$lib/components/Icon.svelte';
  import Button from '$lib/components/Button.svelte';
  import Sidebar from '$lib/library/Sidebar.svelte';
  import DocCard from '$lib/library/DocCard.svelte';
  import FolderCard from '$lib/library/FolderCard.svelte';
  import FolderModal from '$lib/library/FolderModal.svelte';
  import TagModal from '$lib/library/TagModal.svelte';
  import EditDocModal from '$lib/library/EditDocModal.svelte';
  import { LibraryStore } from '$lib/library/store.svelte';
  import { loadPrefs } from '$lib/prefs.svelte';
  import { saveLibraryUrl, loadViewScroll, saveViewScroll, viewKey, editorUrl } from '$lib/library/returnState';

  const store = new LibraryStore();

  const currentFolderName = $derived.by(() => {
    if (store.selTag !== null) {
      return store.tags.find((tag) => tag.id === store.selTag)?.name ?? 'Tagged documents';
    }
    if (store.selFolder === 'unfiled') return 'Unfiled';
    if (store.selFolder === null) return 'All Documents';
    return store.breadcrumb[store.breadcrumb.length - 1]?.name ?? 'Folder';
  });

  // Phone layout: the sidebar becomes a slide-in drawer under 700px.
  let sidebarOpen = $state(false);
  // Close the drawer after any folder/tag navigation inside it.
  $effect(() => {
    void store.selFolder;
    void store.selTag;
    sidebarOpen = false;
  });

  let qTimer: ReturnType<typeof setTimeout> | undefined;
  let fileInput: HTMLInputElement;

  $effect(() => {
    void store.q;
    clearTimeout(qTimer);
    qTimer = setTimeout(() => {
      if (store.q.trim()) void store.runSearch();
      else void store.refreshDocs();
    }, 250);
  });

  $effect(() => {
    void store.selFolder;
    void store.selTag;
    void store.refreshDocs();
  });

  $effect(() => {
    if (!store.showEditModal) store.editingDoc = null;
  });

  // ---------- browser-history integration ----------
  // The library state (folder/tag/search) is mirrored into the URL query
  // string, so the browser back/forward buttons navigate folders and filters.
  let restoring = false;

  function stateToUrl(): string {
    const usp = new URLSearchParams();
    if (store.selFolder !== null) usp.set('folder', String(store.selFolder));
    if (store.selTag !== null) usp.set('tag', String(store.selTag));
    if (store.q.trim()) usp.set('q', store.q.trim());
    const qs = usp.toString();
    return qs ? `/?${qs}` : '/';
  }

  function urlToState(): void {
    const usp = new URL(window.location.href).searchParams;
    const f = usp.get('folder');
    store.selFolder = f === null ? null : f === 'unfiled' ? 'unfiled' : Number(f) || null;
    const t = usp.get('tag');
    store.selTag = t === null ? null : Number(t) || null;
    store.q = usp.get('q') ?? '';
  }

  // user-driven state changes -> history entry. Folder/tag jumps push (back
  // button steps out of the folder); search text replaces (no per-keystroke
  // history spam). The URL is also remembered per session so the editor's
  // back button returns to this exact view (folder + filters) after a PDF.
  let prevNav = { folder: null as number | 'unfiled' | null, tag: null as number | null };
  $effect(() => {
    const f = store.selFolder;
    const t = store.selTag;
    void store.q;
    if (restoring) {
      prevNav = { folder: f, tag: t };
      return;
    }
    const url = stateToUrl();
    saveLibraryUrl(url);
    if (url === window.location.pathname + window.location.search) return;
    const navChanged = f !== prevNav.folder || t !== prevNav.tag;
    history[navChanged ? 'pushState' : 'replaceState'](null, '', url);
    prevNav = { folder: f, tag: t };
  });

  // Parse the URL synchronously at component init — BEFORE any $effect can
  // run. Previously urlToState() ran in onMount, but $effect executes first
  // on mount: the mirror effect saw the default root state, computed '/'
  // as the canonical URL and replaceState'd it — stripping ?folder=… on
  // every mount. That is what broke the editor back button: it navigated
  // to /?folder=10 correctly, and the library mount immediately ate the
  // parameter (deep links on fresh loads were equally affected).
  if (typeof window !== 'undefined') {
    urlToState();
    prevNav = { folder: store.selFolder, tag: store.selTag };
  }

  // ---------- per-session scroll memory ----------
  // The scroll offset of each library view (folder/tag/search) is saved while
  // scrolling and restored when returning from a PDF — client-side only,
  // lives in sessionStorage and dies with the tab session.
  let docArea: HTMLElement | undefined;
  let scrollRaf = false;

  const currentViewKey = (): string => viewKey(store.selFolder, store.selTag, store.q);

  function onDocScroll(): void {
    if (scrollRaf) return;
    scrollRaf = true;
    requestAnimationFrame(() => {
      scrollRaf = false;
      if (docArea) saveViewScroll(currentViewKey(), docArea.scrollTop);
    });
  }

  onMount(() => {
    // URL state was already parsed synchronously at component init (see
    // above) — do NOT re-parse here, the mirror effect may already have run.
    window.addEventListener('popstate', onPop);
    void init();
    return () => window.removeEventListener('popstate', onPop);
  });

  async function init(): Promise<void> {
    // server-persisted sort + layout first, so the first paint is already
    // sorted the way the user left it (cross-session, cross-device)
    await loadPrefs();
    store.applyPrefs();
    await store.refreshAll();
    // returning from a PDF (or a reload): restore this view's scroll offset
    await tick();
    if (docArea) docArea.scrollTop = loadViewScroll(currentViewKey());
  }

  function onPop(): void {
    restoring = true;
    urlToState();
    restoring = false;
  }
</script>

<div class="library">
  <div class="sidebar-wrap" class:open={sidebarOpen}>
    <Sidebar {store} />
  </div>
  {#if sidebarOpen}
    <div class="backdrop" role="presentation" onclick={() => (sidebarOpen = false)}></div>
  {/if}

  <main class="main">
    <header class="main-header">
      <button
        class="menu-btn"
        aria-label="Toggle folders and tags"
        onclick={() => (sidebarOpen = !sidebarOpen)}
      >
        <Icon name="menu" size={20} />
      </button>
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

    {#if !store.q.trim()}
      <div class="library-toolbar">
        <div class="lib-title">
          <h1>{currentFolderName}</h1>
          <span class="lib-stats">{store.docs.length} {store.docs.length === 1 ? 'file' : 'files'}</span>
        </div>
        <div class="lib-actions">
          <button
            class="sort-btn"
            onclick={() => store.setSort(store.sort === 'recent' ? 'title' : 'recent')}
            title="Sort documents"
          >
            <Icon name="sort" size={17} />
            <span>{store.sort === 'recent' ? 'Recently Edited' : 'Title A–Z'}</span>
          </button>
          <div class="view-toggle" role="group" aria-label="Layout">
            <button
              class:active={store.view === 'grid'}
              onclick={() => store.setView('grid')}
              aria-label="Grid view"
              title="Grid view"
            >
              <Icon name="grid_view" size={17} />
            </button>
            <button
              class:active={store.view === 'list'}
              onclick={() => store.setView('list')}
              aria-label="List view"
              title="List view"
            >
              <Icon name="view_list" size={17} />
            </button>
          </div>
        </div>
      </div>
    {/if}

    {#if store.browseMode && store.selFolder !== null}
      <nav class="crumbs">
        <button class="crumb" onclick={() => store.openFolder(null)}>Home</button>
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
      bind:this={docArea}
      onscroll={onDocScroll}
      ondragover={(e) => { e.preventDefault(); store.dragOver = true; }}
      ondragleave={() => (store.dragOver = false)}
      ondrop={(e) => { e.preventDefault(); store.dragOver = false; store.onUpload(e.dataTransfer?.files ?? null); }}
    >
      {#if store.q.trim()}
        {#if store.searching}
          <p class="empty">Searching…</p>
        {:else if store.searchHits.length === 0}
          <p class="empty">No matches for “{store.q.trim()}”.</p>
        {:else}
          <div class="hits">
            {#each store.searchHits as hit (hit.kind + hit.docId + (hit.page ?? 0) + (hit.opId ?? ''))}
              <button
                class="hit"
                onclick={() => goto(editorUrl(hit.docId, hit.page ?? undefined))}
              >
                <Icon name={hit.kind === 'page' ? 'article' : hit.kind === 'annotation' ? 'text_fields' : 'picture_as_pdf'} size={17} />
                <span class="hit-main">
                  <span class="hit-title">{hit.title}{hit.page ? ` — p.${hit.page}` : ''}</span>
                  <span class="hit-snippet">{hit.snippet}</span>
                </span>
                <span class="hit-kind">{hit.kind}</span>
              </button>
            {/each}
          </div>
        {/if}
      {:else if store.childFolders.length === 0 && store.docs.length === 0}
        <p class="empty">Nothing here yet — upload a PDF, drop one onto this area, or create a folder.</p>
      {:else}
        {#if store.selectedDocs.size > 0}
          <div class="bulk-bar">
            <span>{store.selectedDocs.size} selected</span>
            <select
              class="select"
              value=""
              onchange={(e) => { const v = e.currentTarget.value; void store.bulkMove(v === '' ? null : Number(v)); }}
            >
              <option value="">Move to…</option>
              <option value="">Unfiled</option>
              {#each store.folders as f (f.id)}
                <option value={f.id}>{f.name}</option>
              {/each}
            </select>
            <Button variant="danger" onclick={() => store.bulkDelete()}>Delete</Button>
            <Button onclick={() => (store.selectedDocs = new Set())}>Clear</Button>
          </div>
        {/if}
        <div class="doc-grid" class:list={store.view === 'list'}>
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
    height: 100dvh; /* iOS Safari: 100vh extends under the browser chrome */
    overflow: hidden;
  }

  /* Desktop: the wrapper is transparent to the grid, Sidebar stays the item. */
  .sidebar-wrap {
    display: contents;
  }

  .menu-btn,
  .backdrop {
    display: none;
  }

  /* Phones: single column, sidebar as a slide-in drawer. */
  @media (max-width: 700px) {
    .library {
      grid-template-columns: 1fr;
    }

    .menu-btn {
      display: flex;
      align-items: center;
      justify-content: center;
      width: 44px;
      height: 44px;
      flex-shrink: 0;
      color: var(--text);
      background: var(--panel-2);
      border: 1px solid var(--border);
      border-radius: 8px;
    }

    .sidebar-wrap {
      display: block;
      position: fixed;
      top: 0;
      bottom: 0;
      left: 0;
      width: min(280px, 85vw);
      z-index: 60;
      background: var(--panel);
      border-right: 1px solid var(--border);
      box-shadow: var(--shadow-pop);
      transform: translateX(-105%);
      transition: transform 0.2s ease;
      overflow-y: auto;
    }

    .sidebar-wrap.open {
      transform: translateX(0);
    }

    .backdrop {
      display: block;
      position: fixed;
      inset: 0;
      z-index: 55;
      background: rgba(0, 0, 0, 0.4);
    }

    .doc-grid {
      grid-template-columns: repeat(auto-fill, minmax(150px, 1fr));
      gap: 10px;
    }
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
    background: color-mix(in srgb, var(--panel) 95%, transparent);
    backdrop-filter: blur(6px);
  }

  .main-header input[type='search'] {
    flex: 1;
    max-width: 420px;
    min-height: 44px;
    font: inherit;
    color: var(--text);
    background: var(--panel-2);
    border: 1px solid var(--border-strong);
    border-radius: 8px;
    padding: 8px 12px;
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
    font-family: var(--font-mono);
    font-size: 12px;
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

  .library-toolbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
    padding: 18px 20px 0;
  }

  .lib-title {
    display: flex;
    align-items: baseline;
    gap: 10px;
    min-width: 0;
  }

  .lib-title h1 {
    margin: 0;
    font-family: var(--font-display);
    font-size: 24px;
    font-weight: 600;
    line-height: 1.2;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .lib-stats {
    color: var(--muted);
    font-family: var(--font-mono);
    font-size: 11px;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }

  .lib-actions {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-shrink: 0;
  }

  .sort-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    min-height: 44px;
    padding: 8px 10px;
    border: 1px solid var(--border);
    border-radius: 8px;
    background: var(--panel-2);
    color: var(--muted);
    font-size: 12px;
    font-weight: 500;
  }

  .sort-btn:hover {
    border-color: var(--accent);
    color: var(--text);
  }

  .view-toggle {
    display: flex;
    align-items: center;
    gap: 2px;
    padding: 3px;
    border: 1px solid var(--border);
    border-radius: 9px;
    background: var(--panel-2);
  }

  .view-toggle button {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 38px;
    min-height: 38px;
    border-radius: 6px;
    color: var(--muted);
  }

  .view-toggle button:hover {
    color: var(--text);
    background: var(--panel-4);
  }

  .view-toggle button.active {
    color: var(--on-accent);
    background: var(--accent);
  }

  .doc-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
    gap: 14px;
  }

  .doc-grid.list {
    grid-template-columns: 1fr;
  }

  @media (max-width: 700px) {
    .library-toolbar {
      align-items: flex-start;
      flex-wrap: wrap;
      padding: 14px 16px 0;
    }

    .lib-title h1 {
      font-size: 20px;
    }

    .lib-actions {
      width: 100%;
      justify-content: space-between;
    }
  }

  .empty {
    color: var(--muted);
    text-align: center;
    margin-top: 80px;
  }

  .hits {
    display: flex;
    flex-direction: column;
    gap: 6px;
    max-width: 760px;
  }

  .hit {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 10px 12px;
    border: 1px solid var(--border);
    border-radius: 10px;
    background: var(--panel);
    text-align: left;
    color: var(--text);
  }

  .hit:hover {
    border-color: var(--accent);
  }

  .hit-main {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .hit-title {
    font-weight: 600;
    font-size: 14px;
  }

  .hit-snippet {
    color: var(--muted);
    font-size: 12px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .hit-kind {
    font-size: 10px;
    text-transform: uppercase;
    color: var(--muted);
    letter-spacing: 0.06em;
  }

  .bulk-bar {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 8px 12px;
    margin-bottom: 12px;
    background: var(--panel);
    border: 1px solid var(--accent);
    border-radius: 10px;
    font-size: 13px;
  }

  .bulk-bar .select {
    background: var(--panel-2);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: 8px;
    padding: 6px 8px;
    font: inherit;
  }

  .error-banner {
    background: var(--accent-soft);
    color: var(--danger);
    border: 1px solid var(--danger);
    padding: 10px 20px;
    font-size: 14px;
  }
</style>
