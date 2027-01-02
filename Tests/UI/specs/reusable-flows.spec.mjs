import { test, expect } from '@playwright/test';
import {
  mockApiRoutes,
  seedLocalStorage,
  attachRuntimeErrorGuard,
  assertNoHorizontalOverflow,
  assertRoutesRedirect,
  waitForAnimations,
} from '../../ReusableTestFramework/e2e/index.js';

const baseFeatures = {
  hostFiles: false,
  importHistory: false,
  networkAccess: false,
  instanceBackup: false,
  softwareUpdates: false,
  desktopInstaller: false,
  localCredentials: true,
};

const baseAuthRoutes = (authenticated = true) => ({
  '/api/auth/status': authenticated
    ? { isAuthenticated: true, username: 'framework-tester', role: 'User' }
    : { isAuthenticated: false, needsSetup: false },
  '/api/auth/options': {
    google: false,
    googleOnly: false,
    publicHosting: false,
    allowRegistration: false,
    features: baseFeatures,
    administratorFeatures: ['hostFiles', 'instanceBackup', 'desktopInstaller'],
  },
  '/api/statements/accounts': [
    { id: 1, bankName: 'HDFC', accountNumber: '123456789012', accountHolderName: 'Demo Holder', balance: 45200 },
  ],
  '/api/split-groups/gpay-profiles/preferences': { profiles: [], bankAccountIds: [] },
});

test('anonymous access redirects protected workspace routes to login cleanly', async ({ page }) => {
  const guard = attachRuntimeErrorGuard(page);
  await mockApiRoutes(page, { routes: baseAuthRoutes(false) });

  await assertRoutesRedirect(page, expect, ['/budgets', '/goals', '/transactions', '/settings'], /\/login$/);
  await waitForAnimations(page);
  await assertNoHorizontalOverflow(page, expect, '/login');
  guard.assertClean(expect, 'anonymous redirect flow');
});

test('goals page displays loaded goals, handles API failure with retry, and has no overflow', async ({ page }) => {
  const guard = attachRuntimeErrorGuard(page, { ignoreConsole: ['503', 'status of 503'] });
  await seedLocalStorage(page, { 'guideSeen:framework-tester': '1' });

  let failGoals = true;
  const api = await mockApiRoutes(page, {
    onUnmocked: 'emptyArray',
    routes: {
      ...baseAuthRoutes(true),
      '/api/goals': () => (failGoals
        ? { status: 503, json: { message: 'Goals service temporarily unavailable' } }
        : [{ id: 101, name: 'Emergency Reserve', targetAmount: 100000, currentSaved: 40000, status: 'Active' }]),
      '/api/goals/summary': { totalTarget: 100000, totalSaved: 40000, activeCount: 1, completedCount: 0 },
    },
  });

  await page.goto('/goals');
  await expect(page.getByRole('alert')).toBeVisible();

  failGoals = false;
  await page.getByRole('button', { name: 'Retry', exact: true }).click();
  await expect(page.getByText('Emergency Reserve', { exact: true })).toBeVisible();
  await assertNoHorizontalOverflow(page, expect, '/goals');
  expect(api.forPath('/api/goals').length).toBeGreaterThanOrEqual(2);
  guard.assertClean(expect, '/goals');
});

test('budgets page renders monthly targets and stays within viewport bounds', async ({ page }) => {
  const guard = attachRuntimeErrorGuard(page);
  await seedLocalStorage(page, { 'guideSeen:framework-tester': '1' });

  const api = await mockApiRoutes(page, {
    onUnmocked: 'emptyArray',
    routes: {
      ...baseAuthRoutes(true),
      '/api/budgets': {
        budgets: [
          { id: 1, category: 'Food & Dining', monthlyLimit: 8000, spent: 3200, remaining: 4800, percentUsed: 40, isOverBudget: false },
        ],
        totalBudgeted: 8000,
        totalSpent: 3200,
        totalRemaining: 4800,
        overBudgetCount: 0,
      },
      '/api/budgets/months': { months: 6, maxAgo: 5 },
      '/api/budgets/suggestions': [],
      '/api/categories': [{ id: 1, name: 'Food & Dining', subCategories: [] }],
    },
  });

  await page.goto('/budgets');
  await expect(page.getByText('Food & Dining', { exact: true }).first()).toBeVisible();
  await waitForAnimations(page);
  await assertNoHorizontalOverflow(page, expect, '/budgets');
  expect(api.forPath('/api/budgets').length).toBeGreaterThanOrEqual(1);
  guard.assertClean(expect, '/budgets');
});

test('transactions page forwards search queries using the expected API contract', async ({ page }) => {
  const guard = attachRuntimeErrorGuard(page);
  await seedLocalStorage(page, {
    'guideSeen:framework-tester': '1',
    selectedAccountId: JSON.stringify(1),
  });

  const api = await mockApiRoutes(page, {
    onUnmocked: 'emptyArray',
    routes: {
      ...baseAuthRoutes(true),
      '/api/categories': [],
      '/api/categories/usage': [],
      '/api/tags': [],
      '/api/tags/recent': [],
    },
    matchers: [
      [/^\/api\/statements\/1$/, ({ record }) => {
        const search = record.params.get('search') || '';
        const allRows = [
          {
            id: 501, accountId: 1, bankType: 'HDFC', transactionDate: '2026-10-05T00:00:00',
            description: 'UPI-SWIGGY-BANGALORE', merchant: 'Swiggy', debit: 450, credit: 0,
            balance: 44750, category: 'Food', transactionType: 'DR', bankReference: 'REF501',
          },
          {
            id: 502, accountId: 1, bankType: 'HDFC', transactionDate: '2026-10-06T00:00:00',
            description: 'UPI-METRO-CARD', merchant: 'Metro Rail', debit: 200, credit: 0,
            balance: 44550, category: 'Travel', transactionType: 'DR', bankReference: 'REF502',
          },
        ];
        const filtered = search
          ? allRows.filter((row) => row.merchant.toLowerCase().includes(search.toLowerCase()))
          : allRows;
        return { transactions: filtered, totalCount: filtered.length, totalDebit: 650, totalCredit: 0 };
      }],
    ],
  });

  await page.goto('/transactions');
  await expect(page.getByText('Swiggy', { exact: false }).first()).toBeVisible();
  await assertNoHorizontalOverflow(page, expect, '/transactions');

  const searchInput = page.getByPlaceholder(/search/i).first();
  await searchInput.fill('Metro');
  await expect.poll(() =>
    api.forPath('/api/statements/1').some((req) => req.params.get('search') === 'Metro')
  ).toBe(true);
  await expect(page.getByText('Metro Rail', { exact: false }).first()).toBeVisible();
  guard.assertClean(expect, '/transactions');
});
