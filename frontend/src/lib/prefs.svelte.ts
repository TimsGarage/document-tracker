import * as api from '$lib/api-offline';
import type { PenTip } from '$lib/editor/smoothing';

/** Customizable pen settings (stored per user on the server, cross-device). */
export interface PenPrefs {
  width: number; // base width in PDF points
  color: string;
  smoothing: number; // 0 = off, 1 = max
  pressure: boolean; // Apple Pencil pressure -> width
  taper: boolean; // soft endings
  tip: PenTip; // fountain / ballpoint / brush width character
}

export type Theme = 'dark' | 'light';

export interface ToolbarPrefs {
  mode: 'top' | 'left' | 'bottom' | 'custom';
  x: number;
  y: number;
}

/** Library sort + layout — persisted server-side (cross-session, cross-device)
 *  inside the same preferences blob as pen/toolbar settings. */
export interface LibraryPrefs {
  sort: 'recent' | 'title';
  view: 'grid' | 'list';
}

/** Active editor tool + per-tool colors — persisted server-side per user. */
export interface EditorPrefs {
  tool: 'select' | 'pen' | 'highlight' | 'text' | 'eraser';
  hlColor: string;
  textColor: string;
}

export interface UserPrefs {
  pen: PenPrefs;
  theme: Theme;
  /** Eraser radius in PDF points (hit tolerance). */
  eraserSize: number;
  toolbar: ToolbarPrefs;
  library: LibraryPrefs;
  editor: EditorPrefs;
}

export const defaultPrefs = (): UserPrefs => ({
  pen: {
    width: 1,
    color: '#8b25eb',
    smoothing: 0.5,
    pressure: true,
    taper: true,
    tip: 'ballpoint'
  },
  theme: 'dark',
  eraserSize: 6,
  toolbar: { mode: 'top', x: 0, y: 0 },
  library: { sort: 'recent', view: 'grid' },
  editor: { tool: 'pen', hlColor: '#946ff7cc', textColor: '#111827' }
});

// Declared BEFORE prefs: the prefs initializer calls cachedTheme(), which
// reads this const — referencing it earlier would hit the temporal dead zone
// (the try/catch in cachedTheme would swallow the ReferenceError and always
// return 'dark', stomping the cached theme on every reload).
const THEME_CACHE_KEY = 'documentos.theme';

/** Theme cached in localStorage — applied by an inline script in app.html
 *  before first paint so a light-theme user never sees a dark flash. */
export function cachedTheme(): Theme {
  try {
    const t = localStorage.getItem(THEME_CACHE_KEY);
    if (t === 'light' || t === 'dark') return t;
  } catch {
    /* private mode */
  }
  return 'dark';
}

function cachedToolbar(): ToolbarPrefs {
  try {
    const saved = JSON.parse(localStorage.getItem('documentos.toolbar') ?? 'null');
    if (
      saved &&
      (saved.mode === 'top' ||
        saved.mode === 'left' ||
        saved.mode === 'bottom' ||
        saved.mode === 'custom')
    ) {
      return {
        mode: saved.mode,
        x: typeof saved.x === 'number' && Number.isFinite(saved.x) ? saved.x : 0,
        y: typeof saved.y === 'number' && Number.isFinite(saved.y) ? saved.y : 0
      };
    }
  } catch {
    /* private mode */
  }
  return { mode: 'top', x: 0, y: 0 };
}

export const prefs = $state<UserPrefs>({
  ...defaultPrefs(),
  theme: cachedTheme(),
  toolbar: cachedToolbar()
});

let loadPromise: Promise<void> | null = null;
let saveTimer: ReturnType<typeof setTimeout> | undefined;
let lastSaved = '';

/** Apply a theme to <html> and mirror it to localStorage for next load. */
export function applyTheme(t: Theme): void {
  if (typeof document !== 'undefined') {
    document.documentElement.dataset.theme = t;
  }
  try {
    localStorage.setItem(THEME_CACHE_KEY, t);
  } catch {
    /* private mode */
  }
}

/** Toggle between dark and light; persists via the normal prefs save. */
export function toggleTheme(): void {
  prefs.theme = prefs.theme === 'dark' ? 'light' : 'dark';
  applyTheme(prefs.theme);
  scheduleSavePrefs();
}

function serialize(): string {
  return JSON.stringify({
    pen: prefs.pen,
    theme: prefs.theme,
    eraserSize: prefs.eraserSize,
    toolbar: prefs.toolbar,
    library: prefs.library,
    editor: prefs.editor
  });
}

/** Fetch saved prefs once at app start; falls back to defaults. */
export function loadPrefs(): Promise<void> {
  if (!loadPromise) loadPromise = fetchPrefs();
  return loadPromise;
}

