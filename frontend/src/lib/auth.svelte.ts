import { TapuBackendAuth } from '@timsgarage/svelte-auth/backend';
import type { TapuUser } from '@timsgarage/svelte-auth';
import { apiBase, __setCsrfProvider } from './api';

/**
 * Shared auth state for the confidential backend-for-frontend flow.
 *
 * The browser never sees OAuth tokens: login is a full-page redirect to the
 * Go backend's /auth/login, which runs the OAuth2+PKCE exchange with Tapu
 * as a confidential client and sets an HttpOnly session cookie. API calls
 * go out with credentials: 'include' and mutations carry the CSRF token
 * served by /auth/me.
 */
class AuthState {
  private client = new TapuBackendAuth({ apiBaseUrl: apiBase() });

  user = $state<(TapuUser & Record<string, unknown>) | null>(null);
  loading = $state(true);
  error = $state('');
  initialized = false;

  get authenticated(): boolean {
    return this.user !== null;
  }

  get username(): string {
    return this.user?.preferred_username || this.user?.sub || '';
  }

  /** Fetch the current session from the backend. Call once on app start. */
  async init(): Promise<void> {
    if (this.initialized) return;
    this.initialized = true;
    this.loading = true;
    try {
      this.user = await this.client.getSession();
    } catch (e) {
      this.error = e instanceof Error ? e.message : 'Failed to load session';
      this.user = null;
    } finally {
      this.loading = false;
    }
  }

  /** Redirect to the backend login (which redirects on to Tapu). */
  login(returnTo?: string): void {
    this.client.login(returnTo);
  }

  /** Log out via the backend (clears the HttpOnly session cookie). */
  async logout(): Promise<void> {
    try {
      await this.client.logout();
    } catch (e) {
      this.error = e instanceof Error ? e.message : 'Logout failed';
    }
    this.user = null;
  }

  /** CSRF token for mutation requests (empty until the session is loaded). */
  getCsrfToken(): string {
    return this.client.getCsrfToken();
  }
}

export const auth = new AuthState();

// api.ts attaches the CSRF token to mutation requests from here.
__setCsrfProvider(() => auth.getCsrfToken());
