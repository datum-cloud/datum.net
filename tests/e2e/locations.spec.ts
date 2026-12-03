import { test, expect } from '@playwright/test';

// The service picker is how visitors (and their agents) check where a Datum service
// runs. These checks do not name cities: the data comes from the platform API when
// credentials are set and from locations.json otherwise.

test.describe('Network locations: service picker', () => {
  test('picking a service gives every city a tick or a cross and carries it to the region page', async ({
    page,
  }) => {
    await page.goto('/locations');

    const cities = page.locator('.locations-list--item');
    const cityCount = await cities.count();
    expect(cityCount).toBeGreaterThan(0);
    // Nothing picked yet: no verdicts shown.
    await expect(page.locator('.locations-list--status:visible')).toHaveCount(0);

    await page.locator('#locations-service-trigger').click();
    await page.locator('.service-select--option', { hasText: 'DNS' }).click();
    await expect(page.locator('#locations-service-trigger')).toContainText('DNS');

    // Exactly one verdict per city, never zero (a silent gap) or two.
    await expect(page.locator('.locations-list--status:visible')).toHaveCount(cityCount);

    const na = page.locator('a.locations-list--header-row[href^="/locations/na"]');
    await expect(na).toHaveAttribute('href', '/locations/na?service=dns-networking-miloapis-com');
    await na.click();

    await expect(page).toHaveURL(/\/locations\/na\?service=dns-networking-miloapis-com$/);
    // The picked service is the first column, right after the city.
    await expect(page.locator('.region-table thead th[scope="col"]').nth(1)).toHaveText('DNS');
  });

  test('the region page shows the full matrix, or the picked service first and alone', async ({
    page,
  }) => {
    await page.goto('/locations/eu');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Region: Europe');

    const headers = page.locator('.region-table thead th[scope="col"]');
    const serviceCount = (await headers.count()) - 1;
    expect(serviceCount).toBeGreaterThan(1);
    const rows = page.locator('.region-table tbody tr');
    const rowCount = await rows.count();
    expect(rowCount).toBeGreaterThan(0);
    await expect(page.locator('.region-table .availability-badge:visible')).toHaveCount(
      rowCount * serviceCount
    );
    // Compute is not first in the default order, so moving it first is a real change.
    await expect(headers.nth(1)).not.toHaveText('Compute');

    await page.goto('/locations/eu?service=compute');
    // Same columns, Compute moved next to the city; only it carries verdicts.
    await expect(headers).toHaveCount(serviceCount + 1);
    await expect(headers.nth(1)).toHaveText('Compute');
    await expect(page.locator('.region-table .availability-badge:visible')).toHaveCount(rowCount);
    for (let i = 0; i < rowCount; i++) {
      await expect(rows.nth(i).locator('td').first().locator('.availability-badge')).toHaveCount(1);
    }
  });

  test('an unknown region is a 404, not an empty table', async ({ page }) => {
    await page.goto('/locations/atlantis');
    await expect(page).toHaveURL(/\/404$/);
  });
});
