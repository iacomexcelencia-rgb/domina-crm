import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

const screenshotName = (projectName: string, mode: 'light' | 'dark') =>
  `test-results/domina-nova-login-${projectName}-${mode}.png`;

for (const mode of ['light', 'dark'] as const) {
  test(`Nova ${mode} renders before hydration without overflow`, async ({
    page,
  }, testInfo) => {
    await page.addInitScript(
      ({ selectedMode }) => {
        localStorage.setItem('domina-crm.ui-experience', 'nova');
        localStorage.setItem('domina-crm.mode', selectedMode);
        localStorage.setItem(
          'domina-crm.brand-version',
          '2026.07-light-institutional'
        );
      },
      { selectedMode: mode }
    );

    await page.goto('/login', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('html')).toHaveAttribute('data-ui', 'nova');
    await expect(page.locator('html')).toHaveAttribute('data-mode', mode);
    await expect(
      page.getByText('Bem-vinda de volta', { exact: true })
    ).toBeVisible();
    await page.waitForLoadState('load');

    const dimensions = await page.evaluate(() => ({
      clientWidth: document.documentElement.clientWidth,
      scrollWidth: document.documentElement.scrollWidth,
    }));
    expect(dimensions.scrollWidth).toBeLessThanOrEqual(dimensions.clientWidth);

    await page.screenshot({
      path: screenshotName(testInfo.project.name, mode),
      fullPage: true,
      caret: 'initial',
    });

    const results = await new AxeBuilder({ page }).analyze();
    const blockingViolations = results.violations.filter((violation) =>
      ['serious', 'critical'].includes(violation.impact ?? '')
    );
    expect(blockingViolations).toEqual([]);
  });
}

test('Classic remains the default and protected routes keep their guard', async ({
  page,
}, testInfo) => {
  await page.goto('/login', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('html')).toHaveAttribute('data-ui', 'classic');
  await page.waitForLoadState('load');
  await page.screenshot({
    path: `test-results/domina-classic-login-${testInfo.project.name}.png`,
    fullPage: true,
    caret: 'initial',
  });

  await page.goto('/dashboard', { waitUntil: 'domcontentloaded' });
  await expect(page).toHaveURL(/\/login(?:\?|$)/);
});

test('Reduced motion disables Nova transitions', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.addInitScript(() => {
    localStorage.setItem('domina-crm.ui-experience', 'nova');
  });
  await page.goto('/login', { waitUntil: 'domcontentloaded' });
  await page.waitForLoadState('load');
  await expect(page.locator('html')).toHaveAttribute('data-ui', 'nova');
  expect(
    await page.evaluate(
      () => matchMedia('(prefers-reduced-motion: reduce)').matches
    )
  ).toBe(true);

  const duration = await page
    .locator('button[type="submit"]')
    .evaluate((element) => getComputedStyle(element).transitionDuration);
  expect(['0.01ms', '1e-05s']).toContain(duration);
});
