# Reusable Test Framework (`@reusable/test-framework`)

A portable, zero-dependency **unit + Playwright E2E** testing kit you can copy or import into **any** project (React, Vue, Angular, vanilla JS, Node API, or ASP.NET / .NET SPA).

## Folder Structure

```text
ReusableTestFramework/
├── package.json              # Package metadata and exports
├── index.js                  # Root re-exports ({ unit, e2e })
├── unit/
│   ├── fixtures.js           # createMemoryStorage, createBlockedStorage, createDeferred, createSpy, flushTicks, withStorage
│   ├── assertions.js         # assertThrowsMessage, assertRejectsMessage, assertContractKeys, assertQueryParamsMatch, assertValidDateRange
│   └── apiMock.js            # createMockHttpClient, httpResponse (zero-network axios/fetch stub)
├── e2e/
│   ├── createConfig.js       # createPlaywrightConfig (multi-browser, multi-viewport, light/dark matrix)
│   ├── apiMock.js            # mockApiRoutes (route mocking + request recording + fail-fast 501)
│   ├── assertions.js         # assertNoHorizontalOverflow, assertRoutesRedirect, assertDialogFocusTrap, assertAccessibleWithAxe
│   ├── helpers.js            # waitForAnimations, seedLocalStorage, attachRuntimeErrorGuard, waitForApiResponse
│   └── staticServer.js       # startStaticSpaServer (immutable in-memory SPA server)
└── tests/
    └── framework.test.js     # Self-tests proving the framework works standalone
```

## Reuse in ANY Other Project

1. Copy the `ReusableTestFramework/` folder into your project (or publish it to a private npm registry / git submodule).
2. **Unit tests** (uses built-in `node:test`, zero npm install required):
   ```js
   import test from 'node:test';
   import assert from 'node:assert/strict';
   import { createMemoryStorage, createMockHttpClient, assertContractKeys } from '../Tests/ReusableTestFramework/unit/index.js';

   test('loads user profile', async () => {
     const api = createMockHttpClient({ 'GET /api/me': { id: 1, name: 'Demo' } });
     const storage = createMemoryStorage();
     const res = await api.get('/api/me');
     assertContractKeys(res.data, ['id', 'name']);
     storage.setItem('user', res.data.name);
     assert.equal(storage.getItem('user'), 'Demo');
   });
   ```
3. **E2E tests** (uses your project's own `@playwright/test`):
   ```js
   // playwright.config.mjs
   import { createPlaywrightConfig } from './Tests/ReusableTestFramework/e2e/createConfig.js';
   export default createPlaywrightConfig({ baseURL: 'http://127.0.0.1:4173', testDir: './specs' });
   ```
   ```js
   // specs/app.spec.mjs
   import { test, expect } from '@playwright/test';
   import { mockApiRoutes, attachRuntimeErrorGuard, assertNoHorizontalOverflow } from '../Tests/ReusableTestFramework/e2e/index.js';

   test('home page loads cleanly with no overflow or errors', async ({ page }) => {
     const guard = attachRuntimeErrorGuard(page);
     const api = await mockApiRoutes(page, { routes: { '/api/health': { ok: true } } });
     await page.goto('/');
     await assertNoHorizontalOverflow(page, expect);
     expect(api.forPath('/api/health').length).toBeGreaterThanOrEqual(0);
     guard.assertClean(expect);
   });
   ```

## VS Code Testing Panel Setup

To see and run every unit and E2E test directly in VS Code's **Testing** sidebar (flask icon):

1. Open the saved workspace: **`BankStatementAnalytics.code-workspace`**.
2. Install the recommended extensions when VS Code prompts (or run `Extensions: Show Recommended Extensions`):
   - **Playwright Test for VS Code** (`ms-playwright.playwright`) — discovers Playwright E2E specs with Run / Debug / Trace / UI.
   - **Node.js Test Runner** (`connor4312.nodejs-testing`) — discovers `node:test` unit tests in `Client/`, `Common.Client/`, and `Tests/ReusableTestFramework/`.
   - **C# Dev Kit** (`ms-dotnettools.csdevkit`) — optional, for .NET project tooling.
3. Click the **Testing** flask icon and hit **Refresh Tests** (or press **Ctrl+Shift+P → Test: Run All Tests**).

## Command Line

```powershell
# Framework self-tests
node --test Tests/ReusableTestFramework/tests/*.test.js

# Client unit tests (including domain tests built on this framework)
npm --prefix Client test

# Playwright E2E tests
npm --prefix Tests/UI test -- --project=chromium-desktop-light
```
