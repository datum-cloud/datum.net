// Labs also publishes the posts in datum-labs/patchwork's labs.json. These tests pin how a feed
// item becomes a post, which outside URLs are refused, and that the two sources merge without
// one source's outage hiding the other.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { filterLabsPosts, productsOf, toLabsPost } from '../src/libs/labs/labsIndex.ts';
import { loadPatchworkPosts, PATCHWORK_FEED_URL } from '../src/libs/labs/patchworkFeed.ts';
import { createCachedSource, mergeSources } from '../src/libs/labs/shortsSource.ts';

const DIR = 'datum-labs/patchwork/main/tech-bites/route';
const RAW = `https://raw.githubusercontent.com/${DIR}`;
const BLOB = 'https://github.com/datum-labs/patchwork/blob/main/tech-bites/route';

const ITEM = {
  slug: 'route',
  title: 'Let the player pick the relay',
  summary: 'From the feed',
  category: { slug: 'nlb', label: 'NLB' },
  products: [
    { slug: 'compute', label: 'Compute' },
    { slug: 'nlb', label: 'NLB' },
  ],
  ecosystem: [{ slug: 'moq', label: 'MoQ' }],
  tags: ['QUIC'],
  byline: {
    name: 'Brett Mertens',
    avatar: 'https://github.com/bmertens-datum.png',
    assistedBy: 'Patch',
  },
  date: 'Dec 2026',
  sortDate: '2026-12',
  thumbnail: { src: `${RAW}/assets/01.png` },
  relatedDocs: [
    { title: 'Compute', url: 'https://www.datum.net/docs/compute/overview' },
    { title: 'Bad', url: 'javascript:alert(1)' },
  ],
  related: ['watch'],
  markdownUrl: `${RAW}/short-route.md`,
  assetBase: `${RAW}/`,
  editUrl: `${BLOB}/short-route.md`,
  referenceUrl: `${BLOB}/short-route-reference.md`,
  referenceMarkdownUrl: `${RAW}/short-route-reference.md`,
};

const MARKDOWN = `---
title: From the file
author: brett
product: compute
---

![d](assets/02.png) See [the reference](short-route-reference.md#1-a).
`;

function reader(items: unknown[]) {
  const urls: string[] = [];
  const read = async (url: string) => {
    urls.push(url);
    return url === PATCHWORK_FEED_URL ? JSON.stringify({ items }) : MARKDOWN;
  };
  return { read, urls };
}

test('a feed item becomes a post, feed fields winning over front matter', async () => {
  const [post] = await loadPatchworkPosts(reader([ITEM]).read);
  assert.equal(post.title, ITEM.title);
  assert.equal(post.summary, 'From the feed');
  assert.deepEqual(post.author, {
    name: 'Brett Mertens',
    assistedByPatch: true,
    avatarUrl: 'https://github.com/bmertens-datum.png',
  });
  assert.equal(post.date, '2026-12-01');
  assert.equal(post.dateLabel, 'Dec 2026');
  // The category is the primary product, listed once.
  assert.deepEqual(
    post.products.map((t) => t.slug),
    ['nlb', 'compute']
  );
  assert.equal(post.preview, `${RAW}/assets/01.png`);
  assert.equal(post.sourceUrl, `${BLOB}/short-route.md`);
  assert.equal(post.referenceUrl, `${BLOB}/short-route-reference.md`);
  assert.deepEqual(
    post.relatedDocs.map((d) => d.title),
    ['Compute']
  );
  assert.deepEqual(post.related, ['watch']);
  assert.ok(post.markdown.includes(`![d](${RAW}/assets/02.png)`), post.markdown);
  assert.ok(post.markdown.includes('(/labs/route/reference#1-a)'), post.markdown);
});

test('the reference is read from the feed URL, or not at all when it is outside', async () => {
  const [post] = await loadPatchworkPosts(reader([ITEM]).read);
  assert.equal(post.reference?.url, `${RAW}/short-route-reference.md`);
  const outside = { ...ITEM, referenceMarkdownUrl: 'https://evil.example/x.md' };
  const [other] = await loadPatchworkPosts(reader([outside]).read);
  // Falls back to the file name next to the post.
  assert.equal(other.reference?.url, `${RAW}/short-route-reference.md`);
});

test('a post matches the filter of each of its products', async () => {
  const posts = await loadPatchworkPosts(reader([ITEM]).read);
  assert.equal(filterLabsPosts(posts, { product: 'compute' }).length, 1);
  assert.equal(filterLabsPosts(posts, { product: 'nlb' }).length, 1);
  assert.deepEqual(
    productsOf(posts).map((t) => t.name),
    ['Compute', 'NLB']
  );
});

test('items pointing outside datum-labs are skipped and never fetched', async () => {
  const { read, urls } = reader([
    { ...ITEM, markdownUrl: 'https://evil.example/x.md' },
    { ...ITEM, markdownUrl: `${RAW}/../../../../../evil/x.md` },
    { ...ITEM, assetBase: 'http://169.254.169.254/' },
    { ...ITEM, slug: '../x' },
  ]);
  assert.deepEqual(await loadPatchworkPosts(read), []);
  assert.deepEqual(urls, [PATCHWORK_FEED_URL]);
});

test('a feed without items is an error, so the cached list is kept', async () => {
  await assert.rejects(loadPatchworkPosts(async () => '{}'));
});

test('merged sources: the later one wins a slug and an outage only hides itself', async () => {
  const shorts = createCachedSource('a', async () => [
    toLabsPost('istio', '# Istio'),
    toLabsPost('route', '# Old'),
  ]);
  const feed = createCachedSource('b', async () => [toLabsPost('route', '# New')]);
  const merged = mergeSources([shorts, feed]);
  assert.deepEqual(
    (await merged.loadShorts()).map((p) => p.title),
    ['Istio', 'New']
  );

  const down = createCachedSource('c', async () => {
    throw new Error('down');
  });
  assert.equal((await mergeSources([shorts, down]).loadShorts()).length, 2);
});
