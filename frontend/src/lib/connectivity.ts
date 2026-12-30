// Connectivity handler — detects online/offline transitions and flushes
// pending ops when connectivity returns. iOS Safari has limited Background
// Sync API support, so the client-side flush is the primary mechanism;
// the SW sync event is a best-effort backup.

import { getPendingOps, clearPendingOp, isOnline } from './offline/store';
import { apiBase } from './api';

type ConnectivityListener = (online: boolean) => void;
const listeners: Set<ConnectivityListener> = new Set();

export function onConnectivityChange(fn: ConnectivityListener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function notify(online: boolean): void {
  for (const fn of listeners) fn(online);
}

let flushing = false;

/** Flush all pending ops to the backend. Called when connectivity returns
 *  and periodically while online. Safe to call concurrently — guarded. */
export async function flushPendingOps(): Promise<{ flushed: number; failed: number }> {
  if (flushing || !isOnline()) return { flushed: 0, failed: 0 };
  flushing = true;
  let flushed = 0;
  let failed = 0;
  try {
    const pending = await getPendingOps();
    // Group by URL+method to batch annotation upserts
    for (const entry of pending) {
      if (!entry.id) continue;
      try {
        const headers: Record<string, string> = { ...entry.headers };
        // Attach fresh CSRF token for mutations
        if (entry.method !== 'GET' && entry.method !== 'HEAD') {
          const csrf = getCsrfToken();
          if (csrf) headers['X-CSRF-Token'] = csrf;
        }
        const res = await fetch(entry.url, {
          method: entry.method,
          headers,
          body: entry.body,
          credentials: 'include',
        });
        if (res.ok || res.status === 404) {
          // 404 on delete = already gone, consider it flushed
          await clearPendingOp(entry.id);
          flushed++;
        } else if (res.status === 401) {
          // Session expired — stop flushing, auth flow will handle re-login
          break;
        } else {
          failed++;
        }
      } catch {
        failed++;
      }
    }
  } finally {
    flushing = false;
  }
  return { flushed, failed };
}

// CSRF token provider — set by auth module to avoid circular imports
let getCsrfToken: () => string = () => '';
export function setFlushCsrfProvider(fn: () => string): void {
  getCsrfToken = fn;
}

let initialized = false;

/** Start listening for connectivity changes. Call once at app start. */
export function initConnectivity(): void {
  if (initialized || typeof window === 'undefined') return;
  initialized = true;

  window.addEventListener('online', () => {
    notify(true);
    void flushPendingOps();
  });

  window.addEventListener('offline', () => {
    notify(false);
  });

  // Also flush on visibility change (iPad returns from background)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && isOnline()) {
      void flushPendingOps();
    }
  });

  // Periodic flush while online (every 30s) as a safety net
  setInterval(() => {
    if (isOnline()) void flushPendingOps();
  }, 30_000);
}
