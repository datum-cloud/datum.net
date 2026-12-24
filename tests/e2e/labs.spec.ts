import { readFile } from 'node:fs/promises';
import { test, expect, type Page } from '@playwright/test';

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
    const filter = page.locator('[data-labs-filter="product"] a[href^="/labs/product/"]').first();
    test.skip((await filter.count()) === 0, 'no short has a product yet');
    const name = (await filter.textContent())?.trim() ?? '';
    await filter.click();
    await expect(page).toHaveURL(/\/labs\/product\/[^/?]+$/);
    const eyebrows = page.locator('.labs-post-card--eyebrow');
    for (const text of await eyebrows.allTextContents()) {
      expect(text.trim().toLowerCase()).toBe(name.toLowerCase());
    }
  });

  test('search inside a product stays on the product page', async ({ page }) => {
    await page.goto('/labs/product/datum-compute');
    const search = page.getByRole('searchbox', { name: 'Search Labs' });
    await search.fill('istio');
    await search.press('Enter');
    await expect(page).toHaveURL(/\/labs\/product\/datum-compute\?q=istio$/);
  });

  test('old filter parameters redirect to the paths and keep the rest', async ({ request }) => {
    for (const [from, to] of [
      ['/labs?product=datum-compute&sort=oldest', '/labs/product/datum-compute?sort=oldest'],
      ['/labs?ecosystem=istio', '/labs/ecosystem/istio'],
      ['/labs/ecosystem/istio?product=compute', '/labs/product/compute?ecosystem=istio'],
    ]) {
      const response = await request.get(from, { maxRedirects: 0 });
      expect(response.status()).toBe(301);
      expect(response.headers().location).toBe(to);
    }
  });

  test('an unknown product or ecosystem is a 404', async ({ request }) => {
    expect((await request.get('/labs/product/zzzz-none')).status()).toBe(404);
    expect((await request.get('/labs/ecosystem/zzzz-none')).status()).toBe(404);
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
  // The Patch backend is faked: these tests cover the panel, not the answers.
  const sse = (...events: object[]) => ({
    contentType: 'text/event-stream',
    body: events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(''),
  });
  const reply = (html: string, short?: string) =>
    sse(
      ...(short ? [{ type: 'context', short }] : []),
      { type: 'text_delta', text: 'raw' },
      { type: 'done', state: 'completed', html }
    );

  async function openPatch(page: Page, question: string) {
    await page.goto('/labs?patch=1');
    await page.getByRole('button', { name: 'Search' }).click();
    await page.getByRole('textbox', { name: 'Ask Patch' }).fill(question);
    await page.getByRole('button', { name: 'Ask Patch' }).click();
    return page.locator('[data-patch-assistant]');
  }

  test.beforeEach(async ({ page }) => {
    await page.route('**/api/recaptcha-site-key', (route) => route.fulfill({ json: {} }));
  });

  test('opens, chats and closes in the dev preview', async ({ page }) => {
    const sent: { contextId: string; text: string; start: boolean; seen: string[] }[] = [];
    await page.route('**/api/labs/patch', (route) => {
      sent.push(route.request().postDataJSON());
      return route.fulfill(reply('<p>See <a href="/labs/istio">Istio</a></p>', 'istio'));
    });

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
    await expect(messages.last().getByRole('link', { name: 'Istio' })).toBeVisible();

    // A follow-up continues the conversation and says which short Patch already has.
    await page.getByRole('textbox', { name: 'Message Patch' }).fill('and with ambient?');
    await page.keyboard.press('Enter');
    await expect(messages).toHaveCount(4);
    await expect.poll(() => sent.length).toBe(2);
    expect(sent[0]).toMatchObject({ start: true, seen: [] });
    expect(sent[1]).toMatchObject({ start: false, seen: ['istio'], text: 'and with ambient?' });
    expect(sent[1].contextId).toBe(sent[0].contextId);

    await page.keyboard.press('Escape');
    await expect(patch).toHaveAttribute('data-state', 'idle');
    await expect(page.getByRole('button', { name: 'Search' })).toBeFocused();

    await page.getByRole('button', { name: 'Search' }).click();
    await page.getByRole('button', { name: 'Close Patch' }).click();
    await expect(patch).toHaveAttribute('data-state', 'idle');
  });

  test('a finished answer can be asked again and downloaded', async ({ page }) => {
    const sent: { text: string }[] = [];
    let release = () => {};
    await page.route('**/api/labs/patch', async (route) => {
      sent.push(route.request().postDataJSON());
      if (sent.length === 2) await new Promise<void>((resolve) => (release = resolve));
      await route.fulfill(reply('<p>An answer</p>'));
    });
    const patch = await openPatch(page, 'hello');
    const again = patch.getByRole('button', { name: 'Ask again' });

    const download = page.waitForEvent('download');
    await patch.getByRole('button', { name: 'Download answer' }).click();
    const file = await download;
    expect(file.suggestedFilename()).toBe('patch-answer.md');
    expect(await readFile(await file.path(), 'utf8')).toBe('raw\n');

    await again.click();
    await expect.poll(() => sent.map((turn) => turn.text)).toEqual(['hello', 'hello']);
    await expect(again).toBeDisabled(); // one turn at a time
    release();
    await expect(patch.locator('.patch-message')).toHaveCount(4);
    await expect(again).toHaveCount(2);
    await expect(again.first()).toBeEnabled();
  });

  test('a failed turn explains itself and can be retried', async ({ page }) => {
    let calls = 0;
    await page.route('**/api/labs/patch', (route) =>
      ++calls === 1
        ? route.fulfill({ status: 429, headers: { 'Retry-After': '12' }, body: '{}' })
        : route.fulfill(reply('<p>Back again</p>'))
    );
    const patch = await openPatch(page, 'hello');
    await expect(patch.locator('.patch-message--patch')).toContainText('Try again in 12 seconds');
    await patch.getByRole('button', { name: 'Try again' }).click();
    await expect(patch.locator('.patch-message--patch')).toHaveText('Back again');
    await expect(patch.locator('.patch-message')).toHaveCount(2);
  });

  test('an answer cut off midway keeps its text and offers a retry', async ({ page }) => {
    await page.route('**/api/labs/patch', (route) =>
      route.fulfill(sse({ type: 'text_delta', text: 'Half an ans' }))
    );
    const patch = await openPatch(page, 'hello');
    await expect(patch.locator('.patch-message--patch')).toContainText('Half an ans');
    await expect(patch.getByRole('button', { name: 'Try again' })).toBeVisible();
  });

  test('Stop ends a turn and lets the visitor send again', async ({ page }) => {
    await page.route('**/api/labs/patch', () => {}); // never answers
    const patch = await openPatch(page, 'hello');
    await expect(patch.getByRole('button', { name: 'Send' })).toBeHidden();
    await patch.getByRole('button', { name: 'Stop' }).click();
    await expect(patch.locator('.patch-message--patch')).toContainText('Stopped.');
    await expect(patch.getByRole('button', { name: 'Send' })).toBeVisible();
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
