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
    background: #262b36;
  }

  .icon-btn.danger {
    color: var(--danger);
  }

  .icon-btn:disabled {
    opacity: 0.4;
    cursor: default;
  }
</style>
