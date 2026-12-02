import { defineConfig } from '@playwright/test';

// Explicit directories allow suites in the ignored per-run output directory.
if (!process.env.WHITEBOX_CASE_DIR || !process.env.WHITEBOX_BASE_URL || !process.env.WHITEBOX_TEST_TITLE) {
  throw new Error('Use the whitebox runner to supply an isolated case directory and backend URL.');
}
const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export default defineConfig({
  testDir: process.env.WHITEBOX_CASE_DIR + '/suite',
  testMatch: '**/*.spec.mjs',
  // Playwright grep includes file/project prefixes, so anchor the exact title suffix.
  grep: new RegExp(`(?:^| )${escapeRegex(process.env.WHITEBOX_TEST_TITLE)}$`),
  workers: 1,
  retries: 0,
  fullyParallel: false,
  forbidOnly: true,
  timeout: 30_000,
  globalTimeout: 60_000,
  expect: { timeout: 5_000 },
  reporter: [['list'], ['./report/execution-reporter.mjs'], ['json', { outputFile: process.env.WHITEBOX_CASE_DIR + '/playwright.json' }]],
  outputDir: process.env.WHITEBOX_CASE_DIR + '/test-results',
  use: {
    baseURL: process.env.WHITEBOX_BASE_URL,
    browserName: 'chromium',
    headless: process.env.WHITEBOX_HEADED !== '1',
    launchOptions: { slowMo: process.env.WHITEBOX_HEADED === '1' ? 150 : 0 },
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
});
