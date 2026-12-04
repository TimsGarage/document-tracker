<script lang="ts">
  import { goto } from '$app/navigation';
  import Icon from '$lib/components/Icon.svelte';
  import Button from '$lib/components/Button.svelte';
  import TagChip from '$lib/components/TagChip.svelte';
  import { fmtSize, fmtDate, type LibraryStore } from './store.svelte';
  import type { DocumentDto } from '$lib/types';

  let { store, doc }: { store: LibraryStore; doc: DocumentDto } = $props();
</script>

<div
  class="doc-card"
  role="button"
  tabindex="0"
  onclick={() => goto(`/editor/${doc.id}`)}
  onkeydown={(e) => e.key === 'Enter' && goto(`/editor/${doc.id}`)}
>
  <Icon name="picture_as_pdf" size={34} />
  <span class="title" title={doc.title}>{doc.title}</span>
  <span class="meta">{fmtSize(doc.size)} · {fmtDate(doc.createdAt)}</span>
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

  .doc-card :global(.material-symbols-outlined) {
    color: var(--accent-2);
  }

  .title {
    font-weight: 600;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .meta {
    color: var(--muted);
    font-size: 12px;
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
