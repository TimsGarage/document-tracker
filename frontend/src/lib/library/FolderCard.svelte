<script lang="ts">
  import Icon from '$lib/components/Icon.svelte';
  import Button from '$lib/components/Button.svelte';
  import type { FolderNode } from '$lib/tree';
  import type { LibraryStore } from './store.svelte';

  let { store, node }: { store: LibraryStore; node: FolderNode } = $props();

  const count = $derived(store.counts.get(node.folder.id) ?? 0);
</script>

<div
  class="folder-card"
  role="button"
  tabindex="0"
  onclick={() => store.openFolder(node.folder.id)}
  onkeydown={(e) => e.key === 'Enter' && store.openFolder(node.folder.id)}
>
  <Icon name="folder" size={34} />
  <span class="title" title={node.folder.name}>{node.folder.name}</span>
  <span class="meta">{count} document{count === 1 ? '' : 's'}</span>
  <span class="card-actions" onclick={(e) => e.stopPropagation()}>
    <Button onclick={() => store.openFolderModal(node.folder.id)}>New subfolder</Button>
    <Button variant="danger" onclick={() => store.removeFolder(node.folder.id)}>Delete</Button>
  </span>
</div>

<style>
  .folder-card {
    background: var(--panel);
    border: 1px solid var(--border);
    border-radius: 12px;
    padding: 14px;
    display: flex;
    flex-direction: column;
    gap: 10px;
    cursor: pointer;
    transition: border-color 0.15s, transform 0.1s;
    text-align: left;
  }

  .folder-card:hover {
    border-color: var(--accent);
    transform: translateY(-1px);
  }

  .folder-card :global(.material-symbols-outlined) {
    color: var(--hl-default);
  }

  .title {
    font-weight: 600;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .meta {
    color: var(--muted);
    font-size: 12px;
  }

  .card-actions {
    display: flex;
    gap: 6px;
    margin-top: auto;
  }

  .card-actions :global(.btn) {
    padding: 4px 10px;
    font-size: 12px;
  }
</style>
