<script lang="ts">
  import Icon from './Icon.svelte';
  import type { Tag } from '$lib/types';

  /** Colored tag chip; used in the sidebar, doc cards and the edit modal. */
  let {
    tag,
    active = false,
    removable = false,
    onclick,
    onremove
  }: {
    tag: Tag;
    active?: boolean;
    removable?: boolean;
    onclick?: () => void;
    onremove?: () => void;
  } = $props();
</script>

<span class="tag-chip" class:active>
  <button class="chip-main" {onclick}>
    <span class="dot" style:background={tag.color}></span>{tag.name}
  </button>
  {#if removable}
    <button class="x" title="Delete tag" onclick={onremove}>
      <Icon name="close" size={14} />
    </button>
  {/if}
</span>

<style>
  .tag-chip {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    border: 1px solid var(--border);
    border-radius: 999px;
    padding: 4px 10px;
    font-size: 13px;
    background: var(--panel-2);
  }

  .tag-chip.active {
    border-color: var(--accent);
    background: var(--accent);
    color: white;
  }

  .chip-main {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .dot {
    width: 9px;
    height: 9px;
    border-radius: 50%;
  }

  .x {
    color: var(--muted);
    display: flex;
  }

  .x:hover {
    color: var(--danger);
  }
</style>
