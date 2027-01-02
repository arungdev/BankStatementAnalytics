/**
 * Reusable Playwright config factory — drop into ANY web / SPA project.
 *
 * Example:
 *   import { createPlaywrightConfig } from './Tests/ReusableTestFramework/e2e/createConfig.js';
 *   export default createPlaywrightConfig({ baseURL: 'http://127.0.0.1:4173', testDir: './specs' });
 */
export function createPlaywrightConfig({
  testDir = './specs',
  testMatch = ['**/*.spec.{js,mjs,ts}'],
  baseURL = 'http://127.0.0.1:5173',
  outputDir = './test-results',
  reportDir = './playwright-report',
  timeout = 60_000,
  expectTimeout = 10_000,
  workers = process.env.CI ? 2 : 1,
  retries = process.env.CI ? 1 : 0,
  webServer,
  serviceWorkers = 'block',
  viewports = [
    ['mobile', 375, 812],
    ['tablet', 768, 1024],
    ['laptop', 1366, 768],
    ['desktop', 1920, 1080],
  ],
  colorSchemes = ['light', 'dark'],
  browsers = ['chromium', 'firefox', 'webkit'],
  extraProjects = [],
  snapshotPathTemplate,
} = {}) {
  const projects = [];

  if (browsers.includes('chromium')) {
    for (const [name, width, height] of viewports) {
      for (const colorScheme of colorSchemes) {
        projects.push({
          name: `chromium-${name}-${colorScheme}`,
          use: {
            browserName: 'chromium',
            viewport: { width, height },
            colorScheme,
            launchOptions: process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {},
          },
        });
      }
    }
  }
  if (browsers.includes('firefox')) {
    projects.push({ name: 'firefox', use: { browserName: 'firefox' } });
  }
  if (browsers.includes('webkit')) {
    projects.push({ name: 'webkit', use: { browserName: 'webkit' } });
  }

  return {
    testDir,
    testMatch,
    ...(snapshotPathTemplate ? { snapshotPathTemplate } : {}),
    outputDir,
    reporter: [
      ['list'],
      ['html', { outputFolder: reportDir, open: 'never' }],
      ['json', { outputFile: `${outputDir}/results.json` }],
    ],
    fullyParallel: true,
    timeout,
    expect: { timeout: expectTimeout },
    workers,
    retries,
    use: {
      baseURL,
      serviceWorkers,
      screenshot: 'only-on-failure',
      trace: 'retain-on-failure',
    },
    ...(webServer ? { webServer } : {}),
    projects: [...projects, ...extraProjects],
  };
}
