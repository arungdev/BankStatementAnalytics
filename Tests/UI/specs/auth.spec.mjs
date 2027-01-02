import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

// These are browser integration tests with explicit synthetic API contracts.
// They do not substitute for real database/identity-provider E2E validation.
const protectedRoutes = ['/', '/trends', '/transactions', '/merchants', '/transfers', '/splits', '/upload', '/insights', '/bills', '/budgets', '/goals', '/investments', '/reports', '/settings'];
async function mockAuth(page, { options = {}, status = {}, failure = 401 } = {}) {
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/auth/status') return route.fulfill({ json: { isAuthenticated: false, needsSetup: false, ...status } });
    if (path === '/api/auth/options') return route.fulfill({ json: { google: false, googleOnly: false, publicHosting: false, allowRegistration: false, ...options } });
    if (path === '/api/auth/login') return route.fulfill({ status: failure, json: { message: 'Synthetic sign-in rejection' } });
    return route.fulfill({ status: 501, json: { message: `Unconfigured test endpoint: ${path}` } });
  });
}

async function waitForEntranceAnimations(page) {
  await page.evaluate(() => Promise.all(
    document.getAnimations({ subtree: true })
      .filter(animation => animation.effect?.getComputedTiming().iterations !== Infinity)
      .map(animation => animation.finished.catch(() => {}))
  ));
}

test('every protected route sends an anonymous visitor to sign in', async ({ page }) => {
  await mockAuth(page);
  for (const path of protectedRoutes) {
    await page.goto(path);
    await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
    await expect(page).toHaveURL(/\/login$/);
  }
});

test('login layout, semantic accessibility and screenshot evidence', async ({ page }, testInfo) => {
  await mockAuth(page);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/login');
  await expect(page.getByLabel('Username', { exact: true })).toBeVisible();
  await expect(page.getByLabel('Password', { exact: true })).toBeVisible();
  await waitForEntranceAnimations(page);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath('login.png'), fullPage: true, animations: 'disabled' });
  if (process.platform === 'win32' && testInfo.project.name.startsWith('chromium-'))
    await expect(page).toHaveScreenshot('login.png', { fullPage: true, animations: 'disabled', maxDiffPixelRatio: 0.005 });
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze();
  await testInfo.attach('accessibility', { body: JSON.stringify(results, null, 2), contentType: 'application/json' });
  expect(results.violations).toEqual([]);
  expect(errors).toEqual([]);
});

test('required fields, keyboard navigation and password visibility', async ({ page }) => {
  await mockAuth(page);
  await page.goto('/login');
  const username = page.getByLabel('Username', { exact: true });
  const password = page.getByLabel('Password', { exact: true });
  await username.focus();
  await page.keyboard.press('Tab');
  await expect(password).toBeFocused();
  await expect(password).toHaveAttribute('type', 'password');
  await page.getByRole('button', { name: /show password/i }).click();
  await expect(password).toHaveAttribute('type', 'text');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  expect(await username.evaluate(input => input.validity.valueMissing)).toBe(true);
});

