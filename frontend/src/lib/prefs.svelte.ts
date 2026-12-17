import * as api from '$lib/api';

/** Customizable pen settings (stored per user on the server, cross-device). */
export interface PenPrefs {
  width: number; // base width in PDF points
  color: string;
  smoothing: number; // 0 = off, 1 = max
  pressure: boolean; // Apple Pencil pressure -> width
  taper: boolean; // soft endings
}

export interface UserPrefs {
  pen: PenPrefs;
}

export const defaultPrefs = (): UserPrefs => ({
  pen: { width: 1, color: '#8b25eb', smoothing: 0.5, pressure: true, taper: true }
});

export const prefs = $state<UserPrefs>(defaultPrefs());

let loaded = false;
let saveTimer: ReturnType<typeof setTimeout> | undefined;

/** Fetch saved prefs once at app start; falls back to defaults. */
export async function loadPrefs(): Promise<void> {
  if (loaded) return;
  loaded = true;
  try {
    const res = await api.getPreferences();
    const pen = (res.data as Partial<UserPrefs> | null)?.pen;
    if (pen) prefs.pen = { ...defaultPrefs().pen, ...pen };
  } catch {
    /* keep defaults */
  }
}

/** Debounced save after a settings change. */
export function scheduleSavePrefs(): void {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    void api.savePreferences({ pen: prefs.pen }).catch(() => {});
  }, 800);
}
