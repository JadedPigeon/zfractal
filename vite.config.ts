import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const page = (name: string) => fileURLToPath(new URL(name, import.meta.url));

// `vite build --mode pages` (npm run build:pages) builds for GitHub Pages,
// where the site lives under /zfractal/. Everything else (dev server, tests,
// the plain build) stays at /.
export default defineConfig(({ mode }) => ({
  base: mode === 'pages' ? '/zfractal/' : '/',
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
}));