for (const [code, message] of [[401, 'Synthetic sign-in rejection'], [429, 'Too many sign-in attempts. Please wait a minute and try again.']]) {
  test(`sign-in ${code} failure is actionable and permits retry`, async ({ page }) => {
    await mockAuth(page, { failure: code });
    await page.goto('/login');
    await page.getByLabel('Username', { exact: true }).fill('synthetic-user');
    await page.getByLabel('Password', { exact: true }).fill('Synthetic-password-only-42!');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(page.getByText(message, { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeEnabled();
  });
}

test('cloud setup redirects to Google login without password fields', async ({ page }) => {
  await mockAuth(page, { options: { googleOnly: true, google: true, publicHosting: true }, status: { needsSetup: true } });
  await page.goto('/setup');
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole('link', { name: 'Sign in with Google' })).toHaveAttribute('href', '/api/auth/google/start');
  await expect(page.getByRole('link', { name: /Create your workspace/ })).toHaveAttribute('href', '/api/auth/google/start?signup=1');
  await expect(page.locator('input[type=password]')).toHaveCount(0);
});

test('unavailable authentication configuration fails closed', async ({ page }) => {
  await mockAuth(page);
  await page.route('**/api/auth/options', route => route.abort('failed'));
  await page.goto('/transactions');
  await expect(page.getByText('Unable to load sign-in options. Please reload this page.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toHaveCount(0);
});

test('first-run setup rejects short and mismatched passwords locally', async ({ page }) => {
  await mockAuth(page, { status: { needsSetup: true }, options: { allowRegistration: true } });
  await page.goto('/setup');
  await page.getByLabel('Username', { exact: true }).fill('synthetic-user');
  await page.getByLabel('Password', { exact: true }).fill('short');
  await page.getByLabel('Confirm password', { exact: true }).fill('short');
  await page.getByRole('button', { name: 'Create admin account' }).click();
  await expect(page.getByText('Use a password with 15–128 characters.')).toBeVisible();
  await page.getByLabel('Password', { exact: true }).fill('Synthetic-password-only-42!');
  await page.getByRole('button', { name: 'Create admin account' }).click();
  await expect(page.getByText('Passwords do not match.')).toBeVisible();
});

test('authenticated pages survive service failures across all routes', async ({ page }, testInfo) => {
  test.setTimeout(120000);
  await mockAuth(page, { status: { isAuthenticated: true, username: 'validation', role: 'User' } });
  await page.route('**/api/statements/accounts', route => route.fulfill({ json: [] }));
  await page.addInitScript(() => localStorage.setItem('guideSeen:validation', '1'));
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  for (const path of protectedRoutes) {
    await page.goto(path);
    await expect(page.getByRole('main')).toBeVisible();
    await expect(page.locator('.content')).not.toBeEmpty();
    await expect(page.getByText(/^Loading (page|accounts)…$/)).toHaveCount(0);
    await page.screenshot({ path: testInfo.outputPath(`${path.slice(1) || 'overview'}-service-failure.png`), fullPage: true });
    expect(errors, `Uncaught exception on ${path}`).toEqual([]);
  }
});

test('account list failures show retry rather than an empty workspace', async ({ page }) => {
  await mockAuth(page, { status: { isAuthenticated: true, username: 'validation', role: 'User' } });
  await page.addInitScript(() => localStorage.setItem('guideSeen:validation', '1'));
  let failed = true;
  await page.route('**/api/statements/accounts', route => failed ? route.fulfill({ status: 503, json: {} }) : route.fulfill({ json: [] }));
  await page.goto('/settings');
  await expect(page.getByRole('alert')).toContainText('Could not load data');
  await expect(page.getByText('No accounts yet', { exact: true })).toHaveCount(0);
  failed = false;
  await page.getByRole('button', { name: 'Retry', exact: true }).click();
  await expect(page.getByText('No accounts yet', { exact: true })).toBeVisible();
});

test('failed account creation retains values and offers retry', async ({ page }) => {
  await mockAuth(page, { status: { isAuthenticated: true, username: 'validation', role: 'User' } });
  await page.addInitScript(() => localStorage.setItem('guideSeen:validation', '1'));
  await page.route('**/api/statements/accounts', route => route.fulfill({ json: [] }));
  await page.route('**/api/accounts/banks', route => route.fulfill({ json: [{ value: 'HDFC', label: 'HDFC Bank' }] }));
  await page.route('**/api/accounts', route => route.fulfill({ status: 503, json: { message: 'Synthetic account service unavailable' } }));
  await page.goto('/');
  await page.getByRole('button', { name: /Add account/i }).first().click();
  await page.getByLabel('Account holder name', { exact: true }).fill('Synthetic Holder');
  await page.getByLabel('Account number (last 4 digits)', { exact: true }).fill('4321');
  await page.getByRole('button', { name: 'Create account', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Synthetic account service unavailable');
  await expect(page.getByLabel('Account holder name', { exact: true })).toHaveValue('Synthetic Holder');
  await expect(page.getByRole('button', { name: 'Create account', exact: true })).toBeEnabled();
});

test('authentication configuration loads once and recovers without a reload', async ({ page }) => {
  await mockAuth(page);
  let fail = true;
  let requests = 0;
  await page.route('**/api/auth/options', route => {
    requests++;
    return fail ? route.fulfill({ status: 503, json: {} }) : route.fulfill({ json: { google: false, allowRegistration: true } });
  });
  await page.goto('/login');
  await expect(page.getByRole('alert')).toContainText('Unable to load sign-in options');
  fail = false;
  await page.getByRole('button', { name: 'Retry', exact: true }).click();
  await expect(page.getByLabel('Username', { exact: true })).toBeVisible();
  await page.getByRole('link', { name: 'Create account', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Create account', exact: true })).toBeVisible();
  expect(requests).toBe(2); // One failed request, one explicit retry; no per-page refetch.
});

test('account dialog is named, traps keyboard focus and restores the trigger', async ({ page }, testInfo) => {
  await mockAuth(page, { status: { isAuthenticated: true, username: 'validation', role: 'User' } });
  await page.addInitScript(() => localStorage.setItem('guideSeen:validation', '1'));
  await page.route('**/api/statements/accounts', route => route.fulfill({ json: [] }));
  await page.route('**/api/accounts/banks', route => route.fulfill({ json: [{ value: 'HDFC', label: 'HDFC Bank' }] }));
  await page.goto('/');
  const trigger = page.getByRole('button', { name: /Add account/i }).first();
  // WebKit follows the platform convention of not focusing a pointer-clicked
  // button. Exercise keyboard focus restoration from a focused opener.
  await trigger.focus();
  await trigger.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Add Account', exact: true });
  await expect(dialog).toBeVisible();
  const submit = dialog.getByRole('button', { name: 'Create account', exact: true });
  await expect(submit).toBeEnabled();
  await submit.focus();
  await page.keyboard.press('Tab');
  await expect(dialog.getByRole('button', { name: 'Close', exact: true })).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(submit).toBeFocused();
  await waitForEntranceAnimations(page);
  const audit = await new AxeBuilder({ page }).include('[role="dialog"]').withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze();
  await testInfo.attach('dialog-accessibility', { body: JSON.stringify(audit, null, 2), contentType: 'application/json' });
  expect(audit.violations).toEqual([]);
  if (process.platform === 'win32' && testInfo.project.name.startsWith('chromium-'))
    await expect(dialog).toHaveScreenshot('account-dialog.png', { animations: 'disabled', maxDiffPixelRatio: 0.005 });
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toBeFocused();
});

test('bank loading retries, radio keys select banks, and account digits are bounded', async ({ page }) => {
  await mockAuth(page, { status: { isAuthenticated: true, username: 'validation', role: 'User' } });
  await page.addInitScript(() => localStorage.setItem('guideSeen:validation', '1'));
  await page.route('**/api/statements/accounts', route => route.fulfill({ json: [] }));
  let fail = true;
  await page.route('**/api/accounts/banks', route => fail ? route.fulfill({ status: 503, json: {} }) : route.fulfill({ json: [{ value: 'HDFC', label: 'HDFC Bank' }, { value: 'IOB', label: 'Indian Overseas Bank' }] }));
  await page.goto('/');
  await page.getByRole('button', { name: /Add account/i }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Add Account', exact: true });
  await expect(dialog.getByRole('alert')).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Create account', exact: true })).toBeDisabled();
  fail = false;
  await dialog.getByRole('button', { name: 'Retry', exact: true }).click();
  const first = dialog.getByRole('radio', { name: /HDFC Bank/ });
  const last = dialog.getByRole('radio', { name: /Indian Overseas Bank/ });
  await first.focus();
  await page.keyboard.press('ArrowRight');
  await expect(last).toBeFocused();
  await expect(last).toHaveAttribute('aria-checked', 'true');
  await page.keyboard.press('Home');
  await expect(first).toBeFocused();
  const digits = dialog.getByLabel('Account number (last 4 digits)', { exact: true });
  await digits.fill('a1b2');
  await expect(digits).toHaveValue('12');
});

test('unknown routes recover to sign in instead of rendering a blank screen', async ({ page }) => {
  await mockAuth(page);
  await page.goto('/removed-feature');
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
});
