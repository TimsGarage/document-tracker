<script lang="ts">
  import Icon from './Icon.svelte';

  /** Toolbar tool button (icon + active state). */
  let {
    icon,
    title,
    active = false,
    onclick,
    disabled = false
  }: {
    icon: string;
    title?: string;
    active?: boolean;
    onclick?: () => void;
    disabled?: boolean;
  } = $props();
</script>

<button class="tool-btn" class:active {disabled} {title} {onclick}>
  <Icon name={icon} size={20} />
</button>

<style>
  .tool-btn {
    padding: 6px 9px;
    border-radius: 7px;
    border: 1px solid transparent;
    color: var(--muted);
    display: flex;
    align-items: center;
  }

  .tool-btn:hover:not(:disabled) {
    background: rgba(255, 255, 255, 0.06);
    color: var(--text);
  }

  .tool-btn.active {
    background: var(--accent);
    color: white;
  }

  .tool-btn:disabled {
    opacity: 0.4;
    cursor: default;
  }

  /* Phones: larger touch targets; iPad keeps the compact toolbar. */
  @media (pointer: coarse) and (max-width: 640px) {
    .tool-btn {
      padding: 11px 12px;
    }
  }
</style>
