import { test, expect } from '@playwright/test';

async function mockDeployment(page, { cloud, admin, schemaTenancy = false, windows = true, backupTools = true }) {
  await page.addInitScript(() => localStorage.setItem('guideSeen:synthetic', '1'));
  const paths = [];
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname;
    paths.push(path);
    const features = {
      hostFiles: !cloud, importHistory: !cloud, networkAccess: !cloud,
      instanceBackup: !cloud && !schemaTenancy, softwareUpdates: !cloud, desktopInstaller: !cloud && windows, localCredentials: !cloud,
    };
    const data = {
      '/api/auth/status': { isAuthenticated: true, username: 'synthetic', role: admin ? 'Admin' : 'User' },
      '/api/auth/options': { google: cloud, googleOnly: cloud, features, administratorFeatures: ['hostFiles', 'instanceBackup', 'desktopInstaller'] },
      '/api/split-groups/gpay-profiles/preferences': { profiles: [], bankAccountIds: [] },
      '/api/backup/status': { supported: backupTools },
      '/api/update/status': { updateInfo: { currentVersion: '1.0', latestVersion: '2.0', isUpdateAvailable: true, downloadUrl: '/test-setup.exe' } },
      '/api/update/installation': { requiresManualInstallation: true },
    };
    return route.fulfill({ json: data[path] ?? [] });
  });
  return paths;
}

test('spending reminders open the relevant accounts without the previous date filter', async ({ page }) => {
  await mockDeployment(page, { cloud: true, admin: false });
  await page.route('**/api/statements/accounts', route => route.fulfill({ json: [
    { id: 1, bankName: 'HDFC', accountNumber: '1111', accountHolderName: 'Primary' },
    { id: 2, bankName: 'IOB', accountNumber: '2222', accountHolderName: 'Secondary' },
  ] }));
  await page.route('**/api/anomalies', route => route.fulfill({ json: [
    { id: 'large_1', accountId: 2, title: 'Unusually Large Spend', merchant: 'Example & Co', amount: 12000 },
    { id: 'spike_1', title: 'Spend Spike: Example & Co', merchant: 'Example & Co', amount: 18000 },
  ] }));
  await page.route(/\/api\/statements\/\d+\?/, route => route.fulfill({ json: { transactions: [], totalCount: 0 } }));
  await page.goto('/transactions');
  await page.getByRole('button', { name: /Period.*All Time/ }).click();
  await page.getByRole('button', { name: 'Last Month', exact: true }).click();
  await page.getByRole('button', { name: 'Apply', exact: true }).click();
  await expect(page.getByRole('button', { name: /Period.*Last Month/ })).toBeVisible();

  const openReminder = async (title, accountId) => {
    await page.getByTitle('Reminders', { exact: true }).click();
    const request = page.waitForRequest(req => {
      const url = new URL(req.url());
      return url.pathname === `/api/statements/${accountId}` && url.searchParams.get('search') === 'Example & Co';
    });
    await page.getByRole('button', { name: new RegExp(title) }).click();
    const params = new URL((await request).url()).searchParams;
    expect(params.has('startDate')).toBe(false);
    expect(params.has('endDate')).toBe(false);
    await expect(page.getByRole('button', { name: /Period.*All Time/ })).toBeVisible();
    return params;
  };

  await openReminder('Unusually Large Spend', 2);
  const combinedParams = await openReminder('Spend Spike', 0);
  expect(combinedParams.get('accountIds')?.split(',').sort()).toEqual(['1', '2']);
});

test('cloud hides host settings, redirects direct links and loads Bill Splits', async ({ page }) => {
  const paths = await mockDeployment(page, { cloud: true, admin: false });
  for (const tab of ['network', 'backup', 'updates']) {
    await page.goto(`/settings?tab=${tab}`);
    await expect(page).toHaveURL(/\/settings\?tab=accounts$/);
    await expect(page.getByRole('tab', { name: /^Accounts/ })).toBeVisible();
  }
  for (const name of ['Network', 'Backup', 'Updates']) {
    await expect(page.getByRole('tab', { name: new RegExp(`^${name}`) })).toHaveCount(0);
  }
  await page.getByPlaceholder(/search settings/i).fill('auto-import folder');
  await expect(page.getByText('Watch a folder and import new statements automatically')).toHaveCount(0);
  await page.goto('/splits');
  await expect.poll(() => paths.includes('/api/split-groups/bill-groups')).toBe(true);
  expect(paths).not.toContain('/api/split-groups/import-takeout/status');
  expect(paths.filter(path => /^\/api\/(backup|update|network-access|statements\/auto-imports)/.test(path))).toEqual([]);
});

