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
let lastSaved = '';

/** Fetch saved prefs once at app start; falls back to defaults. */
export async function loadPrefs(): Promise<void> {
  if (loaded) return;
  loaded = true;
  // if the user changed settings while the fetch was in flight, don't clobber them
  const before = JSON.stringify(prefs.pen);
  try {
    const res = await api.getPreferences();
    const pen = (res.data as Partial<UserPrefs> | null)?.pen;
    if (pen && JSON.stringify(prefs.pen) === before) {
      prefs.pen = { ...defaultPrefs().pen, ...pen };
    }
  } catch {
    /* keep defaults */
  }
  // remember what the server already has so loading doesn't trigger a save
  lastSaved = JSON.stringify({ pen: prefs.pen });
}

/** Debounced save after a settings change; no-ops when nothing changed. */
export function scheduleSavePrefs(): void {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const data = { pen: prefs.pen };
    const json = JSON.stringify(data);
    if (json === lastSaved) return;
    // only mark as saved on success, so a failed PUT is retried on next change
    void api.savePreferences(data).then(() => {
      lastSaved = json;
    }).catch(() => {});
  }, 800);
}
