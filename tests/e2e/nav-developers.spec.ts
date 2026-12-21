import { test, expect } from '@playwright/test';

// Developers mega-menu (Figma 486:36387): described links, Labs, "Latest in Labs" card,
// and a footer row with Developers home + live status.
test.describe('Developers nav dropdown', () => {
  test.beforeEach(async ({ page }) => {
    await page.route('https://api.hyperping.io/**', (route) =>
      route.fulfill({ json: { indicator: 'up', uptime: '99.990%' } })
    );
    await page.setViewportSize({ width: 1440, height: 900 });
  });

  const openMenu = async (page: import('@playwright/test').Page) => {
    const item = page
      .locator('.nav-menu-item')
      .filter({ has: page.locator('.nav-menu-link', { hasText: /^\s*Developers\s*$/ }) })
      .first();
    await item.hover();
    const menu = item.locator('.nav-dropdown-menu');
    await expect(menu).toBeVisible();
    return menu;
  };

  test('lists described links, including Labs', async ({ page }) => {
    await page.goto('/');
    const menu = await openMenu(page);
    const labs = menu.getByRole('link', { name: /^Labs\b/ });
    await expect(labs).toHaveAttribute('href', '/labs');
    await expect(labs).toContainText('Lab-tested patterns in the wild');
    await expect(menu.getByRole('link', { name: /^Docs\b/ })).toContainText(
      'Concepts and API reference'
    );
    await expect(menu.getByRole('link', { name: /^datumctl\b/ })).toContainText('The CLI');
  });

  test('shows the latest Labs short', async ({ page }) => {
    await page.goto('/labs');
    const menu = await openMenu(page);
    await expect(menu.getByText('Latest in Labs')).toBeVisible();
    const card = menu.locator('.nav-labs-card');
    await expect(card).toHaveAttribute('href', /^\/labs\/[a-z0-9-]+$/);
    await expect(card.locator('.nav-labs-card--title')).not.toBeEmpty();
  });

  test('footer links Developers home and shows live status', async ({ page }) => {
    await page.goto('/');
    const menu = await openMenu(page);
    await expect(menu.getByRole('link', { name: /Developers home/ })).toHaveAttribute(
      'href',
      '/developers'
    );
    const status = menu.locator('[data-nav-status]');
    await expect(status).toHaveAttribute('href', 'https://www.datumstatus.net');
    await expect(status).toContainText('All systems normal');
  });
});
