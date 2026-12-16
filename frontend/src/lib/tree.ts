import type { Folder } from './types';

export interface FolderNode {
  folder: Folder;
  children: FolderNode[];
}

/**
 * Build a nested folder tree from the flat list returned by the API.
 * Folders whose parent is missing (deleted) become roots.
 */
export function buildFolderTree(folders: Folder[]): FolderNode[] {
  const nodes = new Map<number, FolderNode>();
  for (const f of folders) nodes.set(f.id, { folder: f, children: [] });
  const roots: FolderNode[] = [];
  for (const f of folders) {
    const node = nodes.get(f.id)!;
    let parent = f.parentId != null ? nodes.get(f.parentId) : undefined;
    // break parent cycles defensively: if walking up from the parent reaches
    // this node, the chain is cyclic -> treat as root (never recurses forever)
    let cur = parent;
    const seen = new Set<number>();
    while (cur && !seen.has(cur.folder.id)) {
      if (cur === node) {
        parent = undefined;
        break;
      }
      seen.add(cur.folder.id);
      cur = cur.folder.parentId != null ? nodes.get(cur.folder.parentId) : undefined;
    }
    if (parent) parent.children.push(node);
    else roots.push(node);
  }
  const sortRec = (list: FolderNode[]): void => {
    list.sort((a, b) => a.folder.name.localeCompare(b.folder.name));
    for (const n of list) sortRec(n.children);
  };
  sortRec(roots);
  return roots;
}

/** Find a folder node by id, depth-first. */
export function findFolderNode(nodes: FolderNode[], id: number): FolderNode | undefined {
  for (const n of nodes) {
    if (n.folder.id === id) return n;
    const hit = findFolderNode(n.children, id);
    if (hit) return hit;
  }
  return undefined;
}

/** Path of folders from the root down to `id` (empty when not found). */
export function folderPath(nodes: FolderNode[], id: number): Folder[] {
  const path: Folder[] = [];
  const walk = (list: FolderNode[]): boolean => {
    for (const n of list) {
      path.push(n.folder);
      if (n.folder.id === id) return true;
      if (walk(n.children)) return true;
      path.pop();
    }
    return false;
  };
  walk(nodes);
  return path;
}

/** Count documents per folder id (helper for badges). */
export function folderDocCounts(
  docs: { folderId: number | null }[]
): Map<number | 'unfiled', number> {
  const counts = new Map<number | 'unfiled', number>();
  for (const d of docs) {
    const key = d.folderId ?? 'unfiled';
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}
