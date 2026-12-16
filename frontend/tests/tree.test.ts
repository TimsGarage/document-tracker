import { describe, expect, it } from 'vitest';
import { buildFolderTree, findFolderNode, folderDocCounts, folderPath } from '../src/lib/tree';
import type { Folder } from '../src/lib/types';

const f = (id: number, name: string, parentId: number | null = null): Folder => ({
  id,
  name,
  parentId,
  createdAt: '',
  updatedAt: ''
});

describe('buildFolderTree', () => {
  it('nests children under parents and sorts by name', () => {
    const folders = [
      f(1, 'zeta'),
      f(2, 'alpha', 1),
      f(3, 'mid', 1),
      f(4, 'beta', 2)
    ];
    const tree = buildFolderTree(folders);
    expect(tree).toHaveLength(1);
    expect(tree[0].folder.id).toBe(1);
    expect(tree[0].children.map((c) => c.folder.name)).toEqual(['alpha', 'mid']);
    expect(tree[0].children[0].children[0].folder.id).toBe(4);
  });

  it('orphans (deleted parent) become roots', () => {
    const tree = buildFolderTree([f(1, 'root'), f(2, 'orphan', 999)]);
    expect(tree.map((n) => n.folder.id).sort()).toEqual([1, 2]);
  });

  it('handles empty input', () => {
    expect(buildFolderTree([])).toEqual([]);
  });

  it('breaks parent cycles defensively (never infinite recursion)', () => {
    // a<->b cycle plus a self-parent: all must become roots
    const tree = buildFolderTree([
      f(1, 'a', 2),
      f(2, 'b', 1),
      f(3, 'self', 3)
    ]);
    expect(tree.map((n) => n.folder.id).sort()).toEqual([1, 2, 3]);
    for (const n of tree) expect(n.children).toEqual([]);
  });

  it('keeps a valid chain intact while breaking only the cyclic link', () => {
    // chain 4 <- 1 <- 2 <- 3, but 4's parent is 1 -> cycle 1 <-> 4:
    // 1 must become a root, and the chain 1 -> 2 -> 3 stays intact under it
    const tree = buildFolderTree([
      f(1, 'root', 4),
      f(2, 'mid', 1),
      f(3, 'leaf', 2),
      f(4, 'cyclic', 1)
    ]);
    const root1 = tree.find((n) => n.folder.id === 1)!;
    expect(root1).toBeDefined();
    // the cyclic partner 4 is also promoted to a root (with no children) — no cycle remains
    const root4 = tree.find((n) => n.folder.id === 4)!;
    expect(root4).toBeDefined();
    expect(root4.children).toEqual([]);
    expect(root1.children.map((c) => c.folder.id)).toEqual([2]);
    expect(root1.children[0].children.map((c) => c.folder.id)).toEqual([3]);
  });
});

describe('folderDocCounts', () => {
  it('counts docs per folder and unfiled', () => {
    const counts = folderDocCounts([
      { folderId: 1 },
      { folderId: 1 },
      { folderId: null },
      { folderId: 2 }
    ]);
    expect(counts.get(1)).toBe(2);
    expect(counts.get(2)).toBe(1);
    expect(counts.get('unfiled')).toBe(1);
  });
});

describe('findFolderNode / folderPath', () => {
  const tree = buildFolderTree([f(1, 'root'), f(2, 'a', 1), f(3, 'b', 2), f(4, 'x', 1)]);

  it('finds a nested node by id', () => {
    expect(findFolderNode(tree, 3)?.folder.name).toBe('b');
    expect(findFolderNode(tree, 999)).toBeUndefined();
  });

  it('returns the root-to-node path for breadcrumbs', () => {
    expect(folderPath(tree, 3).map((x) => x.id)).toEqual([1, 2, 3]);
    expect(folderPath(tree, 1).map((x) => x.id)).toEqual([1]);
    expect(folderPath(tree, 999)).toEqual([]);
  });
});
