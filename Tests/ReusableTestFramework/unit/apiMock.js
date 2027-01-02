/**
 * Zero-network HTTP client stub for unit tests.
 * Supports axios-style (.get/.post/.put/.delete) and fetch-style calls,
 * records every request, and fails loudly on unconfigured routes.
 */
export function createMockHttpClient(routes = {}) {
  const requests = [];

  const matchHandler = (method, path) => {
    const exactKey = `${method.toUpperCase()} ${path}`;
    if (exactKey in routes) return routes[exactKey];
    if (path in routes) return routes[path];
    for (const [pattern, handler] of Object.entries(routes)) {
      if (pattern.startsWith('regex:')) {
        const re = new RegExp(pattern.slice(6));
        if (re.test(path) || re.test(exactKey)) return handler;
      }
    }
    return undefined;
  };

  async function request(method, url, { data, params, signal } = {}) {
    const parsed = new URL(url, 'http://mock.local');
    if (params) {
      for (const [k, v] of Object.entries(params)) {
        if (v !== undefined && v !== null) parsed.searchParams.set(k, String(v));
      }
    }
    const entry = { method: method.toUpperCase(), path: parsed.pathname, query: parsed.searchParams, data, signal };
    requests.push(entry);

    if (signal?.aborted) {
      const err = new Error('Request aborted');
      err.name = 'AbortError';
      throw err;
    }

    const handler = matchHandler(method, parsed.pathname);
    if (handler === undefined) {
      throw new Error(`Unmocked HTTP request: ${entry.method} ${entry.path}`);
    }

    const result = typeof handler === 'function' ? await handler(entry) : handler;
    if (result && typeof result === 'object' && '__mockStatus' in result) {
      const { __mockStatus: status, body } = result;
      if (status >= 400) {
        const err = new Error(body?.message || `HTTP ${status}`);
        err.response = { status, data: body };
        throw err;
      }
      return { status, data: body };
    }
    return { status: 200, data: result };
  }

  return {
    requests,
    get: (url, config) => request('GET', url, config),
    post: (url, data, config) => request('POST', url, { ...config, data }),
    put: (url, data, config) => request('PUT', url, { ...config, data }),
    delete: (url, config) => request('DELETE', url, config),
    reset: () => { requests.length = 0; },
  };
}

export const httpResponse = (status, body) => ({ __mockStatus: status, body });
