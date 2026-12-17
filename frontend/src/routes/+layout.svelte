<script lang="ts">
  import '../app.css';
  import type { Snippet } from 'svelte';
  import { page } from '$app/state';
  import { onMount } from 'svelte';
  import { auth } from '$lib/auth.svelte';
  import { loadPrefs } from '$lib/prefs.svelte';

  let { children }: { children: Snippet } = $props();

  // Load the backend session once, then guard: anonymous users are sent into
  // the backend login flow (backend -> Tapu -> back to /auth/callback).
  onMount(() => {
    void auth.init();
    void loadPrefs();
  });

  $effect(() => {
    if (auth.loading) return;
    if (!auth.authenticated) {
      auth.login(page.url.href);
    }
  });
</script>

{#if auth.loading || !auth.authenticated}
  <div class="gate">
    {#if auth.error}<p class="error">{auth.error}</p>{/if}
    <p>Redirecting to sign-in…</p>
    <button onclick={() => auth.login(page.url.href)}>Sign in</button>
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
  .error {
    color: #ef4444;
  }
</style>
