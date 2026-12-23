import { defineConfig } from '@playwright/test'

const port = 4175

// The main flows in a real Chrome, against the production build.
export default defineConfig({
  testDir: 'tests/browser',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: `http://localhost:${port}/app/`,
    channel: 'chrome',
    // Wide enough that the tables draw all their columns.
    viewport: { width: 2600, height: 1000 },
    locale: 'en-US',
    timezoneId: 'America/New_York',
    trace: 'retain-on-failure'
  },
  webServer: {
    command: `npx vite build --base /app/ --outDir node_modules/.cache/browser-tests --emptyOutDir && npx vite preview --base /app/ --outDir node_modules/.cache/browser-tests --port ${port} --strictPort`,
    url: `http://localhost:${port}/app/`,
    timeout: 120_000
  }
})
