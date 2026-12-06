import { defineConfig, devices } from '@playwright/test';

/**
 * Runs the API and the site (Vite) against the database prepared by seed.ts.
 * The environment needs DATABASE_URL and the ROOT_ADMIN_* settings.
 */
const env = {
  ...process.env,
  NODE_ENV: 'development',
  PUBLIC_URL: 'http://localhost:5173',
  MAIL_PROVIDER: 'smtp',
} as Record<string, string>;

export default defineConfig({
  testDir: './tests',
  fullyParallel: false,
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  reporter: [['list']],
  timeout: 60_000,
  expect: { timeout: 10_000 },
  use: {
    baseURL: 'http://localhost:5173',
    locale: 'es-ES',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'mobile', use: { ...devices['Pixel 7'] } },
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
  ],
  webServer: [
    {
      command: 'npm run start --workspace @veweb/api',
      cwd: '..',
      url: 'http://localhost:3000/health',
      env,
      reuseExistingServer: !process.env.CI,
      timeout: 60_000,
    },
    {
      command: 'npm run dev --workspace @veweb/web -- --strictPort',
      cwd: '..',
      url: 'http://localhost:5173',
      env,
      reuseExistingServer: !process.env.CI,
      timeout: 60_000,
    },
  ],
});
