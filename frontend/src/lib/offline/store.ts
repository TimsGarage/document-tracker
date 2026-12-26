// Offline-aware API layer.
// Strategy: network-first for reads (refresh cache), cache-first for offline.
// Writes go to network; on failure they're queued in IndexedDB for background sync.

import { offlineDB } from './db';
import type { AnnotationOp, DocumentDto, Folder, Tag } from '$lib/types';

const STORE = {
  documents: 'documents',
  folders: 'folders',
  tags: 'tags',
  annotations: 'annotations',
  pdfBlobs: 'pdf-blobs',
  pendingOps: 'pending-ops',
  authSession: 'auth-session',
  positions: 'positions',
} as const;

function isOnline(): boolean {
  if (typeof navigator === 'undefined') return true;
  // navigator.onLine can be undefined in non-browser environments (Node 21+)
  if (typeof navigator.onLine === 'boolean') return navigator.onLine;
  return true;
}

export async function cacheDocuments(docs: DocumentDto[]): Promise<void> {
  await offlineDB.putMany(STORE.documents, docs);
}

export async function clearDocuments(): Promise<void> {
  await offlineDB.clear(STORE.documents);
}

export async function cacheFolders(folders: Folder[]): Promise<void> {
  await offlineDB.putMany(STORE.folders, folders);
}

export async function cacheTags(tags: Tag[]): Promise<void> {
  await offlineDB.putMany(STORE.tags, tags);
}

export async function cacheAnnotations(docId: number, ops: AnnotationOp[]): Promise<void> {
  // Clear old annotations for this doc, then insert fresh
  const existing = await offlineDB.getByIndex<AnnotationOp>(STORE.annotations, 'docId', docId);
  for (const op of existing) await offlineDB.delete(STORE.annotations, op.id);
  await offlineDB.putMany(STORE.annotations, ops);
}

export async function cachePdfBlob(docId: number, blob: Blob): Promise<void> {
  await offlineDB.put(STORE.pdfBlobs, { docId, blob, cachedAt: Date.now() });
}

export async function getCachedPdfBlob(docId: number): Promise<Blob | undefined> {
  const entry = await offlineDB.get<{ docId: number; blob: Blob }>(STORE.pdfBlobs, docId);
  return entry?.blob;
}

export async function getCachedDocuments(): Promise<DocumentDto[]> {
  return offlineDB.getAll<DocumentDto>(STORE.documents);
}

export async function getCachedDocument(id: number): Promise<DocumentDto | undefined> {
  return offlineDB.get<DocumentDto>(STORE.documents, id);
}

export async function getCachedFolders(): Promise<Folder[]> {
  return offlineDB.getAll<Folder>(STORE.folders);
}

export async function getCachedTags(): Promise<Tag[]> {
  return offlineDB.getAll<Tag>(STORE.tags);
}

export async function getCachedAnnotations(docId: number): Promise<AnnotationOp[]> {
  return offlineDB.getByIndex<AnnotationOp>(STORE.annotations, 'docId', docId);
}

/** Upsert a single annotation into the cache (used for optimistic offline edits). */
export async function cacheAnnotation(op: AnnotationOp): Promise<void> {
  await offlineDB.put(STORE.annotations, op);
}

/** Remove a single annotation from the cache. */
export async function removeCachedAnnotation(id: string): Promise<void> {
  await offlineDB.delete(STORE.annotations, id);
}

// ---------- pending ops queue ----------

export interface PendingOp {
  id?: number;
  url: string;
  method: string;
  headers: Record<string, string>;
  body?: string;
  docId: number;
  opId: string;
  createdAt: number;
}

export async function queuePendingOp(op: Omit<PendingOp, 'id' | 'createdAt'>): Promise<void> {
  await offlineDB.put(STORE.pendingOps, { ...op, createdAt: Date.now() });
  // Register background sync if available (browser only)
  if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
    try {
      const reg = await navigator.serviceWorker.ready;
      await (reg as any).sync?.register('flush-ops');
    } catch { /* sync not available */ }
  }
}

export async function getPendingOps(): Promise<PendingOp[]> {
  return offlineDB.getAll<PendingOp>(STORE.pendingOps);
}

export async function clearPendingOp(id: number): Promise<void> {
  await offlineDB.delete(STORE.pendingOps, id);
}

// ---------- auth session cache ----------

export interface CachedSession {
  key: string;
  user: unknown;
  csrfToken: string;
  expiresAt: number;
}

export async function cacheSession(user: unknown, csrfToken: string, expiresAt: number): Promise<void> {
  await offlineDB.put(STORE.authSession, { key: 'session', user, csrfToken, expiresAt });
}

export async function getCachedSession(): Promise<CachedSession | undefined> {
  const s = await offlineDB.get<CachedSession>(STORE.authSession, 'session');
  // Return only if not expired (with 5min grace for clock skew)
  if (s && s.expiresAt > Date.now() - 300_000) return s;
  return undefined;
}

export async function clearCachedSession(): Promise<void> {
  await offlineDB.delete(STORE.authSession, 'session');
}

// ---------- positions ----------

export async function cachePosition(docId: number, pos: unknown): Promise<void> {
  await offlineDB.put(STORE.positions, { docId, ...((pos as object) ?? {}), cachedAt: Date.now() });
}

export async function getCachedPosition(docId: number): Promise<unknown> {
  return offlineDB.get(STORE.positions, docId);
}

export { isOnline, STORE };
