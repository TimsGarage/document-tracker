<script lang="ts">
  import type { Snippet } from 'svelte';

  /** Pill-shaped button group, used in the header and the floating toolbar. */
  let { label, children }: { label: string; children: Snippet } = $props();
</script>

<div class="tool-group" role="group" aria-label={label}>{@render children()}</div>

<style>
  .tool-group {
    display: flex;
    align-items: center;
    gap: 2px;
    background: var(--panel-2);
    border: 1px solid var(--border);
    border-radius: 10px;
    padding: 3px;
  }
</style>
