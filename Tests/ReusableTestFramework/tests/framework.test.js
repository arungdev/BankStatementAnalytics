import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import {
  createMemoryStorage,
  createBlockedStorage,
  createDeferred,
  createSpy,
  flushTicks,
  withStorage,
  assertThrowsMessage,
  assertRejectsMessage,
  assertContractKeys,
  assertQueryParamsMatch,
  assertValidDateRange,
  createMockHttpClient,
  httpResponse,
} from '../unit/index.js';
import { createPlaywrightConfig } from '../e2e/createConfig.js';
import { startStaticSpaServer } from '../e2e/staticServer.js';
import { mockApiRoutes } from '../e2e/apiMock.js';
import { attachRuntimeErrorGuard } from '../e2e/helpers.js';

test('memory storage stores, reads, removes, clears and snapshots string values', () => {
  const storage = createMemoryStorage({ theme: 'dark', count: 3 });
  assert.equal(storage.length, 2);
  assert.equal(storage.getItem('theme'), 'dark');
  assert.equal(storage.getItem('count'), '3');
  assert.equal(storage.getItem('missing'), null);
  storage.setItem('pageSize', 25);
  assert.equal(storage.getItem('pageSize'), '25');
  storage.removeItem('theme');
  assert.deepEqual(storage.snapshot(), { count: '3', pageSize: '25' });
  storage.clear();
  assert.equal(storage.length, 0);
});

test('blocked storage throws on every access so resilience paths can be verified', () => {
  const storage = createBlockedStorage('quota exceeded');
  assertThrowsMessage(() => storage.getItem('x'), 'quota exceeded');
  assertThrowsMessage(() => storage.setItem('x', '1'), 'quota exceeded');
  assertThrowsMessage(() => storage.removeItem('x'), 'quota exceeded');
  assertThrowsMessage(() => storage.clear(), 'quota exceeded');
  assertThrowsMessage(() => storage.length, 'quota exceeded');
});

test('withStorage swaps global storage and restores it even on error', async () => {
  const storage = createMemoryStorage({ a: '1' });
  await assertRejectsMessage(
    () => withStorage(storage, () => {
      assert.equal(globalThis.localStorage.getItem('a'), '1');
      throw new Error('boom');
    }),
    'boom'
  );
  assert.notEqual(globalThis.localStorage, storage);
});

test('createDeferred, createSpy, and flushTicks coordinate async assertions', async () => {
  const deferred = createDeferred();
  const spy = createSpy((n) => n * 2);
  let settled = null;
  deferred.promise.then((val) => { settled = spy(val); });
  deferred.resolve(21);
  await flushTicks(2);
  assert.equal(settled, 42);
  assert.equal(spy.callCount(), 1);
  assert.equal(spy.calledWith(21), true);
  spy.reset();
  assert.equal(spy.callCount(), 0);
});

test('contract, query-param, and date-range assertions enforce exact shapes', () => {
  assertContractKeys({ id: 1, name: 'Demo' }, ['id', 'name']);
  assertThrowsMessage(() => assertContractKeys({ id: 1 }, ['id', 'name'], 'item'), /missing required key "name"/);

  assertQueryParamsMatch(
    new URLSearchParams('page=2&sort=asc&extra=ignored'),
    new URLSearchParams('page=2&sort=asc'),
    ['page', 'sort']
  );
  assertThrowsMessage(
    () => assertQueryParamsMatch('page=1', 'page=2', ['page']),
    /mismatch/
  );

  assertValidDateRange({ startDate: '2026-01-01', endDate: '2026-01-31' });
  assertThrowsMessage(
    () => assertValidDateRange({ startDate: '2026-02-01', endDate: '2026-01-01' }),
    /<= endDate/
  );
});

test('mock HTTP client handles success, errors, aborts, params, and fails on unmocked routes', async () => {
  const client = createMockHttpClient({
    'GET /api/items': ({ query }) => [{ id: 1, q: query.get('q') }],
    'POST /api/items': httpResponse(409, { message: 'Duplicate item' }),
  });

  const ok = await client.get('/api/items', { params: { q: 'coffee' } });
  assert.equal(ok.status, 200);
  assert.deepEqual(ok.data, [{ id: 1, q: 'coffee' }]);

  await assertRejectsMessage(() => client.post('/api/items', { name: 'x' }), 'Duplicate item');
  await assertRejectsMessage(() => client.get('/api/unknown'), /Unmocked HTTP request/);

  const controller = new AbortController();
  controller.abort();
  await assertRejectsMessage(() => client.get('/api/items', { signal: controller.signal }), /aborted/i);
  assert.equal(client.requests.length, 4);
  client.reset();
  assert.equal(client.requests.length, 0);
});

