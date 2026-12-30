import { prefs } from '$lib/prefs.svelte';
import type { EditorStore } from './store.svelte';

/**
 * Adopt the server-persisted editor prefs (active tool + colors) into the
 * store. Lives outside store.svelte.ts on purpose: that module must stay
 * importable in plain vitest (no Svelte compiler), and a top-level prefs
 * import there would execute $state runes at module load.
 * Called once prefs have loaded; values are validated on the prefs side.
 */

let applied = false;

/** True once the server prefs have been applied to a store — the toolbar's
 *  write-back effect must not persist anything before this, or it would
 *  clobber the freshly loaded server values with the store defaults. */
export function editorPrefsApplied(): boolean {
  return applied;
}

export function applyEditorPrefs(store: EditorStore): void {
  store.tool = prefs.editor.tool;
  store.hlColor = prefs.editor.hlColor;
  store.textColor = prefs.editor.textColor;
  applied = true;
}
