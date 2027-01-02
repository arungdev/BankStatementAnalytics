import { defineConfig } from '@playwright/test';

const suffix = process.env.BSA_REPORT_SUFFIX ?? '';
if (!/^[a-zA-Z0-9-]*$/.test(suffix)) throw new Error('Invalid report suffix');

export default defineConfig({
  testDir: './specs',
  testMatch: ['**/auth.spec.mjs', '**/deployment-features.spec.mjs', '**/reusable-flows.spec.mjs', '**/full-coverage.spec.mjs'],
  snapshotPathTemplate: `${process.platform}/{projectName}/{testFilePath}/{arg}{ext}`,
  outputDir: `../../.build/ui-results${suffix}`,
  reporter: [['list'], ['html', { outputFolder: `../../.build/ui-report${suffix}`, open: 'never' }], ['json', { outputFile: `../../.build/ui-results${suffix}/results.json` }]],
  fullyParallel: true,
  timeout: 180000,
  expect: { timeout: 15000 },
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  use: { baseURL: 'http://127.0.0.1:5188', serviceWorkers: 'block', screenshot: 'only-on-failure', trace: 'retain-on-failure' },
  webServer: process.env.BSA_BACKEND_ONLY === '1' ? undefined : {
    command: 'node serve.mjs',
    url: 'http://127.0.0.1:5188', reuseExistingServer: false,
  },
  projects: [
    ...[
      ['mobile', 375, 812], ['tablet', 768, 1024],
      ['laptop', 1366, 768], ['desktop', 1920, 1080],
    ].flatMap(([name, width, height]) => ['light', 'dark'].map(colorScheme => ({
      name: `chromium-${name}-${colorScheme}`,
      use: { browserName: 'chromium', viewport: { width, height }, colorScheme,
        launchOptions: process.env.BSA_CHROMIUM_PATH ? { executablePath: process.env.BSA_CHROMIUM_PATH } : {} },
    }))),
    { name: 'firefox', use: { browserName: 'firefox' } },
    { name: 'webkit', use: { browserName: 'webkit' } },
    ...(process.env.BSA_BRANDED_BROWSERS ? [
      { name: 'chrome', use: { browserName: 'chromium', channel: 'chrome' } },
      { name: 'edge', use: { browserName: 'chromium', channel: 'msedge' } },
    ] : []),
    ...(process.env.BSA_DISPOSABLE_E2E === '1' ? [{ name: 'disposable-backend', testMatch: '**/backend.spec.mjs', use: { browserName: 'chromium', baseURL: 'http://127.0.0.1:18089' } }] : []),
  ],
});
