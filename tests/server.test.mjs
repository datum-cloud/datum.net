// tests/server.test.mjs
//
// Integration tests against the actual production server (server.mjs serving
// a real `dist/` build) — the code path is-agentic.com scans in production.
// Playwright's e2e suite runs against `astro dev`, which doesn't exercise
// server.mjs at all, so these behaviors (Vary headers, the agent-friendly
// markdown 404, agent Link headers) need their own coverage here instead.
//
// Requires a prior `pnpm run build` (not run automatically — this suite is
// about verifying server.mjs's own logic, not paying for a full site build
// on every invocation). Run with:
//   pnpm run build && pnpm run test:server

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';

const PORT = process.env.TEST_SERVER_PORT || '4399';
const BASE_URL = `http://localhost:${PORT}`;
const DIST_CLIENT = new URL('../dist/client', import.meta.url);

let serverProcess;

before(async () => {
  if (!existsSync(DIST_CLIENT)) {
    throw new Error('dist/client not found — run `pnpm run build` before `pnpm run test:server`.');
  }

  serverProcess = spawn(process.execPath, ['./server.mjs'], {
    cwd: new URL('..', import.meta.url),
    env: { ...process.env, PORT, NODE_ENV: 'production' },
    stdio: 'pipe',
  });

  // Wait for the server to accept connections (healthz is unconditional).
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${BASE_URL}/healthz`);
      if (res.ok) return;
    } catch {
      // not up yet
    }
    await sleep(200);
  }
  throw new Error('server.mjs did not become ready within 15s');
});

after(() => {
  serverProcess?.kill();
});

test('nonexistent path returns a real 404 (not a 200 app-shell)', async () => {
  const res = await fetch(`${BASE_URL}/this-path-really-does-not-exist-xyz`);
  assert.equal(res.status, 404);
});

test('nonexistent path + Accept: text/markdown returns a markdown 404 body with recovery links', async () => {
  const res = await fetch(`${BASE_URL}/this-path-really-does-not-exist-xyz`, {
    headers: { Accept: 'text/markdown' },
  });
  assert.equal(res.status, 404);
  assert.match(res.headers.get('content-type') ?? '', /text\/markdown/);
  assert.match(res.headers.get('vary') ?? '', /Accept\b/);

  const body = await res.text();
  assert.match(body, /sitemap\.xml/);
  assert.match(body, /llms\.txt/);
  assert.match(body, /\/docs/);
});

test('HTML page response carries Vary: Accept (so a CDN keys on it, not just Accept-Encoding)', async () => {
  const res = await fetch(`${BASE_URL}/`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type') ?? '', /text\/html/);
  assert.match(res.headers.get('vary') ?? '', /Accept\b/);
});

test('markdown-negotiated page response also carries Vary: Accept', async () => {
  const res = await fetch(`${BASE_URL}/`, { headers: { Accept: 'text/markdown' } });
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type') ?? '', /text\/markdown/);
  assert.match(res.headers.get('vary') ?? '', /Accept\b/);
});

test('AI fetch agents accepting */* get markdown, keyed on User-Agent', async () => {
  const res = await fetch(`${BASE_URL}/`, {
    headers: { Accept: '*/*', 'User-Agent': 'Claude-User/1.0' },
  });
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type') ?? '', /text\/markdown/);
  assert.match(res.headers.get('vary') ?? '', /User-Agent/i);
});

test('AI fetch agents asking for HTML, and browsers accepting */*, still get HTML', async () => {
  const asksHtml = await fetch(`${BASE_URL}/`, {
    headers: { Accept: 'text/html', 'User-Agent': 'Claude-User/1.0' },
  });
  assert.match(asksHtml.headers.get('content-type') ?? '', /text\/html/);

  const browser = await fetch(`${BASE_URL}/`, {
    headers: { Accept: '*/*', 'User-Agent': 'Mozilla/5.0' },
  });
  assert.match(browser.headers.get('content-type') ?? '', /text\/html/);
});

test('HTML responses (plain, br, gzip, 304) all Vary on User-Agent', async () => {
  const variants = [
    { label: 'identity', headers: { 'Accept-Encoding': 'identity' } },
    { label: 'br', headers: { 'Accept-Encoding': 'br' } },
    { label: 'gzip', headers: { 'Accept-Encoding': 'gzip' } },
  ];
  for (const { label, headers } of variants) {
    const res = await fetch(`${BASE_URL}/`, { headers });
    assert.match(res.headers.get('content-type') ?? '', /text\/html/, label);
    assert.match(res.headers.get('vary') ?? '', /User-Agent/i, `${label} vary`);

    const etag = res.headers.get('etag');
    if (etag) {
      const cond = await fetch(`${BASE_URL}/`, { headers: { ...headers, 'If-None-Match': etag } });
      assert.equal(cond.status, 304, `${label} conditional`);
      assert.match(cond.headers.get('vary') ?? '', /User-Agent/i, `${label} 304 vary`);
    }
  }
});

test('AI fetch agents with an Accept that excludes markdown still get HTML', async () => {
  for (const accept of [
    'application/json',
    '*/*;q=0',
    'image/png',
    'text/*;q=0, */*;q=1',
    'text/markdown;q=0, */*',
  ]) {
    const res = await fetch(`${BASE_URL}/`, {
      headers: { Accept: accept, 'User-Agent': 'Claude-User/1.0' },
    });
    assert.match(res.headers.get('content-type') ?? '', /text\/html/, accept);
  }
});

test('AI fetch agents with no Accept or text/* get markdown', async () => {
  for (const accept of [undefined, 'text/*']) {
    const res = await fetch(`${BASE_URL}/`, {
      headers: { ...(accept && { Accept: accept }), 'User-Agent': 'Claude-User/1.0' },
    });
    assert.match(res.headers.get('content-type') ?? '', /text\/markdown/, String(accept));
  }
});

test('/openapi.json is valid OpenAPI with at least one documented path', async () => {
  const res = await fetch(`${BASE_URL}/openapi.json`);
  assert.equal(res.status, 200);
  const spec = await res.json();
  assert.match(spec.openapi, /^3\./);
  assert.ok(Object.keys(spec.paths).length > 0);
});

test('/api/openapi.yaml mirrors the same spec as YAML', async () => {
  const [{ parse }, res] = await Promise.all([
    import('yaml'),
    fetch(`${BASE_URL}/api/openapi.yaml`),
  ]);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type') ?? '', /yaml/);
  const spec = parse(await res.text());
  assert.match(spec.openapi, /^3\./);
  assert.ok(Object.keys(spec.paths).length > 0);
});

test('llms.txt has an explicit when-to-use section', async () => {
  const res = await fetch(`${BASE_URL}/llms.txt`);
  assert.equal(res.status, 200);
  const body = await res.text();
  assert.match(body, /## When to Use Datum/);
});

// .txt files (llms.txt, llms-full.txt, robots.txt) keep their URL across
// releases, so an immutable 1-year cache would pin agents and CDNs to a stale
// copy long after a deploy changes them. Both serving paths must revalidate:
// sirv (identity / no Accept-Encoding) and the pre-compressed .br/.gz handler.
for (const encoding of ['identity', 'br', 'gzip']) {
  test(`.txt files revalidate instead of caching immutably (Accept-Encoding: ${encoding})`, async () => {
    for (const path of ['/llms.txt', '/llms-full.txt', '/robots.txt']) {
      const res = await fetch(`${BASE_URL}${path}`, {
        headers: { 'Accept-Encoding': encoding },
      });
      assert.equal(res.status, 200, path);
      const cacheControl = res.headers.get('cache-control') ?? '';
      assert.doesNotMatch(cacheControl, /immutable/, `${path}: ${cacheControl}`);
      assert.match(cacheControl, /must-revalidate/, `${path}: ${cacheControl}`);
    }
  });
}

test('HTML responses advertise the OpenAPI spec via a service-desc Link header', async () => {
  const res = await fetch(`${BASE_URL}/`);
  assert.match(res.headers.get('link') ?? '', /openapi\.json.*rel="service-desc"/);
});

// --- Security guards (Nov 2026 findings) -----------------------------------
// fetch() normalizes `..` and `//` out of URLs, so these cases send the raw
// request-target with node:http, exactly as a hostile client would.

import { request as rawHttpRequest } from 'node:http';

function rawRequest(path, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = rawHttpRequest({ host: 'localhost', port: PORT, path, headers }, (res) => {
      let body = '';
      res.setEncoding('utf-8');
      res.on('data', (chunk) => (body += chunk));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }));
    });
    req.on('error', reject);
    req.end();
  });
}

