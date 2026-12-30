import type { AnnotationOp, DocumentDto, Folder, Tag } from './types';

// CSRF provider is registered by auth.svelte.ts at app start (kept indirect
// so unit tests can import this module without the Svelte runes runtime).
let csrfProvider: () => string = () => '';
export function setRequestCsrfProvider(fn: () => string): void {
  csrfProvider = fn;
}

declare global {
  interface Window {
    __API_URL__?: string;
  }
}

// Test hook: override the API base (used by unit tests).
let baseOverride: string | null = null;
export function __setApiBase(base: string | null): void {
  baseOverride = base;
}

/** Base URL of the Go backend (no trailing slash). */
export function apiBase(): string {
  if (baseOverride) return baseOverride;
  let base: string =
    (typeof window !== 'undefined' && window.__API_URL__) ||
    (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.PUBLIC_API_URL ||
    'http://localhost:8080';
  // LAN testing: the page may be opened via the laptop's IP/hostname while the
  // configured API URL says localhost — rewrite the host to the page's host so
  // the iPad/phone reaches the laptop, not itself.
  if (typeof window !== 'undefined' && window.location.hostname !== 'localhost') {
    try {
      const u = new URL(base);
      if (u.hostname === 'localhost' || u.hostname === '127.0.0.1') {
        u.hostname = window.location.hostname;
        base = u.toString().replace(/\/$/, '');
      }
    } catch {
      /* keep base */
    }
  }
  return base;
}

/** WebSocket base derived from the API base. */
export function wsBase(): string {
  return apiBase().replace(/^http/, 'ws');
}

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function request<T>(path: string, init?: RequestInit & { noRedirect?: boolean }): Promise<T> {
  const headers = new Headers(init?.headers);
  const method = (init?.method ?? 'GET').toUpperCase();
  // Cookie session: the HttpOnly cookie is sent automatically; mutations
  // must carry the CSRF token served by /auth/me.
  if (!['GET', 'HEAD', 'OPTIONS'].includes(method)) {
    headers.set('X-CSRF-Token', csrfProvider());
  }
  const res = await fetch(apiBase() + path, { ...init, headers, credentials: 'include' });
  if (res.status === 401) {
    // Session missing/expired/invalid — restart the login flow via the backend.
    // Background fetches (sync polling) must not redirect the page mid-session.
    // Guard against redirect loops (e.g. cookie rejected by the browser): after
    // two consecutive 401 redirects, surface the error instead of looping.
    if (typeof window !== 'undefined' && !init?.noRedirect) {
      const n = Number(sessionStorage.getItem('auth401') ?? 0);
      if (n >= 2) {
        sessionStorage.removeItem('auth401');
        throw new ApiError(401, 'login failed: session cookie was not accepted by the browser');
      }
      sessionStorage.setItem('auth401', String(n + 1));
      // return_to must be a relative path: the backend sanitizes it with
      // SanitizeRedirect, which rejects absolute URLs and falls back to "/".
      const returnTo = window.location.pathname + window.location.search;
      window.location.assign(`${apiBase()}/auth/login?return_to=${encodeURIComponent(returnTo)}`);
    }
  }
  // Any non-401 response means the session worked — reset the 401 streak so
  // two unrelated expiries in one tab session cannot trip the loop guard.
  if (res.status !== 401 && typeof sessionStorage !== 'undefined')
    sessionStorage.removeItem('auth401');
  if (!res.ok) {
    let msg = `${res.status} ${res.statusText}`;
    try {
      const body = await res.json();
      if (body && body.error) msg = body.error;
    } catch {
      /* keep default */
    }
    throw new ApiError(res.status, msg);
  }
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

// ---------- documents ----------

export interface ListDocumentsParams {
  folderId?: number | 'unfiled';
  tagId?: number;
  q?: string;
}

export function listDocuments(params: ListDocumentsParams = {}): Promise<DocumentDto[]> {
  const usp = new URLSearchParams();
  if (params.folderId !== undefined) usp.set('folderId', String(params.folderId));
  if (params.tagId !== undefined) usp.set('tagId', String(params.tagId));
  if (params.q) usp.set('q', params.q);
  const qs = usp.toString();
  return request<DocumentDto[]>(`/api/documents${qs ? `?${qs}` : ''}`);
}

export const getDocument = (id: number): Promise<DocumentDto> =>
  request<DocumentDto>(`/api/documents/${id}`);

// ---------- search / page text / thumbnails ----------

export interface SearchHit {
  kind: 'document' | 'page' | 'annotation';
  docId: number;
  title: string;
  page?: number;
  opId?: string;
  snippet: string;
}

export const search = (q: string): Promise<{ hits: SearchHit[] }> =>
  request(`/api/search?q=${encodeURIComponent(q)}`);

export interface PageText {
  page: number;
  text: string;
  scanned?: boolean;
}

export const saveDocText = (id: number, pages: PageText[]): Promise<{ saved: number }> =>
  request(`/api/documents/${id}/text`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ pages })
  });

