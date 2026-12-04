<script lang="ts">
  /** Material Symbols icon wrapper (font loaded in app.html). */
  let { name, size = 22 }: { name: string; size?: number } = $props();
</script>

<span class="material-symbols-outlined" style:font-size="{size}px">{name}</span>