test('group expense dashboard applies date and group filters to today’s balances', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-10-10T12:00:00Z'));
  await mockDeployment(page, { cloud: true, admin: false });
  const lunch = { id: 1, title: 'Team lunch', date: '2026-10-10T16:00:00', totalAmount: 600, userShareAmount: 200,
    pendingAmount: 300, settledAmount: 100, verifiedAmount: 75, isCreatedByUser: true, status: 'Partial', members: [] };
  const cab = { id: 2, title: 'Cab ride', date: '2026-10-11T00:00:00', totalAmount: 200, userShareAmount: 100,
    pendingAmount: 100, isCreatedByUser: false, status: 'Open', members: [] };
  await page.route('**/api/split-groups/bill-groups', route => route.fulfill({ json: [
    { id: 10, name: 'Team', splits: [lunch] }, { id: 20, name: 'Friends', splits: [cab] },
  ] }));
  await page.goto('/splits');
  await expect(page.getByRole('navigation', { name: 'Bill splits views' }).getByRole('button', { name: 'Dashboard' })).toHaveCount(0);
  if (page.viewportSize().width <= 1024) await page.getByRole('button', { name: 'Toggle navigation menu' }).click();
  await page.getByRole('link', { name: 'Groups', exact: true }).click();
  await expect(page).toHaveURL(/\/group-expenses$/);
  await page.reload();
  const dashboard = page.getByRole('region', { name: 'Group Expense Dashboard' });
  await expect(dashboard.getByText('₹800.00')).toBeVisible();
  await expect(dashboard.getByText('₹75.00 bank verified')).toBeVisible();
  await expect(dashboard.getByRole('heading', { name: 'Monthly spending' })).toBeVisible();
  await dashboard.getByTitle('Filter to Friends').click();
  await expect(page.getByRole('button', { name: /Group.*Friends/i })).toBeVisible();
  await expect(dashboard.getByText('1 item', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Clear filters' }).click();
  const period = page.getByRole('button', { name: /Period.*All Time/ });
  await period.click();
  await page.getByRole('button', { name: 'Today', exact: true }).click();
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(dashboard.getByText('2 items', { exact: true })).toBeVisible();
  await period.click();
  await page.getByRole('button', { name: 'Today', exact: true }).click();
  await page.getByRole('button', { name: 'Apply', exact: true }).click();
  await expect(dashboard.getByText('1 item', { exact: true })).toBeVisible();
  await expect(dashboard.getByText('11 Oct 2026')).toHaveCount(0);
  await page.getByRole('button', { name: /Group.*All groups/i }).click();
  await page.getByRole('option', { name: 'Friends', exact: true }).click();
  await expect(dashboard.getByText('No group expenses match these filters.')).toBeVisible();
  await page.getByRole('button', { name: 'Clear filters' }).click();
  await dashboard.getByRole('button', { name: 'To collect', exact: false }).click();
  await expect(dashboard.getByRole('heading', { name: 'Expenses to collect' })).toBeVisible();
  await dashboard.getByRole('button', { name: 'Monthly' }).click();
  await dashboard.getByText('October 2026').click();
  const expense = dashboard.getByRole('button', { name: /Team lunch/ });
  await expect(expense).toContainText('₹300.00');
  await expense.click();
  await expect(page.getByText('Expense: Team lunch', { exact: true })).toBeVisible();
});

test('dashboard navigation and privacy controls work for account balances and GPay activity', async ({ page }) => {
  await mockDeployment(page, { cloud: true, admin: false });
  await page.clock.setFixedTime(new Date('2026-12-05T12:00:00Z'));
  await page.addInitScript(() => localStorage.setItem('selectedAccountId', JSON.stringify('all')));
  const data = {
    '/api/statements/accounts': [
      { id: 1, bankName: 'IOB', maskedAccountNumber: '••1234', balance: 12000, lastTransaction: { date: '2026-12-01' } },
      { id: 2, bankName: 'HDFCCreditCard', balance: 1500 }, { id: 3, bankName: 'SBI', balance: null },
    ],
    '/api/split-groups/evidence/activity-days': [{ date: '2026-12-02', attempts: 4, completed: 2, failed: 1, sent: 500, received: 60 }],
  };
  for (const [path, json] of Object.entries(data)) await page.route(url => url.pathname === path, route => route.fulfill({ json }));
  const openNavigation = async () => {
    if (page.viewportSize().width <= 1024) await page.getByRole('button', { name: 'Toggle navigation menu' }).click();
  };
  await page.goto('/splits');
  await openNavigation();
  const sidebar = page.getByRole('complementary').getByRole('navigation');
  const routes = {
    Overview: '/', Trends: '/trends', Insights: '/insights', Reports: '/reports',
    Groups: '/group-expenses', Balances: '/account-balances', GPay: '/gpay-activity',
  };
  for (const [name, path] of Object.entries(routes)) {
    await expect(sidebar.getByRole('link', { name, exact: true })).toHaveAttribute('href', path);
  }
  await expect(sidebar.getByRole('link', { name: /Financial Calendar|Statement Imports/ })).toHaveCount(0);
  await sidebar.getByRole('link', { name: 'Balances', exact: true }).click();
  await expect(page).toHaveURL(/\/account-balances$/);
  await expect(page.getByRole('region', { name: 'Balances by account' }).getByText('₹10,500.00', { exact: true })).toBeVisible();
  await expect(page.getByText('Unavailable', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Turn on privacy mode' }).click();
  await expect(page.getByText('₹10,500.00', { exact: true })).toHaveCount(0);
  await openNavigation();
  await sidebar.getByRole('link', { name: 'GPay', exact: true }).click();
  await expect(page).toHaveURL(/\/gpay-activity$/);
  await expect(page.getByRole('row', { name: /2 Dec 2026/ })).toContainText('₹••••');
  await expect(page.getByText('₹500.00', { exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Turn off privacy mode' }).click();
  await expect(page.getByRole('row', { name: /2 Dec 2026/ })).toContainText('₹500.00');
  await page.getByRole('button', { name: /Period.*All Time/ }).click();
  await page.getByRole('button', { name: 'Today', exact: true }).click();
  await page.getByRole('button', { name: 'Apply', exact: true }).click();
  await expect(page.getByText('No GPay payments in this selection.')).toBeVisible();
  await page.getByRole('link', { name: 'Review GPay records' }).click();
  await expect(page.getByRole('navigation', { name: 'Bill splits views' }).getByRole('button', { name: 'GPay Activity' })).toHaveAttribute('aria-current', 'page');
});

test('on-premises PostgreSQL administrator can open backup and update tabs', async ({ page }) => {
  const paths = await mockDeployment(page, { cloud: false, admin: true });
  await page.goto('/settings?tab=backup');
  await expect(page.getByRole('heading', { name: 'Backup & restore' })).toBeVisible();
  await expect(page.getByRole('tab', { name: /^Network/ })).toBeVisible();
  await page.getByRole('tab', { name: /^Updates/ }).click();
  await expect(page.getByRole('heading', { name: 'Software updates' })).toBeVisible();
  await expect.poll(() => paths.includes('/api/backup/status') && paths.includes('/api/update/status')).toBe(true);
});

for (const schemaTenancy of [false, true]) {
  test(`whole-instance backup stays hidden for ${schemaTenancy ? 'schema tenancy' : 'ordinary users'}`, async ({ page }) => {
    const paths = await mockDeployment(page, { cloud: false, admin: schemaTenancy, schemaTenancy });
    await page.goto('/settings?tab=backup');
    await expect(page).toHaveURL(/\/settings\?tab=accounts$/);
    await expect(page.getByRole('tab', { name: /^Backup/ })).toHaveCount(0);
    expect(paths).not.toContain('/api/backup/status');
  });
}

test('on-premises Linux can check releases without showing Windows installer actions', async ({ page }) => {
  const paths = await mockDeployment(page, { cloud: false, admin: true, windows: false });
  await page.goto('/settings?tab=updates');
  await expect(page.getByRole('heading', { name: 'Release v2.0' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Check for updates' })).toBeVisible();
  await expect(page.getByRole('button', { name: /download setup|install & restart/i })).toHaveCount(0);
  expect(paths).not.toContain('/api/update/installation');
});

test('on-premises users can view release and LAN status without admin actions', async ({ page }) => {
  await mockDeployment(page, { cloud: false, admin: false });
  await page.goto('/settings?tab=updates');
  await expect(page.getByRole('heading', { name: 'Release v2.0' })).toBeVisible();
  await expect(page.getByRole('button', { name: /check now|check for updates|download setup|install & restart/i })).toHaveCount(0);
  await page.getByRole('tab', { name: /^Network/ }).click();
  await expect(page.getByRole('heading', { name: 'Local Network Access', exact: true }).first()).toBeVisible();
  await expect(page.getByRole('switch', { name: 'Toggle local network access' })).toHaveCount(0);
});

test('backup is hidden when the server reports missing backup dependencies', async ({ page }) => {
  const paths = await mockDeployment(page, { cloud: false, admin: true, backupTools: false });
  await page.goto('/settings?tab=backup');
  await expect(page).toHaveURL(/\/settings\?tab=accounts$/);
  await expect(page.getByRole('tab', { name: /^Backup/ })).toHaveCount(0);
  expect(paths).toContain('/api/backup/status');
});