export const uploadThumb = (id: number, blob: Blob): Promise<void> =>
  request(`/api/documents/${id}/thumb`, { method: 'POST', body: blob });

// ---------- user preferences (cross-device pen/UI settings) ----------

export const getPreferences = (): Promise<{ data: unknown }> => request('/api/preferences');

export const savePreferences = (data: unknown): Promise<unknown> =>
  request('/api/preferences', {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ data }),
    // Background save: never reload the page on 401 (see saveDocPosition).
    noRedirect: true
  });

// ---------- reading position (cross-device scroll state) ----------

export interface DocPosition {
  docId: number;
  scrollTop: number;
  scrollLeft: number;
  zoom: number;
  updatedAt: string;
}

export const getDocPosition = (id: number): Promise<DocPosition> =>
  request<DocPosition>(`/api/documents/${id}/position`);

export function saveDocPosition(
  id: number,
  pos: { scrollTop: number; scrollLeft: number; zoom: number },
  opts: { keepalive?: boolean } = {}
): Promise<DocPosition> {
  return request<DocPosition>(`/api/documents/${id}/position`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(pos),
    keepalive: opts.keepalive,
    // Background save: a 401 must never reload the page mid-read. The sync
    // status pill shows the session state; user actions still redirect.
    noRedirect: true
  });
}

export function uploadDocument(
  file: File,
  opts: { title?: string; folderId?: number | null; tagIds?: number[] } = {}
): Promise<DocumentDto> {
  const fd = new FormData();
  fd.append('file', file);
  if (opts.title) fd.append('title', opts.title);
  if (opts.folderId != null) fd.append('folderId', String(opts.folderId));
  if (opts.tagIds && opts.tagIds.length) fd.append('tagIds', opts.tagIds.join(','));
  return request<DocumentDto>('/api/documents', { method: 'POST', body: fd });
}

export function updateDocument(
  id: number,
  patch: { title?: string; folderId?: number | null }
): Promise<DocumentDto> {
  return request<DocumentDto>(`/api/documents/${id}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(patch)
  });
}

export const deleteDocument = (id: number): Promise<{ deleted: number }> =>
  request(`/api/documents/${id}`, { method: 'DELETE' });

export const attachTag = (docId: number, tagId: number): Promise<DocumentDto> =>
  request<DocumentDto>(`/api/documents/${docId}/tags/${tagId}`, { method: 'POST' });

export const detachTag = (docId: number, tagId: number): Promise<DocumentDto> =>
  request<DocumentDto>(`/api/documents/${docId}/tags/${tagId}`, { method: 'DELETE' });

export const listAnnotations = (docId: number): Promise<AnnotationOp[]> =>
  request<AnnotationOp[]>(`/api/documents/${docId}/annotations`, { noRedirect: true });

/** Bulk upsert (REST fallback when the WebSocket is unavailable). */
export const upsertAnnotations = (docId: number, ops: AnnotationOp[]): Promise<AnnotationOp[]> =>
  request<AnnotationOp[]>(`/api/documents/${docId}/annotations`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(ops),
    noRedirect: true
  });

export const deleteAnnotation = (docId: number, id: string): Promise<void> =>
  request<void>(`/api/documents/${docId}/annotations/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    noRedirect: true
  });

/** Direct URL of the stored PDF (for pdf.js). */
export const fileUrl = (id: number): string => `${apiBase()}/api/files/${id}`;

// ---------- folders ----------

export const listFolders = (): Promise<Folder[]> => request<Folder[]>('/api/folders');

export function createFolder(name: string, parentId?: number | null): Promise<Folder> {
  return request<Folder>('/api/folders', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name, parentId: parentId ?? null })
  });
}

export function updateFolder(
  id: number,
  patch: { name?: string; parentId?: number | null }
): Promise<Folder> {
  return request<Folder>(`/api/folders/${id}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(patch)
  });
}

export const deleteFolder = (id: number): Promise<{ deleted: number }> =>
  request(`/api/folders/${id}`, { method: 'DELETE' });

// ---------- tags ----------

export const listTags = (): Promise<Tag[]> => request<Tag[]>('/api/tags');

export function createTag(name: string, color = '#f59e0b'): Promise<Tag> {
  return request<Tag>('/api/tags', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name, color })
  });
}

export function updateTag(id: number, patch: { name?: string; color?: string }): Promise<Tag> {
  return request<Tag>(`/api/tags/${id}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(patch)
  });
}

export const deleteTag = (id: number): Promise<{ deleted: number }> =>
  request(`/api/tags/${id}`, { method: 'DELETE' });
