import { test, expect } from '@playwright/test';

// The service picker is how visitors (and their agents) check where a Datum service
// runs. These checks do not name cities: the data comes from the platform API when
// credentials are set and from locations.json otherwise.

test.describe('Network locations: service picker', () => {
  test('picking a service gives every city a tick or a cross', async ({ page }) => {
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
  });

  test('a region page always shows every service, whatever was picked on /locations', async ({
    page,
  }) => {
    await page.goto('/locations');
    await page.locator('#locations-service-trigger').click();
    await page.locator('.service-select--option', { hasText: 'Compute' }).click();

    // The pick stays on /locations: the region link does not carry it.
    const eu = page.locator('a.locations-list--header-row[href^="/locations/eu"]');
    await expect(eu).toHaveAttribute('href', '/locations/eu');
    await eu.click();
    await expect(page).toHaveURL(/\/locations\/eu$/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Region: Europe');

    const headers = page.locator('.region-table thead th[scope="col"]');
    const serviceCount = (await headers.count()) - 1;
    expect(serviceCount).toBeGreaterThan(1);
    const rowCount = await page.locator('.region-table tbody tr').count();
    expect(rowCount).toBeGreaterThan(0);
    // Every city against every service: one verdict per cell.
    await expect(page.locator('.region-table .availability-badge:visible')).toHaveCount(
      rowCount * serviceCount
    );
    const fullHeaders = await headers.allTextContents();

    // An old link with ?service= still gets the full table, in the same order.
    await page.goto('/locations/eu?service=compute');
    expect(await headers.allTextContents()).toEqual(fullHeaders);
    await expect(page.locator('.region-table .availability-badge:visible')).toHaveCount(
      rowCount * serviceCount
    );
  });

  test('an unknown region is a 404, not an empty table', async ({ page }) => {
    await page.goto('/locations/atlantis');
    await expect(page).toHaveURL(/\/404$/);
  });
});
