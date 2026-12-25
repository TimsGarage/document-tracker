<script lang="ts">
  import type { Snippet } from 'svelte';

  let {
    variant = 'default',
    onclick,
    disabled = false,
    type = 'button',
    class: klass = '',
    children
  }: {
    variant?: 'default' | 'primary' | 'danger';
    onclick?: () => void;
    disabled?: boolean;
    type?: 'button' | 'submit';
    class?: string;
    children: Snippet;
  } = $props();
</script>

<button class="btn {variant} {klass}" {disabled} {type} {onclick}>{@render children()}</button>

<style>
  .btn {
    background: var(--panel-2);
    border: 1px solid var(--border);
    border-radius: 8px;
    padding: 8px 14px;
    color: var(--text);
    transition: background 0.15s;
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }

  .btn:hover:not(:disabled) {
    background: var(--panel-4);
  }

  .btn.primary {
    background: var(--accent);
    border-color: var(--accent);
    color: white;
  }

  .btn.primary:hover:not(:disabled) {
    background: var(--accent-2);
  }

  .btn.danger {
    color: var(--danger);
  }

  .btn:disabled {
    opacity: 0.5;
    cursor: default;
  }
</style>
