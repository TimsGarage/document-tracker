<script lang="ts">
  /** Color picker styled to match the toolbar. */
  let { value = $bindable(), title }: { value: string; title?: string } = $props();
</script>

<input type="color" bind:value {title} />

<style>
  input[type='color'] {
    width: 28px;
    height: 28px;
    padding: 2px;
    border: 1px solid var(--border);
    border-radius: 8px;
    background: var(--panel-2);
    cursor: pointer;
  }
</style>
