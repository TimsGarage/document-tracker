import { TapuBackendAuth } from '@timsgarage/svelte-auth/backend';
import type { TapuUser } from '@timsgarage/svelte-auth';
import { apiBase, setRequestCsrfProvider } from './api';
import { cacheSession, getCachedSession, clearCachedSession } from './offline/store';

/**
 * Shared auth state for the confidential backend-for-frontend flow.
 *
 * Offline support: after a successful login, the session (user + CSRF token)
 * is cached in IndexedDB with an expiry. When the network is unavailable,
 * the cached session is used so the app can boot and function offline.
 * The HttpOnly cookie still governs actual API access — cached session is
 * only for UI gating and CSRF token retrieval while offline.
 */
class AuthState {
  private client = new TapuBackendAuth({ apiBaseUrl: apiBase() });

  user = $state<(TapuUser & Record<string, unknown>) | null>(null);
  loading = $state(true);
  error = $state('');
  initialized = false;
  private cachedCsrf = '';

  get authenticated(): boolean {
    return this.user !== null;
  }

  get username(): string {
    return this.user?.preferred_username || this.user?.sub || '';
  }

  /** Fetch the current session from the backend. Call once on app start.
   *  Falls back to cached session when offline. */
  async init(): Promise<void> {
    if (this.initialized) return;
    this.initialized = true;
    this.loading = true;
    try {
      // Keep the raw (unproxied) session object: `user` is a $state field, so
      // assigning wraps it in a deep reactive proxy, and proxies are NOT
      // structured-cloneable — putting one into IndexedDB throws
      // DataCloneError. Cache the raw object, then assign to state.
      const session = await this.client.getSession();
      const csrf = this.client.getCsrfToken();
      this.cachedCsrf = csrf;
      this.user = session;
      // Caching is best-effort: a cache failure must never be mistaken for an
      // auth failure (that combination caused an infinite login redirect loop).
      try {
        await cacheSession(session, csrf, Date.now() + 24 * 60 * 60 * 1000);
      } catch {
        /* offline cache unavailable — session still valid */
      }
    } catch (e) {
      // Network failed — try cached session
      const cached = await getCachedSession();
      if (cached) {
        this.user = cached.user as TapuUser & Record<string, unknown>;
        this.cachedCsrf = cached.csrfToken;
        this.error = '';
      } else {
        this.error = e instanceof Error ? e.message : 'Failed to load session';
        this.user = null;
      }
    } finally {
      this.loading = false;
    }
  }

  /** Redirect to the backend login (which redirects on to Tapu). */
  login(returnTo?: string): void {
    this.client.login(returnTo);
  }

  /** Log out via the backend (clears the HttpOnly session cookie + cache). */
  async logout(): Promise<void> {
    try {
      await this.client.logout();
    } catch (e) {
      this.error = e instanceof Error ? e.message : 'Logout failed';
    }
    this.user = null;
    this.cachedCsrf = '';
    await clearCachedSession();
  }

  /** CSRF token for mutation requests. Returns cached token when offline. */
  getCsrfToken(): string {
    const live = this.client.getCsrfToken();
    if (live) {
      this.cachedCsrf = live;
      return live;
    }
    return this.cachedCsrf;
  }
}

export const auth = new AuthState();

// api.ts attaches the CSRF token to mutation requests from here.
setRequestCsrfProvider(() => auth.getCsrfToken());