test('createPlaywrightConfig builds portable multi-browser viewport matrix', () => {
  const config = createPlaywrightConfig({
    baseURL: 'http://127.0.0.1:4173',
    viewports: [['mobile', 375, 812], ['desktop', 1440, 900]],
    colorSchemes: ['light'],
    browsers: ['chromium', 'firefox'],
  });
  assert.equal(config.use.baseURL, 'http://127.0.0.1:4173');
  assert.deepEqual(
    config.projects.map((p) => p.name),
    ['chromium-mobile-light', 'chromium-desktop-light', 'firefox']
  );
});

test('startStaticSpaServer serves immutable assets, SPA fallback, and 404 for missing files', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'reusable-spa-'));
  try {
    await writeFile(path.join(dir, 'index.html'), '<html><body>SPA</body></html>');
    await writeFile(path.join(dir, 'app.js'), 'console.log("ok")');
    const server = await startStaticSpaServer({ rootDir: dir, port: 0 });
    try {
      const spa = await fetch(`${server.url}/any/client/route`);
      assert.equal(spa.status, 200);
      assert.match(await spa.text(), /SPA/);

      const asset = await fetch(`${server.url}/app.js`);
      assert.equal(asset.status, 200);
      assert.match(asset.headers.get('content-type') ?? '', /javascript/);

      const missing = await fetch(`${server.url}/missing.js`);
      assert.equal(missing.status, 404);
    } finally {
      await server.close();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('mockApiRoutes matches method/path, regex matchers, records requests, and fails unmocked with 501', async () => {
  let handlerFn;
  const fakePage = {
    route: async (_pattern, fn) => { handlerFn = fn; },
  };
  const invoke = async (method, href, postData = null) => {
    let outcome;
    await handlerFn({
      request: () => ({ method: () => method, url: () => href, postData: () => postData }),
      fulfill: (resp) => { outcome = { type: 'fulfill', ...resp }; },
      abort: (reason) => { outcome = { type: 'abort', reason }; },
      continue: () => { outcome = { type: 'continue' }; },
    });
    return outcome;
  };

  const api = await mockApiRoutes(fakePage, {
    routes: {
      'GET /api/items': [{ id: 1 }],
      'POST /api/items': { status: 201, json: { id: 2 } },
      '/api/fail': null,
    },
    matchers: [
      [/^\/api\/users\/\d+$/, ({ record }) => ({ userPath: record.pathname })],
    ],
  });

  assert.deepEqual((await invoke('GET', 'http://localhost/api/items?q=a')).json, [{ id: 1 }]);
  assert.equal((await invoke('POST', 'http://localhost/api/items', '{"name":"x"}')).status, 201);
  assert.deepEqual((await invoke('GET', 'http://localhost/api/users/42')).json, { userPath: '/api/users/42' });
  assert.equal((await invoke('GET', 'http://localhost/api/fail')).type, 'abort');
  assert.equal((await invoke('DELETE', 'http://localhost/api/missing')).status, 501);
  assert.equal(api.forMethodAndPath('POST', '/api/items').length, 1);
  assert.equal(api.forPath('/api/items').length, 2);
  api.reset();
  assert.equal(api.requests.length, 0);
});

test('attachRuntimeErrorGuard ignores allowlisted console messages and resets cleanly', () => {
  const listeners = new Map();
  const fakePage = {
    on: (event, fn) => listeners.set(event, fn),
  };
  const guard = attachRuntimeErrorGuard(fakePage, { ignoreConsole: ['503', /expected-noise/] });
  listeners.get('console')({ type: () => 'error', text: () => 'HTTP 503 Service Unavailable' });
  listeners.get('console')({ type: () => 'error', text: () => 'some expected-noise entry' });
  listeners.get('console')({ type: () => 'warning', text: () => 'not an error' });
  listeners.get('console')({ type: () => 'error', text: () => 'Real failure' });
  listeners.get('pageerror')(new Error('Uncaught boom'));

  assert.deepEqual(guard.consoleErrors, ['Real failure']);
  assert.deepEqual(guard.pageErrors, ['Uncaught boom']);
  guard.reset();
  assert.deepEqual(guard.consoleErrors, []);
  assert.deepEqual(guard.pageErrors, []);
});
