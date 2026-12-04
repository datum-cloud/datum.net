import { test, expect } from '@playwright/test';

// Coverage for the is-agentic.com readiness fixes. Vary-header and
// production-only 404 behavior (server.mjs, not exercised by `astro dev`)
// are covered separately in tests/server.test.mjs against a real build.

test.describe('Heading structure (Content without JavaScript)', () => {
  test('homepage has exactly one h1, and nothing heading-level appears before it', async ({
    page,
  }) => {
    await page.goto('/');

    // Excludes the dev-only Astro Dev Toolbar overlay (its own panels use
    // h1s like "Audit" / "Settings") — not real page content, and absent
    // from the production build is-agentic actually scans.
    const headingTags = await page.evaluate(() =>
      [...document.querySelectorAll('h1, h2, h3, h4, h5, h6')]
        .filter((el) => !el.closest('astro-dev-toolbar'))
        .map((el) => el.tagName.toLowerCase())
    );

    expect(headingTags[0]).toBe('h1');
    expect(headingTags.filter((tag) => tag === 'h1')).toHaveLength(1);
  });

  test('nav dropdown column labels are not heading elements', async ({ page }) => {
    await page.goto('/');

    // These are decorative mega-menu labels, not part of the content
    // outline — asserting the tag directly (not just visual position)
    // guards against a future h3 creeping back in.
    const tagNames = await page
      .locator('.nav-dropdown-title, .mobile-dropdown-title')
      .evaluateAll((els) => els.map((el) => el.tagName.toLowerCase()));

    expect(tagNames.length).toBeGreaterThan(0);
    for (const tag of tagNames) {
      expect(tag).not.toMatch(/^h[1-6]$/);
    }
  });

  test('the "What is Datum?" section has a real (if visually hidden) heading', async ({ page }) => {
    await page.goto('/');

    const heading = page.locator('#what-is-datum h2');
    await expect(heading).toHaveCount(1);
    await expect(heading).toHaveText('What is Datum?');
  });

  test('the Datum Platform pillars are real headings, not styled paragraphs', async ({ page }) => {
    await page.goto('/');

    // These were <p class="font-semibold"> — visually a heading, semantically
    // flat. Asserting the tag (not just visible text) guards against that
    // regressing back to a paragraph.
    const headings = page.locator('#datum-platform h3');
    await expect(headings).toHaveText([
      'A virtual backbone that goes everywhere. Yes, please!',
      'Deliver',
      'Build',
      'Connect',
      'Essentials',
    ]);
  });
});

test.describe('Agent-friendly 404 (HTML)', () => {
  test('404 page returns 404 status and links to recovery resources', async ({ page }) => {
    const response = await page.goto('/this-page-does-not-exist-e2e');
    expect(response?.status()).toBe(404);

    const recoveryLinks = page.locator('.page-404-recovery-links');
    await expect(recoveryLinks.locator('a[href="/sitemap.xml"]')).toBeVisible();
    await expect(recoveryLinks.locator('a[href="/llms.txt"]')).toBeVisible();
    await expect(recoveryLinks.locator('a[href="/docs"]')).toBeVisible();
  });
});

test.describe('OpenAPI spec published', () => {
  test('/openapi.json is a valid OpenAPI 3.x document with paths', async ({ request }) => {
    const response = await request.get('/openapi.json');
    expect(response.ok()).toBeTruthy();
    expect(response.headers()['content-type']).toContain('application/json');

    const spec = await response.json();
    expect(spec.openapi).toMatch(/^3\./);
    expect(Object.keys(spec.paths).length).toBeGreaterThan(0);
  });

  test('/api/openapi.yaml mirrors the JSON spec', async ({ request }) => {
    const response = await request.get('/api/openapi.yaml');
    expect(response.ok()).toBeTruthy();
    expect(response.headers()['content-type']).toContain('yaml');

    const body = await response.text();
    expect(body).toContain('openapi: 3.');
    expect(body).toContain('paths:');
  });
});

test.describe('Agent instruction / when-to-use', () => {
  test('llms.txt has an explicit when-to-use section', async ({ request }) => {
    const response = await request.get('/llms.txt');
    expect(response.ok()).toBeTruthy();

    const body = await response.text();
    expect(body).toContain('## When to Use Datum');
    expect(body).toContain('How an agent should call Datum');
  });
});

