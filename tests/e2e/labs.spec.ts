import { test, expect } from '@playwright/test';

// Labs (issue #1958) renders shorts from github.com/datum-labs/shorts at request time, so these
// tests check structure and behaviour rather than specific post counts.

test.describe('Labs index', () => {
  test('lists shorts with the Labs eyebrow and a post count', async ({ page }) => {
    const response = await page.goto('/labs');
    expect(response?.status()).toBe(200);
    await expect(page.getByRole('heading', { level: 1, name: 'Labs' })).toBeAttached();
    await expect(page.locator('.labs-post-card').first()).toBeVisible();
    await expect(page.locator('.labs-toolbar--count')).toHaveText(/^\s*\d+ posts?\s*$/);
  });

  test('a product filter narrows the list and keeps a shareable URL', async ({ page }) => {
    await page.goto('/labs');
    const filter = page.locator('[data-labs-filter="product"] a[href*="product="]').first();
    test.skip((await filter.count()) === 0, 'no short has a product yet');
    const name = (await filter.textContent())?.trim() ?? '';
    await filter.click();
    await expect(page).toHaveURL(/[?&]product=/);
    const eyebrows = page.locator('.labs-post-card--eyebrow');
    for (const text of await eyebrows.allTextContents()) {
      expect(text.trim().toLowerCase()).toBe(name.toLowerCase());
    }
  });

  test('a search with no match shows the empty state and no pagination', async ({ page }) => {
    await page.goto('/labs?q=zzzz-none');
    await expect(page.locator('.labs-index--empty')).toBeVisible();
    await expect(page.getByRole('link', { name: 'See all posts' })).toHaveAttribute(
      'href',
      '/labs'
    );
    await expect(page.locator('.blog-index-pagination')).toHaveCount(0);
  });

  test('search submits as a GET query', async ({ page }) => {
    await page.goto('/labs');
    const search = page.getByRole('searchbox', { name: 'Search Labs' });
    await search.fill('istio');
    await search.press('Enter');
    await expect(page).toHaveURL(/\/labs\?q=istio/);
  });
});

test.describe('Labs post', () => {
  test('renders the short with its sidebar TOC and tools', async ({ page }) => {
    const response = await page.goto('/labs/istio');
    expect(response?.status()).toBe(200);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      'Four ways to join Datum Compute to Istio Service Meshes'
    );
    const toc = page.locator('.blog-aside-toc');
    await expect(toc.getByRole('link', { name: 'Way 1: Sidecar + CONNECT' })).toHaveAttribute(
      'href',
      '#way-1-sidecar-connect'
    );
    await expect(page.locator('#way-1-sidecar-connect')).toBeAttached();
    await expect(page.getByRole('link', { name: 'Edit on GitHub' })).toHaveAttribute(
      'href',
      'https://github.com/datum-labs/shorts/blob/main/shorts/istio/short-istio.md'
    );
    // Figma 364:21942: "Labs / <product>" breadcrumb above the columns, no back link.
    const crumbs = page.getByRole('navigation', { name: 'Breadcrumb' });
    await expect(crumbs.getByRole('link', { name: 'Labs' })).toHaveAttribute('href', '/labs');
    await expect(crumbs.locator('[aria-current="page"]')).toHaveText('Datum Compute');
    await expect(page.getByRole('link', { name: 'Back to Labs' })).toHaveCount(0);
  });

  test('images load from the shorts repo', async ({ page }) => {
    await page.goto('/labs/istio');
    const src = await page.locator('.blog-article-content img').first().getAttribute('src');
    expect(src).toMatch(
      /^https:\/\/raw\.githubusercontent\.com\/datum-labs\/shorts\/main\/shorts\/istio\//
    );
  });

  test('serves the short as markdown', async ({ request }) => {
    const res = await request.get('/labs/istio.md');
    expect(res.status()).toBe(200);
    expect(res.headers()['content-type']).toContain('text/markdown');
    expect(await res.text()).toContain('# Four ways to join Datum Compute to Istio Service Meshes');
  });

  for (const slug of ['does-not-exist', 'alb-as-httpd']) {
    test(`returns 404 for /labs/${slug}`, async ({ request }) => {
      const res = await request.get(`/labs/${slug}`, { maxRedirects: 0 });
      expect(res.status()).toBe(404);
    });
  }
});

test.describe('Ask Patch (hidden)', () => {
  test('is not on /labs unless explicitly previewed', async ({ page }) => {
    await page.goto('/labs');
    await expect(page.locator('[data-patch-assistant]')).toHaveCount(0);
    await expect(page.getByRole('searchbox', { name: 'Search Labs' })).toBeVisible();
  });

  // The dev server (Playwright's webServer) allows the ?patch=1 preview; production never does.
  test('opens, chats and closes in the dev preview', async ({ page }) => {
    await page.goto('/labs?patch=1');
    const patch = page.locator('[data-patch-assistant]');
    await expect(patch).toHaveAttribute('data-state', 'idle');
    await expect(patch.locator('.patch-panel')).toBeHidden();

    await page.getByRole('button', { name: 'Search' }).click();
    await expect(patch).toHaveAttribute('data-state', 'open');
    const ask = page.getByRole('textbox', { name: 'Ask Patch' });
    await expect(ask).toBeFocused();

    await ask.fill('join compute to an istio service mesh');
    await page.getByRole('button', { name: 'Ask Patch' }).click();
    await expect(patch).toHaveAttribute('data-state', 'chat');
    const messages = patch.locator('.patch-message');
    await expect(messages).toHaveCount(2);
    await expect(messages.first()).toHaveText('join compute to an istio service mesh');

    await page.keyboard.press('Escape');
    await expect(patch).toHaveAttribute('data-state', 'idle');
    await expect(page.getByRole('button', { name: 'Search' })).toBeFocused();

    await page.getByRole('button', { name: 'Search' }).click();
    await page.getByRole('button', { name: 'Close Patch' }).click();
    await expect(patch).toHaveAttribute('data-state', 'idle');
  });
});

test.describe('Labs for agents and crawlers', () => {
  test('serves the index as markdown', async ({ request }) => {
    const res = await request.get('/labs.md');
    expect(res.status()).toBe(200);
    expect(res.headers()['content-type']).toContain('text/markdown');
    const body = await res.text();
    expect(body).toContain('# Datum Labs');
    expect(body).toContain('(https://www.datum.net/labs/istio)');
    expect(body).toContain('https://www.datum.net/labs/istio.md');
  });

  test('lists Labs in llms.txt and the sitemap', async ({ request }) => {
    expect(await (await request.get('/llms.txt')).text()).toContain(
      'https://www.datum.net/labs.md'
    );
    const sitemap = await (await request.get('/sitemap.xml')).text();
    expect(sitemap).toContain('<loc>https://www.datum.net/labs</loc>');
    expect(sitemap).toContain('<loc>https://www.datum.net/labs/istio</loc>');
  });
});
