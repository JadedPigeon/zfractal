import { defineConfig, devices } from '@playwright/test';

// Browser tests (npm run test:e2e). They start their own dev server on
// port 5174 so they don't clash with one already running on 5173.
const PORT = 5174;

export default defineConfig({
  testDir: 'e2e',
  timeout: 120_000,
  reporter: 'list',
  use: {
    baseURL: `http://localhost:${PORT}`,
  },
  projects: [{ name: 'firefox', use: { ...devices['Desktop Firefox'] } }],
  webServer: {
    command: `npx vite --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: false,
  },
});