test.describe('REST typed error model', () => {
  test('OpenAPI spec documents a typed RFC 9457 Problem schema on 4xx/5xx responses', async ({
    request,
  }) => {
    const response = await request.get('/openapi.json');
    const spec = await response.json();

    const problemSchema = spec.components?.schemas?.Problem;
    expect(problemSchema).toBeTruthy();
    expect(problemSchema.required).toEqual(expect.arrayContaining(['type', 'title', 'status']));

    for (const path of ['/api/v1/roadmap/backlog-meta', '/api/roadmap/backlog-meta']) {
      const backlogResponses = spec.paths[path].get.responses;
      expect(backlogResponses['429']).toBeTruthy();
      expect(backlogResponses['500']).toBeTruthy();
      for (const status of ['429', '500']) {
        const content = backlogResponses[status].content['application/problem+json'];
        expect(content.schema.$ref).toBe('#/components/schemas/Problem');
      }
    }
  });

  test('a rate-limited response body is a well-formed RFC 9457 problem object', async ({
    request,
  }) => {
    // Exhaust the endpoint's window (limit 20 / 10s — see src/libs/rateLimit.ts)
    // with margin for a stray request from another test sharing the dev server.
    // The canonical and deprecated-alias paths share one budget (same resource).
    let last;
    for (let i = 0; i < 25; i++) {
      last = await request.get('/api/v1/roadmap/backlog-meta');
      if (last.status() === 429) break;
    }

    expect(last?.status()).toBe(429);
    expect(last?.headers()['content-type']).toContain('application/problem+json');
    expect(last?.headers()['retry-after']).toMatch(/^\d+$/);

    const body = await last?.json();
    expect(body.status).toBe(429);
    expect(typeof body.title).toBe('string');
  });
});

test.describe('REST versioning / deprecation policy', () => {
  test('OpenAPI declares a major-version URL path and lifecycle extension', async ({ request }) => {
    const response = await request.get('/openapi.json');
    const spec = await response.json();

    expect(spec['x-api-lifecycle']?.current_major_version).toBe('v1');
    expect(spec.paths['/api/v1/roadmap/backlog-meta']).toBeTruthy();
    expect(spec.paths['/api/roadmap/backlog-meta'].get.deprecated).toBe(true);
    expect(spec.info.description).toContain('/api/v1');
    expect(spec.info.description).toContain('Deprecation');
    expect(spec.info.description).toContain('Sunset');
  });

  test('the canonical versioned path serves the resource with an API-Version header', async ({
    request,
  }) => {
    const response = await request.get('/api/v1/roadmap/backlog-meta');
    expect(response.ok()).toBeTruthy();
    expect(response.headers()['api-version']).toBe('1');

    const body = await response.json();
    expect(typeof body.isRefreshing).toBe('boolean');
  });

  test('the deprecated alias serves the same resource but signals deprecation on the wire', async ({
    request,
  }) => {
    const response = await request.get('/api/roadmap/backlog-meta');
    expect(response.ok()).toBeTruthy();

    const headers = response.headers();
    expect(headers['deprecation']).toMatch(/^@\d+$/);
    expect(headers['link']).toContain('/api/v1/roadmap/backlog-meta');
    expect(headers['link']).toContain('rel="successor-version"');

    const body = await response.json();
    expect(typeof body.isRefreshing).toBe('boolean');
  });
});

test.describe('Rate limit response headers', () => {
  test('/api/v1/roadmap/backlog-meta returns standard RateLimit-* headers', async ({ request }) => {
    const response = await request.get('/api/v1/roadmap/backlog-meta');
    const headers = response.headers();

    expect(headers['ratelimit-limit']).toMatch(/^\d+$/);
    expect(headers['ratelimit-remaining']).toMatch(/^\d+$/);
    expect(headers['ratelimit-reset']).toMatch(/^\d+$/);
  });
});

