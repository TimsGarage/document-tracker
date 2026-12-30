<script lang="ts">
  import { goto } from '$app/navigation';
  import Icon from '$lib/components/Icon.svelte';
  import Button from '$lib/components/Button.svelte';
  import TagChip from '$lib/components/TagChip.svelte';
  import { fmtSize, fmtRelativeDate, type LibraryStore } from './store.svelte';
  import { ensureThumbnail } from '$lib/pdf/extract';
  import { editorUrl } from './returnState';
  import type { DocumentDto } from '$lib/types';

  let { store, doc }: { store: LibraryStore; doc: DocumentDto } = $props();

  let thumbFailed = $state(false);
  let thumbTried = false;
  let thumbLoaded = $state(false);
  let thumbSrc = $state(`/api/documents/${doc.id}/thumb`);
</script>

<div
  class="doc-card"
  class:selected={store.selectedDocs.has(doc.id)}
  role="button"
  tabindex="0"
  draggable="true"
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
    onclick={(e) => { e.stopPropagation(); store.toggleSelect(doc.id); }}
    title="Select for bulk actions"
  />
  {#if !thumbFailed}
    <img
      class="thumb"
      class:loaded={thumbLoaded}
      src={thumbSrc}
      alt=""
      loading="lazy"
      onload={() => (thumbLoaded = true)}
      onerror={() => {
        // no thumbnail stored (doc uploaded before thumbnails existed):
        // render page 1 client-side, upload it, then show it
        if (!thumbTried) {
          thumbTried = true;
          void ensureThumbnail(doc.id).then((ok) => {
            if (ok) {
              thumbSrc = `/api/documents/${doc.id}/thumb?v=${Date.now()}`;
              thumbFailed = false;
            } else {
              thumbFailed = true;
            }
          });
        } else {
          thumbFailed = true;
        }
      }}
    />
  {:else}
    <Icon name="picture_as_pdf" size={34} />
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
    transition: border-color 0.15s, transform 0.1s;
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
