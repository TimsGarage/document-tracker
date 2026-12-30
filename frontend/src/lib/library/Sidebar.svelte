<script lang="ts">
  import Icon from '$lib/components/Icon.svelte';
  import ThemeToggle from '$lib/components/ThemeToggle.svelte';
  import FolderTree from '$lib/components/FolderTree.svelte';
  import TagChip from '$lib/components/TagChip.svelte';
  import type { LibraryStore } from './store.svelte';

  let { store }: { store: LibraryStore } = $props();
</script>

<aside class="sidebar">
  <div class="brand">
    <h1><Icon name="picture_as_pdf" size={22} /> Documentos</h1>
    <ThemeToggle />
  </div>

  <button
    class="nav-item"
    class:active={store.selFolder === null && store.selTag === null}
    onclick={() => {
      store.selFolder = null;
      store.selTag = null;
      store.q = '';
    }}
  >
    <Icon name="library_books" size={19} /> Home
  </button>
  <button
    class="nav-item"
    class:active={store.selFolder === 'unfiled'}
    onclick={() => {
      store.selFolder = 'unfiled';
      store.selTag = null;
      store.q = '';
    }}
    ondragover={(e) => {
      e.preventDefault();
      e.dataTransfer!.dropEffect = 'move';
    }}
    ondrop={(e) => {
      e.preventDefault();
      const id = Number(e.dataTransfer?.getData('text/document-id'));
      if (id) void store.moveDoc(id, null);
    }}
  >
    <Icon name="drafts" size={19} /> Unfiled
    {#if store.counts.get('unfiled')}<span class="count">{store.counts.get('unfiled')}</span>{/if}
  </button>

  <div>
    <h2>
      Folders
      <button title="New root folder" onclick={() => store.openFolderModal(null)}>
        <Icon name="add" size={16} />
      </button>
    </h2>
    <FolderTree
      nodes={store.tree}
      selected={store.selFolder}
      counts={store.counts}
      onselect={(id) => {
        if (id !== 'unfiled') store.openFolder(id);
        else {
          store.selFolder = id;
          store.selTag = null;
        }
        store.q = '';
      }}
      onaddchild={(pid) => store.openFolderModal(pid)}
      ondelete={(id) => store.removeFolder(id)}
      onmove={(docId, folderId) => void store.moveDoc(docId, folderId)}
    />
  </div>

  <div>
    <h2>
      Tags
      <button title="New tag" onclick={() => (store.showTagModal = true)}>
        <Icon name="add" size={16} />
      </button>
    </h2>
    <div class="tag-list">
      {#each store.tags as tag (tag.id)}
        <TagChip
          {tag}
          active={store.selTag === tag.id}
          removable
          onclick={() => {
            store.selTag = store.selTag === tag.id ? null : tag.id;
            store.q = '';
          }}
          onremove={() => store.removeTag(tag.id)}
        />
      {/each}
    </div>
  </div>
</aside>

<style>
  .sidebar {
    background: var(--panel);
    border-right: 1px solid var(--border);
    padding: 16px 12px;
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: 14px;
  }

  .brand {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin: 0 4px;
  }

  h1 {
    font-family: var(--font-display);
    font-size: 19px;
    font-weight: 600;
    margin: 0;
    display: flex;
    align-items: center;
    gap: 8px;
  }

  h1 :global(.app-icon) {
    color: var(--accent-2);
  }

  h2 {
    font-family: var(--font-mono);
    font-size: 11px;
    text-transform: uppercase;
    letter-spacing: 0.08em;
    color: var(--muted);
    margin: 4px 4px 6px;
    display: flex;
    justify-content: space-between;
    align-items: center;
  }

  h2 button {
    color: var(--muted);
    display: flex;
  }

  h2 button:hover {
    color: var(--text);
  }

  .nav-item {
    display: flex;
    width: 100%;
    text-align: left;
    padding: 7px 10px;
    border-radius: 8px;
    gap: 8px;
    align-items: center;
    color: var(--text);
  }

  .nav-item:hover {
    background: var(--panel-2);
  }

  .nav-item.active {
    background: var(--accent);
    color: var(--on-accent);
  }

  .count {
    margin-left: auto;
    font-family: var(--font-mono);
    font-size: 11px;
    background: var(--panel-4);
    border-radius: 999px;
    padding: 1px 7px;
  }

  .tag-list {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    padding: 0 4px;
  }
</style>
