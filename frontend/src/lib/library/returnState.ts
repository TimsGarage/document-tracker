// Per-session library return state (client-side only, sessionStorage):
// - the library URL (folder/tag/search query) so leaving a PDF returns to the
//   folder the user was in instead of the top level
// - the scroll offset of each folder view, restored when coming back
// Cleared when the tab session ends — intentionally NOT cross-session.

const URL_KEY = 'documentos.library.returnUrl';
const SCROLL_KEY = 'documentos.library.scroll';

function store(): Storage | null {
  try {
    return typeof sessionStorage !== 'undefined' ? sessionStorage : null;
  } catch {
    return null; // private mode etc.
  }
}

/** Reads/writes are guarded individually: Safari private mode lets you
 *  acquire sessionStorage but throws on every method call. */
function readRaw(key: string): string | null {
  try {
    return store()?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

function writeRaw(key: string, value: string): void {
  try {
    store()?.setItem(key, value);
  } catch {
    /* private mode / quota — session memory just won't persist */
  }
}

/** Remember the library URL to return to when leaving a PDF. */
export function saveLibraryUrl(url: string): void {
  writeRaw(URL_KEY, url);
}

/** Validate a candidate library return URL: same-origin absolute paths only
 *  (no protocol-relative //host URLs) so this can't be abused as an open
 *  redirect. Returns null when invalid. */
export function sanitizeLibraryUrl(url: string | null): string | null {
  if (!url || !url.startsWith('/') || url.startsWith('//')) return null;
  return url;
}

/** The stored library URL, or null. */
export function loadLibraryUrl(): string | null {
  return sanitizeLibraryUrl(readRaw(URL_KEY));
}

/** The library URL currently in the address bar (the library mirrors its
 *  folder/tag/search state into the query string). */
export function currentLibraryPath(): string {
  try {
    return typeof location !== 'undefined' ? location.pathname + location.search : '/';
  } catch {
    return '/';
  }
}

/** Editor URL for a document that carries the return context in the
 *  navigation itself (`?from=`), so going back works even when the library
 *  page was loaded from an older cached bundle than the editor — stored
 *  session state alone could not guarantee that. */
export function editorUrl(docId: number, page?: number): string {
  const params = new URLSearchParams();
  params.set('from', currentLibraryPath());
  if (page && page > 0) params.set('page', String(page));
  return `/editor/${docId}?${params.toString()}`;
}

/** Stable key for a library view (folder / tag / search combination). */
export function viewKey(folder: number | 'unfiled' | null, tag: number | null, q: string): string {
  const f = folder === null ? 'root' : String(folder);
  const t = tag === null ? '-' : String(tag);
  return `${f}|${t}|${q.trim()}`;
}

/** Remember the scroll offset of a library view. */
export function saveViewScroll(key: string, top: number): void {
  try {
    const all = JSON.parse(readRaw(SCROLL_KEY) ?? '{}') as Record<string, number>;
    all[key] = Math.max(0, Math.round(top));
    writeRaw(SCROLL_KEY, JSON.stringify(all));
  } catch {
    /* ignore corrupt state */
  }
}

/** The remembered scroll offset of a library view (0 when unknown). */
export function loadViewScroll(key: string): number {
  try {
    const all = JSON.parse(readRaw(SCROLL_KEY) ?? '{}') as Record<string, number>;
    const top = all[key];
    return typeof top === 'number' && Number.isFinite(top) ? Math.max(0, top) : 0;
  } catch {
    return 0;
  }
}
