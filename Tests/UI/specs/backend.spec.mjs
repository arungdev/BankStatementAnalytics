import { test, expect, request as apiRequest } from '@playwright/test';

// Every navigation mounts real dashboard services. Allow the production
// per-IP one-minute limit to renew between these deliberately intensive cases
// (and after the HTTP security suite), rather than disabling the limiter.
test.beforeEach(async () => {
  test.setTimeout(180000);
  await new Promise(resolve => setTimeout(resolve, 61000));
});

// Run only after Tests/SecurityAudit/cloud-http.ps1 creates the synthetic users
// in the dedicated localhost:18089 disposable Compose project.
test('real login and all financial routes load against PostgreSQL', async ({ page }, testInfo) => {
  test.setTimeout(180000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => localStorage.setItem('guideSeen:synthetic-alice', '1'));
  await page.goto('/login');
  await page.getByLabel('Username', { exact: true }).fill('synthetic-alice');
  await page.getByLabel('Password', { exact: true }).fill('Synthetic-alice-only-42!');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page).toHaveURL('http://127.0.0.1:18089/');
  for (const path of ['/', '/transactions', '/trends', '/merchants', '/transfers', '/splits', '/upload', '/insights', '/bills', '/budgets', '/goals', '/investments', '/reports', '/settings']) {
    await page.goto(path);
    await expect(page.getByRole('main')).toBeVisible();
    await expect(page.locator('.content')).not.toBeEmpty();
    await expect(page.getByText('Loading page…', { exact: true })).toHaveCount(0);
    await page.screenshot({ path: testInfo.outputPath(`${path.slice(1) || 'overview'}-postgres.png`), fullPage: true });
    expect(errors, `Uncaught exception on ${path}`).toEqual([]);
  }
  const accounts = await page.request.get('/api/accounts');
  expect(accounts.ok()).toBe(true);
  expect((await accounts.json()).some(account => account.accountHolderName === 'Alice')).toBe(true);
});

test('statement upload, duplicate rejection, populated screens and revert use real PostgreSQL', async ({ page }, testInfo) => {
  test.setTimeout(180000);
  const headers = { Origin: 'http://127.0.0.1:18089' };
  expect((await page.request.post('/api/auth/login', { headers, data: { username: 'synthetic-alice', password: 'Synthetic-alice-only-42!' } })).ok()).toBe(true);
  await page.addInitScript(() => localStorage.setItem('guideSeen:synthetic-alice', '1'));
  const accounts = await (await page.request.get('/api/accounts')).json();
  const account = accounts.find(item => item.accountHolderName === 'Alice');
  expect(account).toBeTruthy();
  const priorUploads = await (await page.request.get('/api/statements/uploads')).json();
  for (const prior of priorUploads.filter(item => item.accountId === account.id && item.fileName === 'validation-ledger.txt'))
    expect((await page.request.delete(`/api/statements/upload/${prior.id}`, { headers })).ok()).toBe(true);
  const statement = Buffer.from('Date,Narration,Value Date,Withdrawal Amt,Deposit Amt,Chq/Ref Number,Closing Balance\n01/11/26,NEFT-SYNTHETIC-SALARY,01/11/26,,2000.00,VALIDATION-INCOME,2000.00\n02/11/26,UPI-COFFEE-TESTBANK-123456789012,02/11/26,100.00,,VALIDATION-SPEND,1900.00\n');
  const file = { name: 'validation-ledger.txt', mimeType: 'text/plain', buffer: statement };
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/upload');
  await expect(page).toHaveURL(/\/settings\?tab=accounts$/);
  await page.locator(`#set-manual-import-${account.id}`).getByRole('button', { name: 'Upload Statement', exact: true }).click();
  const uploadDialog = page.getByRole('dialog');
  await expect(page.getByLabel('Statement File', { exact: true })).toBeEnabled();
  await page.getByLabel('Statement File', { exact: true }).setInputFiles(file);
  const uploadResponse = page.waitForResponse(response => response.url().endsWith('/api/statements/upload') && response.request().method() === 'POST');
  await uploadDialog.getByRole('button', { name: 'Upload Statement', exact: true }).click();
  const uploaded = await uploadResponse;
  expect(uploaded.status(), await uploaded.text()).toBe(200);
  const imported = await uploaded.json();
  expect(imported).toMatchObject({ totalCount: 2, newCount: 2 });
  try {
  await expect(page.getByText(/Upload successful/)).toBeVisible();
  await page.getByLabel('Statement File', { exact: true }).setInputFiles(file);
  const duplicateResponse = page.waitForResponse(response => response.url().endsWith('/api/statements/upload') && response.request().method() === 'POST');
  await uploadDialog.getByRole('button', { name: 'Upload Statement', exact: true }).click();
  expect((await duplicateResponse).status()).toBe(409);
  await expect(page.getByRole('alert')).toBeVisible();
  const ledger = await (await page.request.get(`/api/statements/${account.id}?pageSize=20`)).json();
  expect(ledger.totalCount).toBe(2);
  for (const path of ['/transactions', '/', '/trends', '/insights', '/merchants', '/reports']) {
    await page.goto(path);
    await expect(page.getByRole('main')).toBeVisible();
    await expect(page.getByText(/^Loading (page|accounts)…$/)).toHaveCount(0);
    if (path === '/transactions') await expect(page.getByText('COFFEE', { exact: true }).first()).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath(`${path.slice(1) || 'overview'}-populated.png`), fullPage: true });
  }
  expect(errors).toEqual([]);
  } finally {
    expect((await page.request.delete(`/api/statements/upload/${imported.id}`, { headers })).ok()).toBe(true);
  }
  expect((await (await page.request.get(`/api/statements/${account.id}?pageSize=20`)).json()).totalCount).toBe(0);
});

