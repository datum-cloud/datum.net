import { generateKeyPairSync } from 'node:crypto';
import { defineConfig, devices } from '@playwright/test';

// The Feedback, Roadmap and Releases pages with FEEDBACK_SERVICE_ENABLED on. The dev
// server reads a stand-in for the feedback service (mockService.mjs) and the specs
// stand in for the cloud portal, so nothing here reaches a real service.
const PORT = 4322;
const baseURL = `http://localhost:${PORT}`;

// The server signs its token request, so it needs a real key; this one lives only as
// long as the run.
const { privateKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' },
});

export default defineConfig({
  testDir: './tests/e2e-feedback',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: process.env.CI ? 1 : undefined,
  reporter: 'html',
  use: {
    baseURL,
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
  webServer: {
    // --ignore-lock: run next to a dev server that is already open.
    command: `pnpm exec astro dev --port ${PORT} --ignore-lock`,
    url: `${baseURL}/feedback`,
    reuseExistingServer: false,
    env: {
      NODE_OPTIONS: '--import ./tests/e2e-feedback/mockService.mjs',
      FEEDBACK_SERVICE_ENABLED: 'true',
      FEEDBACK_EMAIL_UPDATES_ENABLED: 'true',
      PUBLIC_CLOUD_PORTAL_URL: 'https://portal.invalid/',
      NEWSLETTER_SA_CREDENTIALS: JSON.stringify({
        client_id: 'e2e',
        private_key_id: 'e2e',
        private_key: privateKey,
        token_uri: 'https://feedback.invalid/token',
        api_endpoint: 'https://feedback.invalid',
      }),
    },
  },
});
