<script lang="ts">
  import '../app.css';
  import type { Snippet } from 'svelte';
  import { page } from '$app/state';
  import { onMount } from 'svelte';
  import { auth } from '$lib/auth.svelte';
  import { loadPrefs, flushPrefs, prefs, applyTheme, cachedTheme } from '$lib/prefs.svelte';

  let { children }: { children: Snippet } = $props();

  // Load the backend session once, then guard: anonymous users are sent into
  // the backend login flow (backend -> Tapu -> back to /auth/callback).
  onMount(() => {
    void auth.init();
    void loadPrefs();
    applyTheme(cachedTheme()); // instant, pre-fetch; loadPrefs refines it
    window.addEventListener('pagehide', flushPrefs);
    return () => window.removeEventListener('pagehide', flushPrefs);
  });

  // Keep <html data-theme> in sync with the reactive pref (toggle + server load)
  $effect(() => {
    applyTheme(prefs.theme);
  });

  $effect(() => {
    if (auth.loading) return;
    if (!auth.authenticated) {
      // relative path only — the SDK/backend reject absolute URLs as return_to
      auth.login(page.url.pathname + page.url.search);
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
      <p>Redirecting to sign-in…</p>
      <button onclick={() => auth.login(page.url.pathname + page.url.search)}>Sign in</button>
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
