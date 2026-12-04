<script lang="ts">
  import Modal from '$lib/components/Modal.svelte';
  import type { LibraryStore } from './store.svelte';

  let { store }: { store: LibraryStore } = $props();
</script>

<Modal bind:show={store.showFolderModal} title="New folder" onsubmit={() => store.submitFolder()}>
  <input
    type="text"
    placeholder="Folder name"
    bind:value={store.folderName}
    autofocus
    onkeydown={(e) => e.key === 'Enter' && store.submitFolder()}
  />
  <select bind:value={store.folderParent} class="select">
    <option value={null}>Root</option>
    {#each store.folders as f (f.id)}
      <option value={f.id}>{f.name}</option>
    {/each}
  </select>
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
</style>
