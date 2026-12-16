import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [sveltekit()],
  optimizeDeps: {
    // @timsgarage/svelte-auth ships raw .svelte.ts sources via the "svelte"
    // export condition. Vite's dep pre-bundler feeds that raw TS straight into
    // svelte's compileModule, which only parses JS, crashing `vite dev`.
    // Excluding it makes Vite serve it through the normal pipeline, where
    // esbuild strips the types before the svelte module compiler runs.
    exclude: ['@timsgarage/svelte-auth', '@timsgarage/svelte-auth/backend']
  },
  server: {
    port: 5173,
    proxy: {
      '/api': { target: 'http://localhost:8080', changeOrigin: true, ws: true },
      '/auth': { target: 'http://localhost:8080', changeOrigin: true }
    }
  }
});
