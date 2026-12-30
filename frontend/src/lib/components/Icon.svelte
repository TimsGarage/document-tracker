<script lang="ts">
  /**
   * Bundled Material Symbols icon (inline SVG, no font fetch).
   * Path data lives in icons.ts — icons render instantly even on slow
   * networks: no font fetch means icon names never flash as raw text
   * ("arrow_back") before a font arrives.
   */
  import { ICONS, ICON_VIEW_BOX } from './icons';

  let { name, size = 22 }: { name: string; size?: number } = $props();

  const paths = $derived(ICONS[name] ?? []);
</script>

{#if paths.length > 0}
  <svg
    class="app-icon"
    width={size}
    height={size}
    viewBox={ICON_VIEW_BOX}
    fill="currentColor"
    aria-hidden="true"
    style="display:inline-block;vertical-align:middle;flex-shrink:0"
  >
    {#each paths as d (d)}
      <path {d} />
    {/each}
  </svg>
{:else}
  <!-- unknown icon name: render nothing rather than raw ligature text -->
  <span style="display:inline-block;width:{size}px;height:{size}px"></span>
{/if}
