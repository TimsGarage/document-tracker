import { defineConfig } from 'vitest/config';

// Standalone vitest config (no sveltekit plugin) so unit tests run fast in node.
export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node'
  }
});
