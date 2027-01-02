/**
 * Reusable Playwright assertions for layout, routing, accessibility, and dialogs.
 */

export async function assertNoHorizontalOverflow(page, expect, label = page.url()) {
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(
    metrics.scrollWidth <= metrics.innerWidth,
    `Horizontal overflow on ${label}: scrollWidth=${metrics.scrollWidth} > innerWidth=${metrics.innerWidth}`
  ).toBe(true);
}

export async function assertRoutesRedirect(page, expect, routes, expectedUrlPattern) {
  for (const path of routes) {
    await page.goto(path);
    await expect(page).toHaveURL(expectedUrlPattern);
  }
}

export async function assertDialogFocusTrap(page, expect, dialog, { firstFocusable, lastFocusable }) {
  await expect(dialog).toBeVisible();
  await lastFocusable.focus();
  await page.keyboard.press('Tab');
  await expect(firstFocusable).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(lastFocusable).toBeFocused();
}

export async function assertAccessibleWithAxe(page, AxeBuilder, expect, {
  include,
  tags = ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'],
  testInfo,
  attachmentName = 'accessibility',
} = {}) {
  let builder = new AxeBuilder({ page }).withTags(tags);
  if (include) builder = builder.include(include);
  const results = await builder.analyze();
  if (testInfo) {
    await testInfo.attach(attachmentName, {
      body: JSON.stringify(results, null, 2),
      contentType: 'application/json',
    });
  }
  expect(results.violations).toEqual([]);
  return results;
}