test.describe('MCP server manifest', () => {
  test('server.json, the well-known server card, and its clean alias agree, and none claims an unreachable remote', async ({
    request,
  }) => {
    const [serverJsonRes, wellKnownRes, aliasRes] = await Promise.all([
      request.get('/server.json'),
      request.get('/.well-known/mcp/server-card.json'),
      request.get('/mcp/server-card'),
    ]);

    expect(wellKnownRes.headers()['content-type']).toContain('application/mcp-server-card+json');
    expect(aliasRes.headers()['content-type']).toContain('application/mcp-server-card+json');

    const [serverJson, wellKnown, alias] = await Promise.all([
      serverJsonRes.json(),
      wellKnownRes.json(),
      aliasRes.json(),
    ]);

    expect(wellKnown).toEqual(alias);
    expect(serverJson.name).toBe(wellKnown.name);
    expect(serverJson.version).toBe(wellKnown.version);

    // Regression guard: an earlier version of this manifest advertised a
    // `remotes` entry at a hostname that doesn't resolve at all. Until a real
    // hosted Streamable HTTP transport ships, this manifest must not claim one.
    for (const manifest of [serverJson, wellKnown]) {
      expect(manifest.remotes).toBeUndefined();
      expect(JSON.stringify(manifest)).not.toContain('mcp.datum.net');
      expect(manifest.packages?.[0]?.transport?.type).toBe('stdio');
    }
  });

  test('.well-known/ai-catalog.json points at the MCP server card', async ({ request }) => {
    const response = await request.get('/.well-known/ai-catalog.json');
    expect(response.headers()['content-type']).toContain('application/ai-catalog+json');

    const catalog = await response.json();
    expect(catalog.entries[0].url).toBe('https://www.datum.net/mcp/server-card');
    expect(catalog.entries[0].type).toBe('application/mcp-server-card+json');
  });

  test('.well-known/ard.json serves the same valid catalog with trust manifests', async ({
    request,
  }) => {
    const ard = await (await request.get('/.well-known/ard.json')).json();
    const legacy = await (await request.get('/.well-known/ai-catalog.json')).json();
    expect(ard).toEqual(legacy);

    for (const entry of ard.entries) {
      expect(entry.identifier).toMatch(/^urn:air:/);
      expect(entry.displayName).toBeTruthy();
      expect(entry.type).toBeTruthy();
      expect(Boolean(entry.url) !== Boolean(entry.data)).toBe(true);
      // ARD §4.5.1: trust domain must match the urn:air publisher segment.
      expect(entry.trustManifest.identity).toBe(`did:web:${entry.identifier.split(':')[2]}`);
    }
  });
});

test.describe('Organization schema completeness', () => {
  test('homepage Organization JSON-LD includes address and a contactPoint email', async ({
    page,
  }) => {
    await page.goto('/');

    const orgSchema = await page.evaluate(() => {
      const scripts = [...document.querySelectorAll('script[type="application/ld+json"]')];
      for (const script of scripts) {
        try {
          const data = JSON.parse(script.textContent || '{}');
          const graph = Array.isArray(data['@graph']) ? data['@graph'] : [data];
          const org = graph.find((n: { '@type'?: string }) => n['@type'] === 'Organization');
          if (org) return org;
        } catch {
          // not JSON, skip
        }
      }
      return null;
    });

    expect(orgSchema).toBeTruthy();
    expect(orgSchema.address).toMatchObject({
      '@type': 'PostalAddress',
      addressCountry: 'US',
    });
    expect(orgSchema.address.streetAddress).toBeTruthy();
    expect(orgSchema.address.postalCode).toBeTruthy();
    expect(orgSchema.contactPoint.email).toBe('support@datum.net');
  });
});

test.describe('Developer resources page', () => {
  test('/developers exists, is titled with the product name, and links every named resource category', async ({
    page,
  }) => {
    const response = await page.goto('/developers');
    expect(response?.ok()).toBeTruthy();
    await expect(page).toHaveTitle(/Datum/);
    await expect(page.locator('h1')).toHaveText('Datum Developer Resources');

    for (const label of [
      'OpenAPI spec',
      'Agents overview',
      'Auth docs',
      'MCP server',
      'CLI (datumctl)',
      'Rate limits',
      'Changelog',
      'Roadmap',
      'Status',
    ]) {
      await expect(page.getByText(label, { exact: true })).toBeVisible();
    }

    // Regression guard: neither exists as real, distinct published content
    // today (confirmed against datum.net/docs) — a card that leads to
    // nothing is worse for discoverability than not having the card. See
    // the header comment in src/pages/developers.astro.
    await expect(page.getByText('API docs', { exact: true })).toHaveCount(0);
    await expect(page.getByText('Developer portal', { exact: true })).toHaveCount(0);
  });

  test('the resource grid has no incomplete-row gap at the 3-column breakpoint', async ({
    page,
  }) => {
    // developers-grid's dividers come from the container's own background
    // showing through 1px gaps — an incomplete last row leaves empty cells
    // with nothing covering that background, rendering as a solid gray
    // block. developers.astro stretches the last card to fill the
    // remainder; assert it actually did by checking the last card is wider
    // than a normal (single-column) card at the lg breakpoint.
    await page.setViewportSize({ width: 1280, height: 1200 });
    await page.goto('/developers');

    const items = page.locator('.developers-grid > a');
    const count = await items.count();
    const firstBox = await items.first().boundingBox();
    const lastBox = await items.last().boundingBox();
    expect(firstBox).not.toBeNull();
    expect(lastBox).not.toBeNull();

    if (count % 3 !== 0) {
      expect(lastBox!.width).toBeGreaterThan(firstBox!.width * 1.5);
    } else {
      expect(lastBox!.width).toBeCloseTo(firstBox!.width, -1);
    }
  });

  test('/developers is listed in llms.txt and sitemap.xml', async ({ request }) => {
    const [llmsRes, sitemapRes] = await Promise.all([
      request.get('/llms.txt'),
      request.get('/sitemap.xml'),
    ]);

    expect(await llmsRes.text()).toContain('https://www.datum.net/developers');
    expect(await sitemapRes.text()).toContain('<loc>https://www.datum.net/developers</loc>');
  });
});

