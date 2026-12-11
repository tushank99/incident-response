import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './scenarios',
  outputDir: './artifacts',
  timeout: 90_000,
  retries: 0,
  workers: 1,
  use: {
    baseURL: process.env.FRONTEND_URL ?? 'http://localhost:4010',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  reporter: [['list'], ['./reports/reporter.ts']],
});