test('markdown negotiation cannot read .md files outside dist/client via ../', async () => {
  // /../../README resolves to the repository README.md, two levels above dist/client.
  const res = await rawRequest('/../../README', { Accept: 'text/markdown' });
  assert.notEqual(res.status, 200, 'README.md outside the static root must not be served');
  assert.doesNotMatch(res.body, /datum/i);
});

test('trailing-slash redirect never points off-site for a //host/ path', async () => {
  for (const path of ['//evil.example/', '/\\evil.example/']) {
    const res = await rawRequest(path);
    assert.equal(res.status, 301, path);
    const location = res.headers.location ?? '';
    assert.ok(location.startsWith('/') && !location.startsWith('//'), `${path} -> ${location}`);
    assert.ok(!location.startsWith('/\\'), `${path} -> ${location}`);
  }
});

test('a Range with start > end does not crash the server', async () => {
  // Before the guard, sirv passed {start: 2, end: 1} to fs.createReadStream,
  // which throws synchronously and took the whole process down.
  const res = await rawRequest('/favicon.ico', { Range: 'bytes=2-1' });
  assert.equal(res.status, 200, 'an unsatisfiable range is ignored and the file served whole');

  const health = await fetch(`${BASE_URL}/healthz`);
  assert.equal(health.status, 200, 'server must still be up after the malformed Range');
});

test('a valid Range is still honoured', async () => {
  const res = await rawRequest('/favicon.ico', { Range: 'bytes=0-9' });
  assert.equal(res.status, 206);
  assert.equal(res.headers['content-range']?.startsWith('bytes 0-9/'), true);
});
