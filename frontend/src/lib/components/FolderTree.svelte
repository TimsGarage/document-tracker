<script lang="ts">
  import type { FolderNode } from '$lib/tree';
  import Icon from './Icon.svelte';
  import FolderTree from './FolderTree.svelte';

  /** Recursive folder tree. */
  let {
    nodes,
    selected,
    counts,
    onselect,
    onaddchild,
    ondelete,
    onmove
  }: {
    nodes: FolderNode[];
    selected: number | 'unfiled' | null;
    counts: Map<number | 'unfiled', number>;
    onselect: (id: number | 'unfiled' | null) => void;
    onaddchild: (parentId: number) => void;
    ondelete: (id: number) => void;
    onmove?: (docId: number, folderId: number) => void;
  } = $props();
</script>

<ul class="tree">
  {#each nodes as node (node.folder.id)}
    <li>
      <div
        class="row"
        class:active={selected === node.folder.id}
        ondragover={(e) => {
          if (onmove) {
            e.preventDefault();
            e.dataTransfer!.dropEffect = 'move';
          }
        }}
        ondrop={(e) => {
          if (!onmove) return;
          e.preventDefault();
          const id = Number(e.dataTransfer?.getData('text/document-id'));
          if (id) onmove(id, node.folder.id);
        }}
      >
        <button class="name" onclick={() => onselect(node.folder.id)} title={node.folder.name}>
          <Icon name="folder" size={18} />
          <span class="label">{node.folder.name}</span>
          {#if counts.get(node.folder.id)}
            <span class="count">{counts.get(node.folder.id)}</span>
          {/if}
        </button>
        <span class="row-actions">
          <button class="mini" title="New subfolder" onclick={() => onaddchild(node.folder.id)}>
            <Icon name="add" size={15} />
          </button>
          <button
            class="mini danger"
            title="Delete folder"
            onclick={() => ondelete(node.folder.id)}
          >
            <Icon name="close" size={15} />
          </button>
        </span>
      </div>
      {#if node.children.length}
        <FolderTree
          nodes={node.children}
          {selected}
          {counts}
          {onselect}
          {onaddchild}
          {ondelete}
          {onmove}
        />
      {/if}
    </li>
  {/each}
</ul>

<style>
  .tree {
    list-style: none;
    margin: 0;
    padding-left: 10px;
  }

  .row {
    display: flex;
    align-items: center;
    border-radius: 8px;
  }

  .row:hover {
    background: var(--panel-2);
  }

  .row.active {
    background: var(--accent);
    color: white;
  }

  .name {
    flex: 1;
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 6px 8px;
    text-align: left;
    min-width: 0;
  }

  .label {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .count {
    font-size: 11px;
    background: var(--panel-4);
    border-radius: 999px;
    padding: 1px 7px;
  }

  .row-actions {
    display: none;
    gap: 2px;
    padding-right: 4px;
  }

  .row:hover .row-actions {
    display: flex;
  }

  .mini {
    width: 22px;
    height: 22px;
    border-radius: 6px;
    color: var(--muted);
    display: flex;
    align-items: center;
    justify-content: center;
  }

  .mini:hover {
    background: var(--panel-4);
    color: var(--text);
  }

  .mini.danger:hover {
    color: var(--danger);
  }
</style>
