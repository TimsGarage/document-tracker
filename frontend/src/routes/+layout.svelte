<script lang="ts">
  import '../app.css';
  import type { Snippet } from 'svelte';
  import { page } from '$app/state';
  import { onMount } from 'svelte';
  import { auth } from '$lib/auth.svelte';
  import { loadPrefs, flushPrefs, prefs, applyTheme, cachedTheme } from '$lib/prefs.svelte';
  import { initConnectivity, setFlushCsrfProvider } from '$lib/connectivity';

  let { children }: { children: Snippet } = $props();

  // Wire CSRF token provider for background sync flushes
  setFlushCsrfProvider(() => auth.getCsrfToken());

  // Load the backend session once, then guard: anonymous users are sent into
  // the backend login flow (backend -> Tapu -> back to /auth/callback).
  onMount(() => {
    void auth.init();
    void loadPrefs();
    initConnectivity();
    applyTheme(cachedTheme()); // instant, pre-fetch; loadPrefs refines it
    window.addEventListener('pagehide', flushPrefs);
    return () => window.removeEventListener('pagehide', flushPrefs);
  });

  // Keep <html data-theme> in sync with the reactive pref (toggle + server load)
  $effect(() => {
    applyTheme(prefs.theme);
  });

  // Guard: auto-redirect to login at most once per page load. If the session
  // fetch keeps failing (or the IdP bounces us back), looping the redirect
  // would refresh the page forever — show the error + sign-in button instead.
  let loginRedirected = $state(false);

  $effect(() => {
    if (auth.loading) return;
    if (!auth.authenticated) {
      // Only redirect to login if we're online — offline with no cached
      // session means the user has never logged in on this device.
      if (navigator.onLine && !loginRedirected) {
        loginRedirected = true;
        auth.login(page.url.pathname + page.url.search);
      }
    }
  });
</script>

{#if auth.loading || !auth.authenticated}
  <div class="gate">
    <img src="/apple-touch-icon.png" alt="" class="logo" width="72" height="72" />
    <h1>Documentos</h1>
    {#if auth.loading}
      <span class="spinner" aria-label="loading"></span>
    {:else}
      {#if auth.error}<p class="error">{auth.error}</p>{/if}
      {#if navigator.onLine}
        {#if !loginRedirected}
          <p>Redirecting to sign-in…</p>
        {:else}
          <p>Sign-in didn't complete. Please try again.</p>
        {/if}
        <button onclick={() => auth.login(page.url.pathname + page.url.search)}>Sign in</button>
      {:else}
        <p class="error">You're offline and haven't signed in on this device yet.</p>
        <p>Connect to the internet and sign in first.</p>
      {/if}
    {/if}
  </div>
{:else}
  {@render children()}
{/if}

<style>
  .gate {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 12px;
    margin-top: 20vh;
    color: var(--text);
    font: inherit;
  }
  .gate .logo {
    border-radius: 22%;
  }
  .gate h1 {
    font-size: 20px;
    margin: 0;
  }
  .spinner {
    width: 22px;
    height: 22px;
    border: 3px solid var(--border);
    border-top-color: var(--accent);
    border-radius: 50%;
    animation: spin 0.8s linear infinite;
  }
  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }
  .error {
    color: #ef4444;
  }
</style>
