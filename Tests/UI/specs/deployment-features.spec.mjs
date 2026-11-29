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
