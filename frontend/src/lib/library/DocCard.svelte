<script lang="ts">
  import { onMount } from 'svelte';
  import { goto } from '$app/navigation';
  import Icon from '$lib/components/Icon.svelte';
  import Button from '$lib/components/Button.svelte';
  import TagChip from '$lib/components/TagChip.svelte';
  import { fmtSize, fmtRelativeDate, type LibraryStore } from './store.svelte';
  import { ensureThumbnail } from '$lib/pdf/extract';
  import { editorUrl } from './returnState';
  import { apiBase } from '$lib/api';
  import type { DocumentDto } from '$lib/types';

  let { store, doc }: { store: LibraryStore; doc: DocumentDto } = $props();

  let cardEl: HTMLElement;
  let thumbSrc = $state('');
  let thumbState = $state<'loading' | 'ok' | 'none'>('loading');

  // Thumbnails are loaded via fetch(), NOT a direct <img src>: an <img>
  // receiving 204/404 logs a red "Failed to load resource" console error for
  // every card without a preview, and a relative src would hit the frontend
  // host in split-host deployments. fetch() stays silent for non-OK statuses
  // and lets us self-heal (generate + upload a preview) without noise.
  async function loadThumb(): Promise<void> {
    const url = `${apiBase()}/api/documents/${doc.id}/thumb`;
    const fetchThumb = async (u: string): Promise<boolean> => {
      const res = await fetch(u, { credentials: 'include' });
      // Exactly 200: res.ok is also true for 204 (no preview stored yet),
      // which must fall through to the self-heal path, not render an empty blob.
      if (res.status !== 200) return false;
      thumbSrc = URL.createObjectURL(await res.blob());
      thumbState = 'ok';
      return true;
    };
    try {
      if (await fetchThumb(url)) return;
      // No preview stored yet: render page 1 client-side, upload it, retry once.
      if ((await ensureThumbnail(doc.id)) && (await fetchThumb(`${url}?v=${Date.now()}`))) return;
    } catch {
      /* network error — fall through to the placeholder icon */
    }
    thumbState = 'none';
  }

  onMount(() => {
    // Lazy like the old loading="lazy": only load when the card nears the viewport.
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          io.disconnect();
          void loadThumb();
        }
      },
      { rootMargin: '200px' }
    );
    io.observe(cardEl);
    return () => {
      io.disconnect();
      if (thumbSrc) URL.revokeObjectURL(thumbSrc);
    };
  });
</script>

<div
  class="doc-card"
  class:selected={store.selectedDocs.has(doc.id)}
  role="button"
  tabindex="0"
  draggable="true"
  bind:this={cardEl}
  ondragstart={(e) => {
    e.dataTransfer?.setData('text/document-id', String(doc.id));
    if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
  }}
  onclick={() => goto(editorUrl(doc.id))}
  onkeydown={(e) => e.key === 'Enter' && goto(editorUrl(doc.id))}
>
  <input
    type="checkbox"
    class="pick"
    checked={store.selectedDocs.has(doc.id)}
    onclick={(e) => {
      e.stopPropagation();
      store.toggleSelect(doc.id);
    }}
    title="Select for bulk actions"
  />
  {#if thumbState === 'ok'}
    <img class="thumb loaded" src={thumbSrc} alt="" />
  {:else if thumbState === 'none'}
    <Icon name="picture_as_pdf" size={34} />
  {:else}
    <div class="thumb placeholder" aria-hidden="true"></div>
  {/if}
  <span class="title" title={doc.title}>{doc.title}</span>
  <span class="meta">{fmtSize(doc.size)} · Edited {fmtRelativeDate(doc.updatedAt)}</span>
  <span class="tags">
    {#each doc.tags as tag (tag.id)}
      <TagChip {tag} />
    {/each}
  </span>
  <span class="card-actions" onclick={(e) => e.stopPropagation()}>
    <Button onclick={() => store.openEdit(doc)}>Edit</Button>
    <Button variant="danger" onclick={() => store.removeDoc(doc)}>Delete</Button>
  </span>
</div>

<style>
  .doc-card {
    position: relative;
    background: var(--panel);
    border: 1px solid var(--border);
    border-radius: 12px;
    padding: 14px;
    display: flex;
    flex-direction: column;
    gap: 10px;
    cursor: pointer;
    transition:
      border-color 0.15s,
      transform 0.1s;
    text-align: left;
  }

  .doc-card:hover {
    border-color: var(--accent);
    transform: translateY(-1px);
  }

  .doc-card :global(.app-icon) {
    color: var(--accent-2);
  }

  .doc-card.selected {
    border-color: var(--accent);
    box-shadow: 0 0 0 1px var(--accent);
  }

  .doc-card .pick {
    position: absolute;
    top: 8px;
    left: 8px;
    z-index: 2;
    accent-color: var(--accent);
  }

  .doc-card .thumb {
    width: 100%;
    height: 110px;
    object-fit: cover;
    object-position: top; /* show the top of the page, not the blank middle */
    border-radius: 8px;
    border: 1px solid var(--border);
    background: var(--panel-2); /* dark placeholder: no white flash while loading */
    opacity: 0;
    transition: opacity 0.15s;
  }

  .doc-card .thumb.loaded {
    opacity: 1;
  }

  .doc-card .thumb.placeholder {
    opacity: 1; /* dark panel box while the fetch is in flight */
  }

  .title {
    font-family: var(--font-display);
    font-weight: 600;
    font-size: 15px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .meta {
    color: var(--muted);
    font-family: var(--font-mono);
    font-size: 11px;
    font-variant-numeric: tabular-nums;
  }

  .tags {
    display: flex;
    flex-wrap: wrap;
    gap: 5px;
  }

  .card-actions {
    display: flex;
    gap: 6px;
    margin-top: auto;
  }

  .card-actions :global(.btn) {
    padding: 4px 10px;
    font-size: 12px;
  }
</style>
