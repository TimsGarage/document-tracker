import * as api from '$lib/api-offline';
import { extractTextPages, renderThumbnail } from '$lib/pdf/extract';
import { buildFolderTree, findFolderNode, folderDocCounts, folderPath } from '$lib/tree';
import { prefs, scheduleSavePrefs } from '$lib/prefs.svelte';
import type { FolderNode } from '$lib/tree';
import type { DocumentDto, Folder, Tag } from '$lib/types';

/** Library page state + data operations. */
export class LibraryStore {
  folders = $state<Folder[]>([]);
  tags = $state<Tag[]>([]);
  docs = $state<DocumentDto[]>([]);
  allDocs = $state<DocumentDto[]>([]);
  selFolder = $state<number | 'unfiled' | null>(null);
  selTag = $state<number | null>(null);
  q = $state('');
  /** sort order for the document grid */
  sort = $state<'recent' | 'title'>('recent');
  /** grid or list layout */
  view = $state<'grid' | 'list'>('grid');
  error = $state('');
  busy = $state(false);
  dragOver = $state(false);

  showFolderModal = $state(false);
  folderName = $state('');
  folderParent = $state<number | null>(null);

  showTagModal = $state(false);
  tagName = $state('');
  tagColor = $state('#6366f1');

  editingDoc = $state<DocumentDto | null>(null);
  showEditModal = $state(false);
  editTitle = $state('');
  editFolder = $state<number | null>(null);

  // multi-select + bulk actions
  selectedDocs = $state<Set<number>>(new Set());
  // full-text search results (shown when q is non-empty)
  searchHits = $state<api.SearchHit[]>([]);
  searching = $state(false);

  toggleSelect(id: number): void {
    const s = new Set(this.selectedDocs);
    if (s.has(id)) s.delete(id);
    else s.add(id);
    this.selectedDocs = s;
  }

  async moveDoc(id: number, folderId: number | null): Promise<void> {
    await api.updateDocument(id, { folderId });
    const s = new Set(this.selectedDocs);
    s.delete(id);
    this.selectedDocs = s;
    await this.refreshAll();
  }

  async bulkMove(folderId: number | null): Promise<void> {
    for (const id of this.selectedDocs) await api.updateDocument(id, { folderId });
    this.selectedDocs = new Set();
    await this.refreshAll();
  }

  async bulkDelete(): Promise<void> {
    if (!confirm(`Delete ${this.selectedDocs.size} document(s) and all their annotations?`)) return;
    for (const id of this.selectedDocs) await api.deleteDocument(id);
    this.selectedDocs = new Set();
    await this.refreshAll();
  }

  async runSearch(): Promise<void> {
    const q = this.q.trim();
    if (!q) {
      this.searchHits = [];
      return;
    }
    this.searching = true;
    try {
      this.searchHits = (await api.search(q)).hits;
    } catch {
      this.searchHits = [];
    } finally {
      this.searching = false;
    }
  }

  tree = $derived(buildFolderTree(this.folders));
  counts = $derived(folderDocCounts(this.allDocs));

  /**
   * Browse mode: the main grid shows folder cards for the current level plus
   * the documents directly inside it, instead of one flat list. Active when
   * no tag is selected and there is no search query ("unfiled" is docs-only).
   */
  browseMode = $derived(
    this.selTag === null && this.q.trim() === '' && this.selFolder !== 'unfiled'
  );

  /** Folder cards for the current browse level (roots, or children of selFolder). */
  childFolders = $derived.by<FolderNode[]>(() => {
    if (!this.browseMode || this.selFolder === 'unfiled') return [];
    if (this.selFolder === null) return this.tree;
    return findFolderNode(this.tree, this.selFolder)?.children ?? [];
  });

  /** Breadcrumb path from the root down to selFolder (empty at the root). */
  breadcrumb = $derived(
    typeof this.selFolder === 'number' ? folderPath(this.tree, this.selFolder) : []
  );

  /** Navigate to a folder in the main grid (null = root "All documents"). */
  openFolder(id: number | null): void {
    this.selFolder = id;
    this.selTag = null;
  }

  async refreshMeta(): Promise<void> {
    [this.folders, this.tags, this.allDocs] = await Promise.all([
      api.listFolders(),
      api.listTags(),
      api.listDocuments()
    ]);
  }

  async refreshDocs(): Promise<void> {
    try {
      const params: api.ListDocumentsParams = {};
      const q = this.q.trim();
      if (this.selTag != null) params.tagId = this.selTag;
      if (q) params.q = q;
      // In browse mode the grid shows one level: unfiled docs at the root,
      // direct members when inside a folder. Search/tag results stay flat.
      if (params.tagId === undefined && !params.q) {
        params.folderId = this.selFolder === null ? 'unfiled' : this.selFolder;
      }
      this.docs = this.applySort(await api.listDocuments(params));
    } catch (e) {
      this.error = e instanceof Error ? e.message : String(e);
    }
  }

  /** Sort docs client-side: recent = most recently edited first, title = A–Z. */
  applySort(docs: DocumentDto[]): DocumentDto[] {
    const arr = [...docs];
    if (this.sort === 'title') arr.sort((a, b) => a.title.localeCompare(b.title));
    else arr.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    return arr;
  }

  setSort(sort: 'recent' | 'title'): void {
    this.sort = sort;
    this.docs = this.applySort(this.docs);
    // Persist server-side (cross-session) via the shared preferences blob
    prefs.library.sort = sort;
    scheduleSavePrefs();
  }

