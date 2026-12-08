import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const page = (name: string) => fileURLToPath(new URL(name, import.meta.url));

export default defineConfig({
  build: {
    rollupOptions: {
      // Two pages: the app and the GPU self-test.
      input: { main: page('index.html'), selftest: page('selftest.html') },
    },
  },
  test: {
    // Unit tests only; the browser tests in e2e/ run under Playwright.
    include: ['tests/**/*.test.ts'],
  },
});