test('budget and recurring-bill CRUD validate values and isolate users', async ({ page }) => {
  const origin = 'http://127.0.0.1:18089';
  const headers = { Origin: origin };
  expect((await page.request.post('/api/auth/login', { headers, data: { username: 'synthetic-alice', password: 'Synthetic-alice-only-42!' } })).ok()).toBe(true);
  const bob = await apiRequest.newContext({ baseURL: origin, extraHTTPHeaders: headers });
  await bob.post('/api/auth/login', { data: { username: 'synthetic-bob', password: 'Synthetic-bob-only-42!' } });
  try {
    expect((await page.request.post('/api/budgets', { headers, data: { category: 'Validation', monthlyLimit: 0 } })).status()).toBe(400);
    const budget = await page.request.post('/api/budgets', { headers, data: { category: 'Validation', monthlyLimit: 500 } });
    expect(budget.ok()).toBe(true);
    const { id: budgetId } = await budget.json();
    expect((await page.request.post('/api/budgets', { headers, data: { category: 'Validation', monthlyLimit: 500 } })).status()).toBe(409);
    expect((await (await bob.get('/api/budgets')).json()).budgets.some(item => item.id === budgetId)).toBe(false);
    expect((await bob.put(`/api/budgets/${budgetId}`, { data: { monthlyLimit: 900 } })).status()).toBe(404);
    expect((await page.request.put(`/api/budgets/${budgetId}`, { headers, data: { monthlyLimit: 900 } })).status()).toBe(204);
    expect((await (await page.request.get('/api/budgets')).json()).budgets.find(item => item.id === budgetId).monthlyLimit).toBe(900);
    expect((await page.request.delete(`/api/budgets/${budgetId}`, { headers })).status()).toBe(204);
    const data = { name: 'Validation utility', matchKey: 'VALIDATION-UTILITY', expectedAmount: 100, dueDayOfMonth: 15, cadence: 'Monthly' };
    const bill = await page.request.post('/api/bills', { headers, data });
    expect(bill.ok(), await bill.text()).toBe(true);
    const { id: billId } = await bill.json();
    expect((await bob.delete(`/api/bills/${billId}`)).status()).toBe(404);
    expect((await page.request.put(`/api/bills/${billId}`, { headers, data: { ...data, expectedAmount: 125 } })).status()).toBe(204);
    expect((await page.request.delete(`/api/bills/${billId}`, { headers })).status()).toBe(204);
  } finally { await bob.dispose(); }
});

