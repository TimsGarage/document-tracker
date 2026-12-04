<script lang="ts">
  import Modal from '$lib/components/Modal.svelte';
  import ColorInput from '$lib/components/ColorInput.svelte';
  import type { LibraryStore } from './store.svelte';

  let { store }: { store: LibraryStore } = $props();
</script>

<Modal bind:show={store.showTagModal} title="New tag" onsubmit={() => store.submitTag()}>
  <input
    type="text"
    placeholder="Tag name"
    bind:value={store.tagName}
    autofocus
    onkeydown={(e) => e.key === 'Enter' && store.submitTag()}
  />
  <label class="color-row">
    Color <ColorInput bind:value={store.tagColor} />
  </label>
</Modal>

<style>
  .color-row {
    display: flex;
    align-items: center;
    gap: 8px;
  }
</style>
