// While Strapi denies `blogType`, readers must still get the categories from the complete
// fallback copy: without them /blog/category/{slug} redirects to /404. These tests run the
// real fetchers against a file cache in a temp folder; only Strapi's answers are faked.
import { after, afterEach, before, beforeEach, describe, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createServer, type ViteDevServer } from 'vite';

type Articles = typeof import('../src/libs/strapi/articles.ts');
type Runtime = typeof import('../src/libs/strapi/_runtime.ts');

const root = resolve(import.meta.dirname, '..');
const guides = { name: 'Guides', slug: 'guides' };
const news = { name: 'News', slug: 'news' };

let vite: ViteDevServer;
let dir: string;
let articles: Articles;
let runtime: Runtime;

const article = (slug: string, fields: object = {}) => ({
  documentId: `id-${slug}`,
  slug,
  title: `Title ${slug}`,
  blogType: guides,
  ...fields,
});

const denied = (index: number, ...field: (string | number)[]) => ({
  message: 'Forbidden access',
  path: ['articles', index, ...field],
  extensions: { code: 'FORBIDDEN' },
});

function strapiAnswers(entries: object[], errors?: object[]): void {
  mock.method(
    globalThis,
    'fetch',
    async () => new Response(JSON.stringify({ data: { articles: entries }, errors }))
  );
}

/** What the fallback driver holds for a key, or null. */
const readFallback = (key: string) =>
  runtime.cache.getFallback<ReturnType<typeof article> | ReturnType<typeof article>[]>(key);

/** Store a value only as fallback: `cache.delete` keeps the fallback copy by design. */
async function seedFallback(key: string, value: unknown): Promise<void> {
  await runtime.cache.set(key, value);
  await runtime.cache.delete(key);
}

before(async () => {
  // The cache folders are relative to the working directory.
  dir = await mkdtemp(join(tmpdir(), 'denied-fields-'));
  process.chdir(dir);
  delete process.env.REDIS_URL;
  process.env.STRAPI_URL = 'https://strapi.test';
  process.env.STRAPI_TOKEN = 'test';

  vite = await createServer({
    root,
    configFile: false,
    envFile: false,
    logLevel: 'error',
    appType: 'custom',
    cacheDir: join(dir, 'vite'),
    optimizeDeps: { noDiscovery: true },
    server: { middlewareMode: true, ws: false, watch: null },
    resolve: { alias: { '@libs': join(root, 'src/libs') } },
  });
  runtime = (await vite.ssrLoadModule('/src/libs/strapi/_runtime.ts')) as Runtime;
  articles = (await vite.ssrLoadModule('/src/libs/strapi/articles.ts')) as Articles;
});

after(async () => {
  await vite?.close();
  process.chdir(root);
  await rm(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  mock.method(console, 'error', () => {});
  mock.method(console, 'warn', () => {});
  for (const key of ['strapi-articles', 'articles', 'strapi-article-a', 'article-a']) {
    await runtime.cache.delete(key);
    await runtime.deleteFallbackCache(key);
  }
});

afterEach(() => mock.restoreAll());

describe('article list while blogType is denied', () => {
  test('category pages keep their articles after an invalidation', async () => {
    strapiAnswers([article('a')]);
    await articles.fetchStrapiArticles();
    await runtime.cache.invalidate('articles');

    strapiAnswers([article('a', { title: 'Edited', blogType: null })], [denied(0, 'blogType')]);
    const inCategory = await articles.fetchStrapiArticlesByCategory('guides');
    assert.deepEqual(
      inCategory.map(({ slug, title }) => ({ slug, title })),
      [{ slug: 'a', title: 'Edited' }],
      'the category is old, but allowed fields must be fresh'
    );
  });

  test('categories follow the slug, because a new post shifts every position', async () => {
    await seedFallback('strapi-articles', [article('a'), article('b', { blogType: news })]);
    strapiAnswers(
      ['new', 'b', 'a'].map((slug) => article(slug, { blogType: null })),
      [0, 1, 2].map((index) => denied(index, 'blogType'))
    );
    const list = await articles.fetchStrapiArticles();
    assert.deepEqual(
      list.map(({ slug, blogType }) => [slug, blogType?.slug]),
      [
        ['new', undefined],
        ['b', 'news'],
        ['a', 'guides'],
      ]
    );
  });

  test('a field that was emptied in Strapi, not denied, does not come back', async () => {
    await seedFallback('strapi-articles', [article('a', { author: { name: 'Old author' } })]);
    strapiAnswers([article('a', { author: null, blogType: null })], [denied(0, 'blogType')]);
    const [entry] = await articles.fetchStrapiArticles();
    assert.equal(entry.author, null);
    assert.deepEqual(entry.blogType, guides);
  });

  test('reading time survives when the blocks it is computed from are denied', async () => {
    await seedFallback('strapi-articles', [article('a', { readingTimeMinutes: 7 })]);
    strapiAnswers([article('a', { blocks: null })], [denied(0, 'blocks')]);
    const [entry] = await articles.fetchStrapiArticles();
    assert.equal(entry.readingTimeMinutes, 7);
  });

  test('a complete legacy copy is used and is not hidden by a partial one', async () => {
    await seedFallback('articles', [article('a')]);
    strapiAnswers([article('a', { blogType: null })], [denied(0, 'blogType')]);
    const [entry] = await articles.fetchStrapiArticles();
    assert.deepEqual(entry.blogType, guides);
    assert.equal(await readFallback('strapi-articles'), null);
  });

  test('without any fallback copy the articles are still listed', async () => {
    strapiAnswers([article('a', { blogType: null })], [denied(0, 'blogType')]);
    assert.deepEqual(
      (await articles.fetchStrapiArticles()).map(({ slug }) => slug),
      ['a']
    );
  });
});

describe('article detail while blogType is denied', () => {
  for (const key of ['strapi-article-a', 'article-a']) {
    test(`keeps the category from the fallback copy at ${key}`, async () => {
      await seedFallback(key, article('a'));
      strapiAnswers([article('a', { title: 'Edited', blogType: null })], [denied(0, 'blogType')]);

      const fresh = await articles.fetchStrapiArticleBySlug('a');
      assert.equal(fresh?.title, 'Edited');
      assert.deepEqual(fresh?.blogType, guides);

      const cached = await articles.fetchStrapiArticleBySlug('a');
      assert.deepEqual(cached?.blogType, guides, 'the 5-minute copy must be filled too');
      assert.deepEqual(await readFallback(key), article('a'), 'the complete copy is kept');
    });
  }

  test('a partial copy does not hide a complete legacy one', async () => {
    await seedFallback('article-a', article('a'));
    strapiAnswers([article('a', { blogType: null })], [denied(0, 'blogType')]);
    await articles.fetchStrapiArticleBySlug('a');
    assert.equal(await readFallback('strapi-article-a'), null);
  });
});