test('goal CRUD, completion and cross-user isolation persist through the real API', async ({ page }) => {
  const origin = 'http://127.0.0.1:18089';
  const headers = { Origin: origin };
  expect((await page.request.post('/api/auth/login', { headers, data: { username: 'synthetic-alice', password: 'Synthetic-alice-only-42!' } })).ok()).toBe(true);
  await page.addInitScript(() => localStorage.setItem('guideSeen:synthetic-alice', '1'));
  expect((await page.request.post('/api/goals', { headers, data: { name: '', targetAmount: 0 } })).status()).toBe(400);
  const name = `Validation goal ${Date.now()}`;
  const created = await page.request.post('/api/goals', { headers, data: { name, targetAmount: 100, currentSaved: 0 } });
  expect(created.ok()).toBe(true);
  const { id } = await created.json();
  await page.goto('/goals');
  await expect(page.getByText(name, { exact: true })).toBeVisible();
  const bob = await apiRequest.newContext({ baseURL: origin, extraHTTPHeaders: headers });
  try {
    expect((await bob.post('/api/auth/login', { data: { username: 'synthetic-bob', password: 'Synthetic-bob-only-42!' } })).ok()).toBe(true);
    expect((await (await bob.get('/api/goals')).json()).some(goal => goal.id === id)).toBe(false);
    expect((await bob.delete(`/api/goals/${id}`)).status()).toBe(404);
    expect((await page.request.put(`/api/goals/${id}`, { headers, data: { name: `${name} updated`, targetAmount: 100, currentSaved: 0 } })).status()).toBe(204);
    const contribution = await page.request.post(`/api/goals/${id}/contribute`, { headers, data: { amount: 100 } });
    expect(await contribution.json()).toMatchObject({ currentSaved: 100, status: 'Completed' });
    await page.reload();
    await expect(page.getByText(`${name} updated`, { exact: true })).toBeVisible();
    expect((await page.request.delete(`/api/goals/${id}`, { headers })).status()).toBe(204);
    expect((await (await page.request.get('/api/goals')).json()).some(goal => goal.id === id)).toBe(false);
  } finally { await bob.dispose(); }
});

test.describe('PWA shell', () => {
  test.use({ serviceWorkers: 'allow' });
  test('service worker activates without caching authentication or financial responses', async ({ page }) => {
    await page.goto('/login');
    await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
    await expect.poll(() => page.evaluate(async () => {
      const registrations = await navigator.serviceWorker.getRegistrations();
      return registrations.some(registration => registration.active?.scriptURL.endsWith('/sw.js'));
    })).toBe(true);
    expect(await page.evaluate(() => caches.keys())).toEqual([]);
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
    expect(await page.evaluate(() => caches.keys())).toEqual([]);
    const origin = 'http://127.0.0.1:18089';
    expect((await page.request.post('/api/auth/login', {
      headers: { Origin: origin },
      data: { username: 'synthetic-alice', password: 'Synthetic-alice-only-42!' },
    })).ok()).toBe(true);
    await page.addInitScript(() => localStorage.setItem('guideSeen:synthetic-alice', '1'));
    await page.goto('/goals');
    await expect(page.getByRole('heading', { name: 'Savings Goals' })).toBeVisible();
    expect(await page.evaluate(async () => {
      // Browser fetches, rather than APIRequestContext, traverse the worker.
      const responses = await Promise.all(['/api/accounts', '/api/goals'].map(path => fetch(path)));
      return responses.map(response => response.status);
    })).toEqual([200, 200]);
    expect(await page.evaluate(() => caches.keys())).toEqual([]);
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Savings Goals' })).toBeVisible();
    expect(await page.evaluate(() => caches.keys())).toEqual([]);
  });
});
