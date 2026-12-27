import { defineConfig } from '@playwright/test';

// The key spec drives the built suite: `nx run perf:e2e` builds it first.
export default defineConfig({
  testDir: '.',
  // The app's bench beside them has tests of its own, which Vitest runs.
  testMatch: '*.spec.ts',
  outputDir: '../test-results',
  fullyParallel: true,
  // Each test starts its own copy of the suite, so two at a time, each worker on a display of its
  // own on Linux (suite.ts).
  workers: 2,
  forbidOnly: Boolean(process.env.CI),
  reporter: process.env.CI ? [['list'], ['github']] : 'list',
  timeout: 60_000,
});