test.describe('Developer resource discoverability', () => {
  test('.well-known/api-catalog points at real, resolving service-desc URLs', async ({
    request,
  }) => {
    const response = await request.get('/.well-known/api-catalog');
    const catalog = await response.json();

    const hrefs = catalog.linkset.flatMap((entry: Record<string, { href: string }[]>) =>
      Object.values(entry)
        .flat()
        .map((link) => (typeof link === 'string' ? link : link.href))
        .filter(Boolean)
    );

    // The old service-desc for api.datum.net pointed at a retired page that
    // silently redirects to the generic docs home — assert it's gone.
    expect(hrefs).not.toContain('https://www.datum.net/docs/api/reference/');

    const siteEntry = catalog.linkset.find(
      (e: { anchor: string }) => e.anchor === 'https://www.datum.net'
    );
    expect(siteEntry['service-desc'][0].href).toBe('https://www.datum.net/openapi.json');

    const serviceDocHrefs = siteEntry['service-doc'].map((l: { href: string }) => l.href);
    expect(serviceDocHrefs).toContain('https://www.datum.net/developers');
  });

  test('the datum-docs agent skill has no known-dead links and a matching digest', async ({
    request,
  }) => {
    const skillResponse = await request.get('/.well-known/agent-skills/datum-docs/SKILL.md');
    const body = await skillResponse.text();

    expect(body).not.toContain('/docs/api/reference');
    expect(body).not.toContain('/docs/quickstart/');

    const indexResponse = await request.get('/.well-known/agent-skills/index.json');
    const index = await indexResponse.json();
    const entry = index.skills.find((s: { name: string }) => s.name === 'datum-docs-search');

    const crypto = await import('node:crypto');
    const actualDigest = `sha256:${crypto.createHash('sha256').update(body).digest('hex')}`;
    expect(entry.digest).toBe(actualDigest);
  });
});

test.describe('WebMCP site tools', () => {
  type Tool = { name: string; execute: (args: { path: string }) => Promise<unknown> };

  // Chromium has no WebMCP implementation to call into, so install a minimal
  // document.modelContext that records registered tools before the page runs.
  const registerTools = async (page: import('@playwright/test').Page) => {
    await page.addInitScript(() => {
      const tools: Record<string, unknown> = {};
      (window as unknown as { __tools: typeof tools }).__tools = tools;
      Object.defineProperty(document, 'modelContext', {
        configurable: true,
        value: {
          registerTool: (tool: { name: string }) => {
            tools[tool.name] = tool;
          },
        },
      });
    });
    await page.goto('/');
  };

  const call = (page: import('@playwright/test').Page, name: string, path: string) =>
    page.evaluate(
      async ({ name, path }) => {
        const tool = (window as unknown as { __tools: Record<string, Tool> }).__tools[name];
        try {
          return { ok: true, value: await tool.execute({ path }) };
        } catch (error) {
          return { ok: false, error: String(error) };
        }
      },
      { name, path }
    );

  const OFF_SITE_PATHS = [
    'https://evil.example/',
    '//evil.example/',
    '/\\evil.example',
    '\\\\evil.example',
    '/\t/evil.example',
    'javascript:alert(1)',
  ];

  test('registers read-only tools through document.modelContext', async ({ page }) => {
    await registerTools(page);
    const names = await page.evaluate(() =>
      Object.keys((window as unknown as { __tools: object }).__tools)
    );
    expect(names).toEqual(expect.arrayContaining(['search_docs', 'get_page_content', 'navigate']));
  });

  for (const toolName of ['navigate', 'get_page_content']) {
    test(`${toolName} rejects off-site destinations`, async ({ page }) => {
      await registerTools(page);
      for (const path of OFF_SITE_PATHS) {
        const result = await call(page, toolName, path);
        expect(result, path).toMatchObject({ ok: false });
      }
      expect(new URL(page.url()).origin).toBe('http://localhost:4321');
    });
  }

  test('get_page_content still reads /pricing', async ({ page }) => {
    await registerTools(page);
    const result = await call(page, 'get_page_content', '/pricing');
    expect(result).toMatchObject({ ok: true, value: { path: '/pricing' } });
  });

  test('get_page_content sends its Markdown request to this origin only', async ({ page }) => {
    await registerTools(page);
    const requested: string[] = [];
    page.on('request', (request) => requested.push(request.url()));

    // "/.//evil.example/x" resolves on this origin, but its pathname starts
    // with "//", which a bare fetch(pathname) would send to evil.example.
    // Query and fragment must also be dropped from the Markdown request.
    await call(page, 'get_page_content', '/.//evil.example/x?token=1#frag');

    const markdownRequests = requested.filter((url) => url.includes('.md'));
    expect(markdownRequests.length).toBeGreaterThan(0);
    for (const url of markdownRequests) {
      const parsed = new URL(url);
      expect(parsed.origin).toBe('http://localhost:4321');
      expect(parsed.search).toBe('');
      expect(parsed.pathname.endsWith('.md')).toBe(true);
    }
    expect(requested.some((url) => new URL(url).hostname === 'evil.example')).toBe(false);
  });

  test('navigate still allows /pricing', async ({ page }) => {
    await registerTools(page);
    await Promise.all([
      page.waitForURL('**/pricing'),
      call(page, 'navigate', '/pricing').catch(() => undefined),
    ]);
    expect(new URL(page.url()).pathname).toBe('/pricing');
  });
});

