// Offline-aware wrappers around the API functions.
// Reads: network-first, fall back to IndexedDB cache ONLY when offline.
// Writes: network-first, queue in IndexedDB ONLY when offline.
// When online but the request fails (401, 500, etc.), errors propagate normally.

import * as api from './api';
import * as offline from './offline/store';
import type { AnnotationOp, DocumentDto, Folder, Tag } from './types';

// Reads share one shape: try the network (refreshing the cache), and only when
// offline fall back to the cache. `fallback` returns undefined when the cache has
// nothing usable, in which case the original error propagates.
async function networkFirst<T>(
  network: () => Promise<T>,
  fallback: () => Promise<T | undefined>
): Promise<T> {
  try {
    return await network();
  } catch (e) {
    if (!offline.isOnline()) {
      const cached = await fallback();
      if (cached !== undefined) return cached;
    }
    throw e;
  }
}

// ---------- documents ----------

export function listDocuments(params: api.ListDocumentsParams = {}): Promise<DocumentDto[]> {
  return networkFirst(
    async () => {
      const docs = await api.listDocuments(params);
      // Unfiltered call = full list → replace cache entirely (removes deleted docs).
      // Filtered call = partial result → upsert only.
      const isFullList = params.folderId === undefined && params.tagId === undefined && !params.q;
      if (isFullList) {
        await offline.clearDocuments();
      }
      await offline.cacheDocuments(docs);
      return docs;
    },
    async () => {
      let cached = await offline.getCachedDocuments();
      if (params.folderId !== undefined) {
        cached = cached.filter((d) =>
          params.folderId === 'unfiled' ? d.folderId === null : d.folderId === params.folderId
        );
      }
      if (params.tagId !== undefined) {
        cached = cached.filter((d) => d.tags.some((t) => t.id === params.tagId));
      }
      if (params.q) {
        const q = params.q.toLowerCase();
        cached = cached.filter((d) => d.title.toLowerCase().includes(q));
      }
      return cached;
    }
  );
}

export function getDocument(id: number): Promise<DocumentDto> {
  return networkFirst(
    async () => {
      const doc = await api.getDocument(id);
      await offline.cacheDocuments([doc]);
      return doc;
    },
    () => offline.getCachedDocument(id)
  );
}

// ---------- folders ----------

export function listFolders(): Promise<Folder[]> {
  return networkFirst(
    async () => {
      const folders = await api.listFolders();
      await offline.cacheFolders(folders);
      return folders;
    },
    async () => {
      const cached = await offline.getCachedFolders();
      return cached.length ? cached : undefined;
    }
  );
}

// ---------- tags ----------

export function listTags(): Promise<Tag[]> {
  return networkFirst(
    async () => {
      const tags = await api.listTags();
      await offline.cacheTags(tags);
      return tags;
    },
    async () => {
      const cached = await offline.getCachedTags();
      return cached.length ? cached : undefined;
    }
  );
}

// ---------- annotations ----------

export function listAnnotations(docId: number): Promise<AnnotationOp[]> {
  return networkFirst(
    async () => {
      const ops = await api.listAnnotations(docId);
      await offline.cacheAnnotations(docId, ops);
      return ops;
    },
    () => offline.getCachedAnnotations(docId)
  );
}

export async function upsertAnnotations(
  docId: number,
  ops: AnnotationOp[]
): Promise<AnnotationOp[]> {
  try {
    const result = await api.upsertAnnotations(docId, ops);
    const cached = await offline.getCachedAnnotations(docId);
    const merged = [...cached.filter((c) => !ops.some((o) => o.id === c.id)), ...result];
    await offline.cacheAnnotations(docId, merged);
    return result;
  } catch (e) {
    if (!offline.isOnline()) {
      for (const op of ops) {
        await offline.queuePendingOp({
          url: `${api.apiBase()}/api/documents/${docId}/annotations`,
          method: 'PUT',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify([op]),
          docId,
          opId: op.id
        });
      }
      const cached = await offline.getCachedAnnotations(docId);
      const merged = [...cached.filter((c) => !ops.some((o) => o.id === c.id)), ...ops];
      await offline.cacheAnnotations(docId, merged);
      return ops;
    }
    throw e;
  }
}

export async function deleteAnnotation(docId: number, id: string): Promise<void> {
  try {
    await api.deleteAnnotation(docId, id);
    const cached = await offline.getCachedAnnotations(docId);
    await offline.cacheAnnotations(
      docId,
      cached.filter((c) => c.id !== id)
    );
  } catch (e) {
    if (!offline.isOnline()) {
      await offline.queuePendingOp({
        url: `${api.apiBase()}/api/documents/${docId}/annotations/${encodeURIComponent(id)}`,
        method: 'DELETE',
        headers: {},
        docId,
        opId: id
      });
      const cached = await offline.getCachedAnnotations(docId);
      await offline.cacheAnnotations(
        docId,
        cached.filter((c) => c.id !== id)
      );
      return;
    }
    throw e;
  }
}

// ---------- PDF blob ----------

export async function getPdfBlob(docId: number): Promise<Blob> {
  const cached = await offline.getCachedPdfBlob(docId);

  // Offline: serve cache or fail
  if (!offline.isOnline()) {
    if (cached) return cached;
    throw new Error('PDF not available offline');
  }

  // Online with cache: serve stale immediately, revalidate in background
  if (cached) {
    void revalidatePdfBlob(docId);
    return cached;
  }

  // Online, no cache: fetch and cache
  return revalidatePdfBlob(docId);
}

async function revalidatePdfBlob(docId: number): Promise<Blob> {
  const url = api.fileUrl(docId);
  const res = await fetch(url, { credentials: 'include' });
  if (!res.ok) throw new Error(`failed to fetch PDF: ${res.status}`);
  const blob = await res.blob();
  await offline.cachePdfBlob(docId, blob);
  return blob;
}

// ---------- positions ----------

export function getDocPosition(id: number): Promise<api.DocPosition> {
  return networkFirst(
    async () => {
      const pos = await api.getDocPosition(id);
      await offline.cachePosition(id, pos);
      return pos;
    },
    async () => {
      const cached = await offline.getCachedPosition(id);
      return cached ? (cached as api.DocPosition) : undefined;
    }
  );
}

export async function saveDocPosition(
  id: number,
  pos: { scrollTop: number; scrollLeft: number; zoom: number },
  opts: { keepalive?: boolean } = {}
): Promise<api.DocPosition> {
  await offline.cachePosition(id, { ...pos, docId: id, updatedAt: new Date().toISOString() });
  try {
    return await api.saveDocPosition(id, pos, opts);
  } catch (e) {
    if (!offline.isOnline()) {
      await offline.queuePendingOp({
        url: `${api.apiBase()}/api/documents/${id}/position`,
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(pos),
        docId: id,
        opId: `position-${id}`
      });
      return { docId: id, ...pos, updatedAt: new Date().toISOString() };
    }
    throw e;
  }
}

// Re-export everything else from the original api (uploads, folder/tag mutations, etc.
// still require network — they'll fail gracefully offline)
export * from './api';
