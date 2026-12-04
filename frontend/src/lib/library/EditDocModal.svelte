<script lang="ts">
  import Modal from '$lib/components/Modal.svelte';
  import TagChip from '$lib/components/TagChip.svelte';
  import type { LibraryStore } from './store.svelte';

  let { store }: { store: LibraryStore } = $props();
</script>

<Modal bind:show={store.showEditModal} title="Edit document" onsubmit={() => store.submitEdit()}>
  {#if store.editingDoc}
    <input
      type="text"
      placeholder="Title"
      bind:value={store.editTitle}
      onkeydown={(e) => e.key === 'Enter' && store.submitEdit()}
    />
    <select bind:value={store.editFolder} class="select">
      <option value={null}>No folder</option>
      {#each store.folders as f (f.id)}
        <option value={f.id}>{f.name}</option>
      {/each}
    </select>
    <div class="tag-list">
      {#each store.tags as tag (tag.id)}
        <TagChip
          {tag}
          active={store.editingDoc.tags.some((t) => t.id === tag.id)}
          onclick={() => store.editingDoc && store.toggleDocTag(store.editingDoc, tag)}
        />
      {/each}
    </div>
  {/if}
</Modal>

<style>
  .select {
    background: var(--panel-2);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: 8px;
    padding: 8px;
    font: inherit;
  }

  .tag-list {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
</style>
