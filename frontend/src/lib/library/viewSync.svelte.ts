import { tick } from 'svelte';
import { loadPrefs } from '$lib/prefs.svelte';
import { saveLibraryUrl, loadViewScroll, saveViewScroll, viewKey } from './returnState';
import type { LibraryStore } from './store.svelte';

/**
 * Owns the library page's view-state plumbing, extracted from +page.svelte:
 *  - URL <-> state mirroring (browser back/forward, deep links, and the
 *    per-session return URL the editor's back button uses)
 *  - per-session scroll memory for each view (folder/tag/search)
 *  - the mount init sequence (prefs -> data -> scroll restore)
 *
 * Create once from the page component's script body: the $effect below
 * attaches to the component because creation happens during its
 * initialization.
 */
export function createViewSync(store: LibraryStore) {
  // ---------- URL <-> state ----------
  let restoring = false;
  let prevNav = { folder: null as number | 'unfiled' | null, tag: null as number | null };

  function stateToUrl(): string {
    const usp = new URLSearchParams();
    if (store.selFolder !== null) usp.set('folder', String(store.selFolder));
    if (store.selTag !== null) usp.set('tag', String(store.selTag));
    if (store.q.trim()) usp.set('q', store.q.trim());
    const qs = usp.toString();
    return qs ? `/?${qs}` : '/';
  }

  function urlToState(): void {
    const usp = new URL(window.location.href).searchParams;
    const f = usp.get('folder');
    store.selFolder = f === null ? null : f === 'unfiled' ? 'unfiled' : Number(f) || null;
    const t = usp.get('tag');
    store.selTag = t === null ? null : Number(t) || null;
    store.q = usp.get('q') ?? '';
  }

  // Parse the URL synchronously at init — BEFORE any $effect can run.
  // Invariant: the mirror effect below must never observe the default root
  // state while the address bar carries ?folder=…/ ?tag=…/ ?q=…, otherwise
  // it replaceState's the URL to '/' and strips the deep link. $effect
  // executes before onMount on first mount, so onMount must not parse.
  if (typeof window !== 'undefined') {
    urlToState();
    prevNav = { folder: store.selFolder, tag: store.selTag };
  }

  // User-driven state changes -> history entry. Folder/tag jumps push (back
  // button steps out of the folder); search text replaces (no per-keystroke
  // history spam). The URL is also remembered per session so the editor's
  // back button returns to this exact view after a PDF.
  $effect(() => {
    const f = store.selFolder;
    const t = store.selTag;
    void store.q;
    if (restoring) {
      prevNav = { folder: f, tag: t };
      return;
    }
    const url = stateToUrl();
    saveLibraryUrl(url);
    if (url === window.location.pathname + window.location.search) return;
    const navChanged = f !== prevNav.folder || t !== prevNav.tag;
    history[navChanged ? 'pushState' : 'replaceState'](null, '', url);
    prevNav = { folder: f, tag: t };
  });

  function onPop(): void {
    restoring = true;
    urlToState();
    restoring = false;
  }

  // ---------- per-session scroll memory ----------
  // The scroll offset of each view is saved while scrolling and restored
  // when returning from a PDF — client-side only, dies with the tab session.
  const ui = $state<{ docArea: HTMLElement | undefined }>({ docArea: undefined });
  let scrollRaf = false;

  const currentViewKey = (): string => viewKey(store.selFolder, store.selTag, store.q);

  function onDocScroll(): void {
    if (scrollRaf) return;
    scrollRaf = true;
    requestAnimationFrame(() => {
      scrollRaf = false;
      if (ui.docArea) saveViewScroll(currentViewKey(), ui.docArea.scrollTop);
    });
  }

  // ---------- mount ----------
  async function init(): Promise<void> {
    // server-persisted sort + layout first, so the first paint is already
    // sorted the way the user left it (cross-session, cross-device)
    await loadPrefs();
    store.applyPrefs();
    await store.refreshAll();
    // returning from a PDF (or a reload): restore this view's scroll offset
    await tick();
    if (ui.docArea) ui.docArea.scrollTop = loadViewScroll(currentViewKey());
  }

  /** Attach the popstate listener and start init; returns the cleanup. */
  function mount(): () => void {
    window.addEventListener('popstate', onPop);
    void init();
    return () => window.removeEventListener('popstate', onPop);
  }

  return { ui, onDocScroll, mount };
}
