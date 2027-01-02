/**
 * Reusable Playwright API route mocker with request recording.
 * Works with any SPA or REST API — zero app-specific assumptions.
 *
 * `routes` maps:
 *   - `'/api/items'`             -> exact pathname match (any method)
 *   - `'POST /api/items'`        -> method + pathname match
 *   - RegExp or `[RegExp, fn]`   -> handled via `matchers` array
 * Values may be plain JSON objects/arrays, `{ status, json, headers }`, or functions `(ctx) => ...`.
 */
export async function mockApiRoutes(page, {
  urlPattern = '**/api/**',
  routes = {},
  matchers = [],
  onUnmocked = 'fail501', // 'fail501' | 'emptyArray' | 'abort' | 'continue'
} = {}) {
  const requests = [];

  await page.route(urlPattern, async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const method = req.method().toUpperCase();
    const pathname = url.pathname;
    const record = { method, pathname, search: url.search, params: url.searchParams, postData: req.postData() };
    requests.push(record);

    const exactMethodKey = `${method} ${pathname}`;
    let handler = Object.hasOwn(routes, exactMethodKey)
      ? routes[exactMethodKey]
      : Object.hasOwn(routes, pathname)
        ? routes[pathname]
        : undefined;

    if (handler === undefined) {
      for (const [pattern, fn] of matchers) {
        if (pattern instanceof RegExp && (pattern.test(pathname) || pattern.test(url.href))) {
          handler = fn;
          break;
        }
        if (typeof pattern === 'function' && pattern(url, req)) {
          handler = fn;
          break;
        }
      }
    }

    if (handler === undefined) {
      if (onUnmocked === 'emptyArray') return route.fulfill({ json: [] });
      if (onUnmocked === 'abort') return route.abort('failed');
      if (onUnmocked === 'continue') return route.continue();
      return route.fulfill({
        status: 501,
        json: { message: `Unconfigured test endpoint: ${method} ${pathname}` },
      });
    }

    const result = typeof handler === 'function' ? await handler({ route, request: req, url, record }) : handler;
    if (result === null) return route.abort('failed');
    if (result && typeof result === 'object' && ('status' in result || 'json' in result || 'body' in result) && !Array.isArray(result)) {
      return route.fulfill({
        status: result.status ?? 200,
        headers: result.headers,
        contentType: result.contentType,
        ...(Object.hasOwn(result, 'body') ? { body: result.body } : { json: result.json ?? {} }),
      });
    }
    return route.fulfill({ json: result });
  });

  return {
    requests,
    forPath: (pathname) => requests.filter((r) => r.pathname === pathname),
    forMethodAndPath: (method, pathname) =>
      requests.filter((r) => r.method === method.toUpperCase() && r.pathname === pathname),
    reset: () => { requests.length = 0; },
  };
}
