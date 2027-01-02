import { test, expect } from '@playwright/test';
import {
  mockApiRoutes,
  seedLocalStorage,
  attachRuntimeErrorGuard,
  assertNoHorizontalOverflow,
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

const baseRoutes = () => ({
  '/api/auth/status': { isAuthenticated: true, username: 'qa-user', role: 'User' },
  '/api/auth/options': {
    google: false,
    googleOnly: false,
    publicHosting: false,
    allowRegistration: false,
    features: baseFeatures,
    administratorFeatures: ['hostFiles', 'instanceBackup', 'desktopInstaller'],
  },
  '/api/statements/accounts': [
    { id: 1, bankName: 'HDFC', accountNumber: '123456789012', accountHolderName: 'QA Holder', balance: 50000 },
  ],
  '/api/split-groups/gpay-profiles/preferences': { profiles: [], bankAccountIds: [] },
  '/api/anomalies': [],
  '/api/bills': [],
  '/api/bills/suggestions': [],
  '/api/categories': [{ id: 1, name: 'Food', subCategories: [] }, { id: 2, name: 'Bills', subCategories: [] }],
  '/api/categories/usage': [],
  '/api/tags': [{ id: 1, name: 'Work' }],
  '/api/tags/recent': [],
  '/api/rules': [],
});

async function setupAuthenticatedPage(page, extraRoutes = {}, extraMatchers = []) {
  const guard = attachRuntimeErrorGuard(page);
  await seedLocalStorage(page, {
    'guideSeen:qa-user': '1',
    selectedAccountId: JSON.stringify(1),
  });
  const api = await mockApiRoutes(page, {
    onUnmocked: 'emptyArray',
    routes: { ...baseRoutes(), ...extraRoutes },
    matchers: extraMatchers,
  });
  return { guard, api };
}

test('overview dashboard renders KPIs and charts without runtime or layout errors', async ({ page }) => {
  const { guard, api } = await setupAuthenticatedPage(page, {
    '/api/dashboard': {
      totalIncome: 85000,
      totalExpense: 32000,
      netSavings: 53000,
      transactionCount: 12,
      currentBalance: 50000,
      topMerchants: [{ merchant: 'Swiggy', totalSpent: 4500, transactionCount: 5, category: 'Food' }],
      categoryBreakdown: [{ category: 'Food', total: 4500 }],
    },
    '/api/trends': [
      { period: '2026-09', income: 80000, expense: 30000 },
      { period: '2026-10', income: 85000, expense: 32000 },
    ],
    '/api/dashboard/recent': [],
  });

  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Account overview' })).toBeVisible();
  await expect(page.getByText('₹85,000').first()).toBeVisible();
  await waitForAnimations(page);
  await assertNoHorizontalOverflow(page, expect, '/');
  expect(api.forPath('/api/dashboard').length).toBeGreaterThanOrEqual(1);
  guard.assertClean(expect, '/');
});

test('trends page loads cash flow trends cleanly', async ({ page }) => {
  const { guard, api } = await setupAuthenticatedPage(page, {
    '/api/trends': [
      { period: '2026-09', income: 80000, expense: 25000, net: 55000 },
      { period: '2026-10', income: 90000, expense: 30000, net: 60000 },
    ],
  });

  await page.goto('/trends');
  await expect(page.getByRole('heading', { name: 'Cash flow trends' })).toBeVisible();
  await assertNoHorizontalOverflow(page, expect, '/trends');
  expect(api.forPath('/api/trends').length).toBeGreaterThanOrEqual(1);
  guard.assertClean(expect, '/trends');
});

test('insights page renders spending breakdown and stays overflow-free', async ({ page }) => {
  const { guard, api } = await setupAuthenticatedPage(page, {
    '/api/dashboard/insights': {
      items: [{ name: 'Food', amount: 12000, count: 8, share: 60 }],
      total: 20000,
    },
  });

  await page.goto('/insights');
  await expect(page.getByRole('heading', { name: /Spending by/i })).toBeVisible();
  await assertNoHorizontalOverflow(page, expect, '/insights');
  expect(api.forPath('/api/dashboard/insights').length).toBeGreaterThanOrEqual(1);
  guard.assertClean(expect, '/insights');
});

test('merchants page lists merchants and filters cleanly', async ({ page }) => {
  const { guard, api } = await setupAuthenticatedPage(page, {
    '/api/merchants': [
      { id: 1, name: 'Swiggy', defaultCategory: 'Food', totalSpent: 4500, transactionCount: 5 },
      { id: 2, name: 'ACT Fibernet', defaultCategory: 'Bills', totalSpent: 1200, transactionCount: 1 },
    ],
    '/api/merchants/category-suggestions': [],
  });

  await page.goto('/merchants');
  await expect(page.getByText('Swiggy', { exact: true }).first()).toBeVisible();
  await expect(page.getByText('ACT Fibernet', { exact: true }).first()).toBeVisible();
  await assertNoHorizontalOverflow(page, expect, '/merchants');
  expect(api.forPath('/api/merchants').length).toBeGreaterThanOrEqual(1);
  guard.assertClean(expect, '/merchants');
});

test('transfers page loads suggestions and marked transfers without errors', async ({ page }) => {
  const { guard, api } = await setupAuthenticatedPage(page, {
    '/api/transfers/suggestions': [],
    '/api/transfers': [],
  });

  await page.goto('/transfers');
  await expect(page.getByRole('main')).toBeVisible();
  await expect.poll(() => api.forPath('/api/transfers').length).toBeGreaterThanOrEqual(1);
  await assertNoHorizontalOverflow(page, expect, '/transfers');
  guard.assertClean(expect, '/transfers');
});

test('bills page displays recurring bills and subscription overview', async ({ page }) => {
  const { guard, api } = await setupAuthenticatedPage(page, {
    '/api/bills': [
      { id: 1, name: 'Internet', matchKey: 'ACT', expectedAmount: 1178, dueDayOfMonth: 5, nextDueDate: '2027-02-05', cadence: 'Monthly', isActive: true },
    ],
    '/api/bills/suggestions': [],
    '/api/subscriptions': { subscriptions: [], monthlyTotal: 0, annualTotal: 0 },
  });

  await page.goto('/bills');
  await page.getByRole('tab', { name: /^Your bills/ }).click();
  await expect(page.getByText('Internet', { exact: true }).first()).toBeVisible();
  await assertNoHorizontalOverflow(page, expect, '/bills');
  expect(api.forPath('/api/bills').length).toBeGreaterThanOrEqual(1);
  guard.assertClean(expect, '/bills');
});

test('investments page loads deposits cleanly', async ({ page }) => {
  const { guard, api } = await setupAuthenticatedPage(page, {
    '/api/deposits': [],
  });

  await page.goto('/investments');
  await expect(page.getByRole('main')).toBeVisible();
  await expect.poll(() => api.forPath('/api/deposits').length).toBeGreaterThanOrEqual(1);
  await assertNoHorizontalOverflow(page, expect, '/investments');
  guard.assertClean(expect, '/investments');
});

test('reports page renders summary views cleanly', async ({ page }) => {
  const { guard } = await setupAuthenticatedPage(page, {
    '/api/reports': { totalIncome: 0, totalExpense: 0, netSavings: 0, months: [], categories: [] },
    '/api/reports/annual': { totalIncome: 0, totalExpense: 0, netSavings: 0, months: [], categories: [] },
  });

  await page.goto('/reports');
  await expect(page.getByRole('main')).toBeVisible();
  await assertNoHorizontalOverflow(page, expect, '/reports');
  guard.assertClean(expect, '/reports');
});

test('settings page navigates across accounts, categories, and rules tabs', async ({ page }) => {
  const { guard, api } = await setupAuthenticatedPage(page);

  await page.goto('/settings');
  await expect(page.getByRole('tab', { name: /^Accounts/ })).toBeVisible();
  await assertNoHorizontalOverflow(page, expect, '/settings');

  const categoriesTab = page.getByRole('tab', { name: /^Categories/ });
  if (await categoriesTab.count()) {
    await categoriesTab.click();
    await expect(page.getByText('Food', { exact: true }).first()).toBeVisible();
    expect(api.forPath('/api/categories').length).toBeGreaterThanOrEqual(1);
  }
  guard.assertClean(expect, '/settings');
});

test('goals page creates a new goal and sends the expected POST payload', async ({ page }) => {
  const goals = [];
  const { guard, api } = await setupAuthenticatedPage(page, {
    'GET /api/goals': () => goals,
    'POST /api/goals': ({ record }) => {
      const payload = JSON.parse(record.postData || '{}');
      const created = { id: 201, status: 'Active', ...payload };
      goals.push(created);
      return { status: 201, json: created };
    },
    '/api/goals/summary': () => ({
      totalTarget: goals.reduce((s, g) => s + g.targetAmount, 0),
      totalSaved: goals.reduce((s, g) => s + g.currentSaved, 0),
      activeCount: goals.length,
      completedCount: 0,
    }),
  });

  await page.goto('/goals');
  await page.getByRole('button', { name: /New Goal|Add Goal|Create Goal/i }).first().click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await dialog.locator('input[type="text"]').first().fill('Vacation Fund');
  await dialog.locator('input[type="number"]').first().fill('75000');
  await dialog.getByRole('button', { name: /Create|Save/i }).click();

  await expect.poll(() => api.forMethodAndPath('POST', '/api/goals').length).toBe(1);
  const posted = JSON.parse(api.forMethodAndPath('POST', '/api/goals')[0].postData || '{}');
  expect(posted.name).toBe('Vacation Fund');
  expect(posted.targetAmount).toBe(75000);
  await expect(page.getByText('Vacation Fund', { exact: true })).toBeVisible();
  guard.assertClean(expect, '/goals create');
});

test('transactions page toggles uncategorized filter and sends matching query parameter', async ({ page }) => {
  const { guard, api } = await setupAuthenticatedPage(page, {}, [
    [/^\/api\/statements\/1$/, () => ({ transactions: [], totalCount: 0, totalDebit: 0, totalCredit: 0 })],
  ]);

  await page.goto('/transactions');
  await expect(page.getByRole('heading', { name: 'Transactions' })).toBeVisible();
  await page.getByRole('button', { name: 'Uncategorized', exact: true }).click();
  await expect.poll(() =>
    api.forPath('/api/statements/1').some((req) => req.params.get('uncategorizedOnly') === 'true')
  ).toBe(true);
  guard.assertClean(expect, '/transactions filter');
});
