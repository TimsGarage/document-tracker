<script lang="ts">
  import Icon from './Icon.svelte';

  let {
    icon,
    title,
    onclick,
    disabled = false,
    danger = false
  }: {
    icon: string;
    title?: string;
    onclick?: () => void;
    disabled?: boolean;
    danger?: boolean;
  } = $props();
</script>

<button class="icon-btn" class:danger {disabled} {title} {onclick}>
  <Icon name={icon} size={20} />
</button>

<style>
  .icon-btn {
    width: 34px;
    height: 34px;
    border-radius: 8px;
    display: flex;
    align-items: center;
    justify-content: center;
    color: var(--muted);
    background: var(--panel-2);
    border: 1px solid var(--border);
  }

  .icon-btn:hover:not(:disabled) {
    color: var(--text);
    background: var(--panel-4);
  }

  .icon-btn.danger {
    color: var(--danger);
  }

  .icon-btn:disabled {
    opacity: 0.4;
    cursor: default;
  }

  /* Phones: 44px touch targets (Apple HIG minimum); iPad keeps the compact
     size since it is the primary annotation device. */
  @media (pointer: coarse) and (max-width: 640px) {
    .icon-btn {
      width: 44px;
      height: 44px;
    }
  }
</style>
