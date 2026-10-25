'use strict';
// Законы страницы: только headless Chromium, окно на экране не появляется.
const { defineConfig } = require('@playwright/test');

module.exports = defineConfig({
  testDir: 'tests/app',
  timeout: 60000,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  outputDir: 'test-results/out',
  use: {
    headless: true,
    viewport: { width: 1280, height: 800 },
    reducedMotion: 'reduce',
    launchOptions: { args: ['--window-position=-20000,-20000'] },
  },
});