test.describe('orank round 2: discovery metadata', () => {
  test('every llms.txt page link resolves on this origin', async ({ request }) => {
    const body = await (await request.get('/llms.txt')).text();
    const urls = [...body.matchAll(/\]\((https?:\/\/[^)\s]+)\)/g)].map((m) => new URL(m[1]));
    const siteHost = urls[0].hostname;
    // /docs/* is proxied to Mintlify by server.mjs only, so it 404s on the Astro dev server.
    const paths = urls
      .filter((url) => url.hostname === siteHost && !url.pathname.startsWith('/docs'))
      .map((url) => url.pathname);

    expect(paths.length).toBeGreaterThan(5);
    for (const path of new Set(paths)) {
      const res = await request.get(path, { maxRedirects: 0 });
      expect(res.status(), path).toBeLessThan(400);
    }
  });

  test('blog has its own llms.txt, linked from the root index', async ({ request }) => {
    const root = await (await request.get('/llms.txt')).text();
    expect(root).toContain('/blog/llms.txt');

    const res = await request.get('/blog/llms.txt');
    expect(res.status()).toBe(200);
    expect(await res.text()).toMatch(/^# Datum Blog/);
  });

  test('MCP server card fits the schema: short description plus an icon', async ({ request }) => {
    const card = await (await request.get('/.well-known/mcp/server-card.json')).json();
    expect(card.description.length).toBeLessThanOrEqual(100);
    expect(card.icons?.[0]?.src).toMatch(/^https:\/\//);
  });

  test('api-catalog lists its APIs as item entries (RFC 9727)', async ({ request }) => {
    const catalog = await (await request.get('/.well-known/api-catalog')).json();
    const items = catalog.linkset[0].item;
    expect(items.map((i: { href: string }) => i.href)).toContain(
      'https://www.datum.net/openapi.json'
    );
  });

  test('served markdown opens with title, description and canonical frontmatter', async ({
    request,
  }) => {
    const body = await (await request.get('/events.md')).text();
    expect(body).toMatch(
      /^---\ntitle: ".+"\n(description: ".+"\n)?canonical: "https:\/\/.+"\n---\n/
    );
  });
});

test.describe('orank round 3: discovery', () => {
  test('robots.txt points at a schemamap whose feeds exist', async ({ request }) => {
    const robots = await (await request.get('/robots.txt')).text();
    expect(robots).toMatch(/^Schemamap: https:\/\/www\.datum\.net\/schemamap\.xml$/m);

    const map = await (await request.get('/schemamap.xml')).text();
    expect(map).toContain('xmlns:sf="http://schema.org/schemas/schemafeed/0.1"');
    const feeds = [...map.matchAll(/<loc>https:\/\/www\.datum\.net(\/[^<]+)<\/loc>/g)].map(
      (m) => m[1]
    );
    expect(feeds.length).toBeGreaterThan(0);
    for (const path of feeds) {
      expect((await request.get(path)).status(), path).toBe(200);
    }
  });

  test('homepage JSON-LD carries product terms for brand search', async ({ request }) => {
    const html = await (await request.get('/')).text();
    expect(html).toContain('"knowsAbout"');
    expect(html).toContain('"keywords"');
  });
});
