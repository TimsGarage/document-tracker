import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

// Standalone vitest config (no sveltekit plugin) so unit tests run fast in node.
export default defineConfig({
  resolve: {
    alias: {
      $lib: fileURLToPath(new URL('./src/lib', import.meta.url))
    }
  },
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node'
  }
});