async function fetchPrefs(): Promise<void> {
  // if the user changed settings while the fetch was in flight, don't clobber them
  const beforePen = JSON.stringify(prefs.pen);
  const beforeTheme = prefs.theme;
  const beforeEraser = prefs.eraserSize;
  const beforeToolbar = JSON.stringify(prefs.toolbar);
  const beforeLibrary = JSON.stringify(prefs.library);
  const beforeEditor = JSON.stringify(prefs.editor);
  let serverHadTheme = false;
  let serverHadToolbar = false;
  let serverHadLibrary = false;
  let serverHadEditor = false;
  try {
    const res = await api.getPreferences();
    const data = (res.data as Partial<UserPrefs> | null) ?? {};
    const pen = data.pen;
    if (pen && typeof pen === 'object' && JSON.stringify(prefs.pen) === beforePen) {
      // validate types before merging (server stores arbitrary JSON)
      const clean: PenPrefs = { ...defaultPrefs().pen };
      if (typeof pen.width === 'number') clean.width = Math.min(6, Math.max(0.3, pen.width));
      if (typeof pen.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(pen.color))
        clean.color = pen.color;
      if (typeof pen.smoothing === 'number')
        clean.smoothing = Math.min(1, Math.max(0, pen.smoothing));
      if (typeof pen.pressure === 'boolean') clean.pressure = pen.pressure;
      if (typeof pen.taper === 'boolean') clean.taper = pen.taper;
      if (pen.tip === 'fountain' || pen.tip === 'ballpoint' || pen.tip === 'brush')
        clean.tip = pen.tip;
      prefs.pen = clean;
    }
    if (typeof data.eraserSize === 'number' && prefs.eraserSize === beforeEraser) {
      prefs.eraserSize = Math.min(48, Math.max(2, data.eraserSize));
    }
    if ((data.theme === 'light' || data.theme === 'dark') && prefs.theme === beforeTheme) {
      prefs.theme = data.theme;
      serverHadTheme = true;
    }
    // else: server has no theme saved (legacy prefs) — keep the localStorage-
    // cached choice instead of stomping it with the default.
    const toolbar = data.toolbar;
    if (toolbar && typeof toolbar === 'object' && JSON.stringify(prefs.toolbar) === beforeToolbar) {
      const mode = toolbar.mode;
      if (mode === 'top' || mode === 'left' || mode === 'bottom' || mode === 'custom') {
        prefs.toolbar = {
          mode,
          x: typeof toolbar.x === 'number' && Number.isFinite(toolbar.x) ? toolbar.x : 0,
          y: typeof toolbar.y === 'number' && Number.isFinite(toolbar.y) ? toolbar.y : 0
        };
        serverHadToolbar = true;
      }
    }
    // library sort + layout (validated; server stores arbitrary JSON)
    const lib = (data as Partial<UserPrefs> | null)?.library;
    if (lib && typeof lib === 'object' && JSON.stringify(prefs.library) === beforeLibrary) {
      prefs.library = {
        sort: lib.sort === 'title' ? 'title' : 'recent',
        view: lib.view === 'list' ? 'list' : 'grid'
      };
      serverHadLibrary = true;
    }
    // active editor tool + colors (validated; server stores arbitrary JSON)
    const ed = (data as Partial<UserPrefs> | null)?.editor;
    if (ed && typeof ed === 'object' && JSON.stringify(prefs.editor) === beforeEditor) {
      const tool = ed.tool;
      prefs.editor = {
        tool:
          tool === 'select' ||
          tool === 'pen' ||
          tool === 'highlight' ||
          tool === 'text' ||
          tool === 'eraser'
            ? tool
            : 'pen',
        hlColor:
          typeof ed.hlColor === 'string' && /^#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/.test(ed.hlColor)
            ? ed.hlColor
            : defaultPrefs().editor.hlColor,
        textColor:
          typeof ed.textColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(ed.textColor)
            ? ed.textColor
            : defaultPrefs().editor.textColor
      };
      serverHadEditor = true;
    }
  } catch {
    /* keep defaults */
  }
  applyTheme(prefs.theme);
  // Remember what the server already has so loading doesn't trigger a save.
  // If any legacy setting is missing, leave lastSaved empty so the cached
  // choice is pushed up on the first flush (cross-device propagation).
  lastSaved =
    serverHadTheme && serverHadToolbar && serverHadLibrary && serverHadEditor ? serialize() : '';
}

/** Debounced save after a settings change; no-ops when nothing changed. */
export function scheduleSavePrefs(): void {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => flushPrefs(), 800);
}

/** Save immediately if there are unsaved changes (used on pagehide). */
export function flushPrefs(): void {
  clearTimeout(saveTimer);
  const json = serialize();
  if (json === lastSaved) return;
  void api
    .savePreferences(JSON.parse(json))
    .then(() => {
      lastSaved = json;
    })
    .catch(() => {});
}