  setView(view: 'grid' | 'list'): void {
    this.view = view;
    prefs.library.view = view;
    scheduleSavePrefs();
  }

  /** Adopt the server-persisted library prefs (called once prefs have loaded). */
  applyPrefs(): void {
    this.sort = prefs.library.sort;
    this.view = prefs.library.view;
    this.docs = this.applySort(this.docs);
  }

  async refreshAll(): Promise<void> {
    await this.refreshMeta();
    await this.refreshDocs();
  }

  /** Apply a server-returned doc update to the local lists (no refetch). */
  private patchDoc(updated: DocumentDto): void {
    this.docs = this.docs.map((d) => (d.id === updated.id ? updated : d));
    this.allDocs = this.allDocs.map((d) => (d.id === updated.id ? updated : d));
  }

  /** Remove a doc from the local lists (no refetch). */
  private dropDoc(id: number): void {
    this.docs = this.docs.filter((d) => d.id !== id);
    this.allDocs = this.allDocs.filter((d) => d.id !== id);
  }

  async onUpload(files: FileList | null): Promise<void> {
    if (!files || files.length === 0) return;
    this.busy = true;
    this.error = '';
    try {
      for (const f of Array.from(files)) {
        const doc = await api.uploadDocument(f, {
          folderId: typeof this.selFolder === 'number' ? this.selFolder : null,
          tagIds: this.selTag ? [this.selTag] : []
        });
        // extract page text (for full-text search) + thumbnail, best effort
        try {
          const pages = await extractTextPages(f);
          await api.saveDocText(doc.id, pages);
        } catch {
          /* search just won't cover this doc */
        }
        try {
          const thumb = await renderThumbnail(f);
          await api.uploadThumb(doc.id, thumb);
        } catch {
          /* no thumbnail */
        }
      }
      await this.refreshAll();
    } catch (e) {
      this.error = e instanceof Error ? e.message : String(e);
    } finally {
      this.busy = false;
    }
  }

  openFolderModal(parentId: number | null): void {
    this.folderParent = parentId;
    this.folderName = '';
    this.showFolderModal = true;
  }

  async submitFolder(): Promise<void> {
    if (!this.folderName.trim()) return;
    await api.createFolder(this.folderName.trim(), this.folderParent);
    this.showFolderModal = false;
    await this.refreshMeta();
  }

  async removeFolder(id: number): Promise<void> {
    if (!confirm('Delete this folder? Documents inside become unfiled.')) return;
    await api.deleteFolder(id);
    if (this.selFolder === id) this.selFolder = null;
    await this.refreshAll();
  }

  async submitTag(): Promise<void> {
    if (!this.tagName.trim()) return;
    await api.createTag(this.tagName.trim(), this.tagColor);
    this.showTagModal = false;
    this.tagName = '';
    await this.refreshMeta();
  }

  async removeTag(id: number): Promise<void> {
    if (!confirm('Delete this tag from all documents?')) return;
    await api.deleteTag(id);
    if (this.selTag === id) this.selTag = null;
    await this.refreshAll();
  }

  openEdit(doc: DocumentDto): void {
    this.editingDoc = doc;
    this.editTitle = doc.title;
    this.editFolder = doc.folderId;
    this.showEditModal = true;
  }

  async submitEdit(): Promise<void> {
    const prev = this.editingDoc;
    if (!prev) return;
    const updated = await api.updateDocument(prev.id, {
      title: this.editTitle.trim(),
      folderId: this.editFolder
    });
    this.showEditModal = false;
    this.patchDoc(updated);
    // folder membership may have changed: refresh the visible list only
    if (updated.folderId !== prev.folderId || this.selFolder !== null) {
      await this.refreshDocs();
    }
  }

  async removeDoc(doc: DocumentDto): Promise<void> {
    if (!confirm(`Delete "${doc.title}" and all its annotations?`)) return;
    await api.deleteDocument(doc.id);
    this.dropDoc(doc.id);
  }

  async toggleDocTag(doc: DocumentDto, tag: Tag): Promise<void> {
    const has = doc.tags.some((t) => t.id === tag.id);
    // the API returns the updated document — use it so the open edit modal
    // updates reactively
    const updated = has ? await api.detachTag(doc.id, tag.id) : await api.attachTag(doc.id, tag.id);
    if (this.editingDoc?.id === doc.id) this.editingDoc = updated;
    this.patchDoc(updated);
  }
}

export const fmtSize = (n: number): string =>
  n > 1 << 20 ? `${(n / (1 << 20)).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`;
export const fmtDate = (iso: string): string => new Date(iso).toLocaleDateString();

/** Compact relative edit time for library cards; falls back to a date for old/invalid values. */
export const fmtRelativeDate = (iso: string): string => {
  const then = new Date(iso).getTime();
  if (!Number.isFinite(then)) return fmtDate(iso);
  const elapsed = Date.now() - then;
  const minute = 60_000;
  const hour = 60 * minute;
  const day = 24 * hour;
  if (elapsed >= 0 && elapsed < minute) return 'just now';
  if (elapsed >= 0 && elapsed < hour) return `${Math.floor(elapsed / minute)}m ago`;
  if (elapsed >= 0 && elapsed < day) return `${Math.floor(elapsed / hour)}h ago`;
  if (elapsed >= day && elapsed < 7 * day) return `${Math.floor(elapsed / day)}d ago`;
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
};
