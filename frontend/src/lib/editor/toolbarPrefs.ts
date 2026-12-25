import { prefs, scheduleSavePrefs } from '$lib/prefs.svelte';
import type { EditorStore } from './store.svelte';

/** Restore the toolbar position cached locally or saved for this user. */
export function loadToolbarPos(store: EditorStore): void {
  const saved = prefs.toolbar;
  store.tbMode = saved.mode;
  store.tbX = saved.x;
  store.tbY = saved.y;
}

/** Save the toolbar position locally and in the user's server preferences. */
export function persistToolbarPos(store: EditorStore): void {
  prefs.toolbar = { mode: store.tbMode, x: store.tbX, y: store.tbY };
  try {
    localStorage.setItem('documentos.toolbar', JSON.stringify(prefs.toolbar));
  } catch {
    /* private mode */
  }
  scheduleSavePrefs();
}
