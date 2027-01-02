/**
 * Reusable Playwright page helpers — works across any frontend framework.
 */

export async function waitForAnimations(page) {
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations({ subtree: true })
        .filter((a) => a.effect?.getComputedTiming().iterations !== Infinity)
        .map((a) => a.finished.catch(() => {}))
    )
  );
}

export async function seedLocalStorage(page, entries = {}) {
  await page.addInitScript((data) => {
    for (const [key, value] of Object.entries(data)) {
      localStorage.setItem(key, typeof value === 'string' ? value : JSON.stringify(value));
    }
  }, entries);
}

/**
 * Attach listeners that collect uncaught page errors and console errors.
 * Call `guard.assertClean()` at the end of a test.
 */
export function attachRuntimeErrorGuard(page, { ignoreConsole = [] } = {}) {
  const pageErrors = [];
  const consoleErrors = [];

  page.on('pageerror', (error) => pageErrors.push(error.message));
  page.on('console', (msg) => {
    if (msg.type() !== 'error') return;
    const text = msg.text();
    if (ignoreConsole.some((pattern) => (pattern instanceof RegExp ? pattern.test(text) : text.includes(pattern)))) {
      return;
    }
    consoleErrors.push(text);
  });

  return {
    pageErrors,
    consoleErrors,
    assertClean(expect, context = 'page') {
      expect(pageErrors, `Uncaught page errors on ${context}`).toEqual([]);
      expect(consoleErrors, `Console errors on ${context}`).toEqual([]);
    },
    reset() {
      pageErrors.length = 0;
      consoleErrors.length = 0;
    },
  };
}

export async function waitForApiResponse(page, { pathname, method = 'GET' }) {
  const upper = method.toUpperCase();
  return page.waitForResponse((response) => {
    const url = new URL(response.url());
    return url.pathname === pathname && response.request().method().toUpperCase() === upper;
  });
}
