<script lang="ts">
  import type { Snippet } from 'svelte';
  import Button from './Button.svelte';

  let {
    show = $bindable(),
    title,
    submitLabel,
    onsubmit,
    children
  }: {
    show: boolean;
    title: string;
    submitLabel?: string;
    onsubmit: () => void;
    children?: Snippet;
  } = $props();
</script>

{#if show}
  <div
    class="modal-backdrop"
    onpointerdown={(e) => {
      if (e.target === e.currentTarget) show = false;
    }}
  >
    <div class="modal" role="dialog" aria-modal="true">
      <h3>{title}</h3>
      <div class="modal-body">
        {@render children?.()}
      </div>
      <div class="modal-actions">
        <Button onclick={() => (show = false)}>Cancel</Button>
        <Button variant="primary" onclick={onsubmit}>{submitLabel ?? title}</Button>
      </div>
    </div>
  </div>
{/if}

<style>
  .modal-backdrop {
    position: fixed;
    inset: 0;
    background: rgba(0, 0, 0, 0.55);
    display: flex;
    align-items: center;
    justify-content: center;
    z-index: 50;
  }

  .modal {
    background: var(--panel);
    border: 1px solid var(--border);
    border-radius: 14px;
    padding: 18px;
    width: 360px;
    max-width: calc(100vw - 40px);
  }

  .modal h3 {
    margin: 0 0 12px;
  }

  .modal-body {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .modal-actions {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    margin-top: 16px;
  }
</style>
