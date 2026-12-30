// Labs (issue #1958) renders "shorts" from github.com/datum-labs/shorts. These tests pin how a
// short's markdown becomes a post (front matter, asset URLs, preview image) and the index rules
// a reader sees: product/ecosystem filters, search, sort and shareable URLs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  absolutizeAssets,
  buildLabsIndex,
  buildLabsUrl,
  ecosystemsOf,
  hasLabsFilters,
  labsStatusParts,
  filterLabsPosts,
  normalizeDate,
  parseLabsQuery,
  pickPreview,
  productsOf,
  relatedLabsPosts,
  sortLabsPosts,
  toLabsPost,
  type LabsPost,
} from '../src/libs/labs/labsIndex.ts';

const RAW = 'https://raw.githubusercontent.com/datum-labs/shorts/main/shorts/istio';
const BLOB = 'https://github.com/datum-labs/shorts/blob/main/shorts/istio';

const ISTIO = `---
title: Four ways to join Datum Compute to Istio Service Meshes
author: Daniel Lotterman
date: Nov 2026
reference file: https://github.com/datum-labs/shorts/blob/main/shorts/istio/short-istio-reference.md
---

![Istio + Datum](assets/00-istio-plus-datum.svg)

*Datum Compute · Istio 1.31.3 · captured 9–10 Nov 2026 · NLB run 10 Nov*

4 ways to bridge Istio service meshes into Datum

![Overview diagram](assets/24-istio-four-ways-overview.png)

## Way 1: Sidecar + CONNECT

See [the reference](short-istio-reference.md#5-recipes) and [docs](https://www.datum.net/docs/).
`;

const FULL = `---
title: Run it
author: Kevin Williams
date: 2026-12-02
product: Galactic VPC
ecosystem: [Istio, Kubernetes]
tags: [IPv6, Kubernetes]
summary: A summary from front matter
assisted_by_patch: true
captured: 1 Dec 2026
run_note: rerun 2 Dec
featured: true
preview: assets/custom.png
---

Body
`;

function post(overrides: Partial<LabsPost>): LabsPost {
  return {
    slug: 'x',
    title: 'X',
    summary: '',
    date: '2026-01-01',
    products: [],
    ecosystem: [],
    tags: [],
    featured: false,
    sourceUrl: '',
    relatedDocs: [],
    markdown: '',
    ...overrides,
  };
}

test('toLabsPost parses front matter', () => {
  const p = toLabsPost('istio', ISTIO);
  assert.equal(p.slug, 'istio');
  assert.equal(p.title, 'Four ways to join Datum Compute to Istio Service Meshes');
  assert.equal(p.author?.name, 'Daniel Lotterman');
  assert.equal(p.author?.assistedByPatch, false);
  assert.equal(p.referenceUrl, `${BLOB}/short-istio-reference.md`);
  assert.equal(p.sourceUrl, `${BLOB}/short-istio.md`);
  assert.equal(p.date, '2026-11-01');
});

test('toLabsPost falls back to the meta line and first paragraph', () => {
  const p = toLabsPost('istio', ISTIO);
  assert.equal(p.summary, '4 ways to bridge Istio service meshes into Datum');
  assert.equal(p.captured, '9–10 Nov 2026');
  assert.equal(p.runNote, 'NLB run 10 Nov');
  // Hero logo and meta line move to the page header, so the body starts at the summary.
  assert.ok(p.markdown.trimStart().startsWith('4 ways to bridge'));
  assert.equal(p.preview, `${RAW}/assets/24-istio-four-ways-overview.png`);
});

test('toLabsPost reads every optional field', () => {
  const p = toLabsPost('vpc', FULL);
  assert.deepEqual(p.products, [{ name: 'Galactic VPC', slug: 'galactic-vpc' }]);
  assert.deepEqual(
    p.ecosystem.map((e) => e.slug),
    ['istio', 'kubernetes']
  );
  assert.deepEqual(p.tags, ['IPv6', 'Kubernetes']);
  assert.equal(p.summary, 'A summary from front matter');
  assert.equal(p.author?.assistedByPatch, true);
  assert.equal(p.captured, '1 Dec 2026');
  assert.equal(p.runNote, 'rerun 2 Dec');
  assert.equal(p.featured, true);
  assert.equal(p.date, '2026-12-02');
  assert.equal(
    p.preview,
    'https://raw.githubusercontent.com/datum-labs/shorts/main/shorts/vpc/assets/custom.png'
  );
});

test('toLabsPost tolerates missing fields', () => {
  const p = toLabsPost('bare', '---\ntitle: Bare\ndate: Nov 2026\n---\n\nHello\n');
  assert.deepEqual(p.ecosystem, []);
  assert.deepEqual(p.tags, []);
  assert.equal(p.featured, false);
  assert.deepEqual(p.products, []);
  assert.equal(p.author, undefined);
  assert.equal(p.preview, undefined);
  assert.equal(p.date, '2026-11-01');
});

test('toLabsPost without front matter uses the first heading as title', () => {
  const p = toLabsPost('nofm', '# A title\n\nBody\n');
  assert.equal(p.title, 'A title');
  assert.equal(p.date, '');
});

test('absolutizeAssets rewrites relative images and links', () => {
  const out = absolutizeAssets(
    '![a](assets/x.png) [r](short-istio-reference.md#5-a) [d](https://x.example/y) [h](#local)',
    'istio'
  );
  assert.equal(
    out,
    `![a](${RAW}/assets/x.png) [r](/labs/istio/reference#5-a) [d](https://x.example/y) [h](#local)`
  );
});

test('absolutizeAssets rewrites html img src', () => {
  assert.equal(
    absolutizeAssets('<img src="assets/a.gif" alt="">', 'istio'),
    `<img src="${RAW}/assets/a.gif" alt="">`
  );
});

test('pickPreview skips the leading svg', () => {
  const md = `![l](${RAW}/assets/00.svg)\n\n![d](${RAW}/assets/24.png)`;
  assert.equal(pickPreview(md), `${RAW}/assets/24.png`);
  assert.equal(pickPreview(md, 'https://x.example/p.png'), 'https://x.example/p.png');
  assert.equal(pickPreview('no images'), undefined);
});

const POSTS = [
  post({
    slug: 'a',
    title: 'Istio mesh',
    date: '2026-11-01',
    products: [{ name: 'Compute', slug: 'compute' }],
    ecosystem: [{ name: 'Istio', slug: 'istio' }],
  }),
  post({
    slug: 'b',
    title: 'Docker',
    summary: 'podman too',
    date: '2026-12-01',
    products: [{ name: 'datumctl', slug: 'datumctl' }],
    tags: ['Containers'],
  }),
  post({ slug: 'c', title: 'Untagged', date: '2026-10-01' }),
];

test('filterLabsPosts by product, ecosystem and q', () => {
  assert.deepEqual(
    filterLabsPosts(POSTS, { product: 'compute' }).map((p) => p.slug),
    ['a']
  );
  assert.deepEqual(
    filterLabsPosts(POSTS, { ecosystem: 'istio' }).map((p) => p.slug),
    ['a']
  );
  assert.deepEqual(
    filterLabsPosts(POSTS, { q: 'PODMAN' }).map((p) => p.slug),
    ['b']
  );
  assert.deepEqual(
    filterLabsPosts(POSTS, { q: 'containers' }).map((p) => p.slug),
    ['b']
  );
  assert.equal(filterLabsPosts(POSTS, {}).length, 3);
});

test('filterLabsPosts no match', () => {
  assert.deepEqual(filterLabsPosts(POSTS, { q: 'zzzz-none' }), []);
});

test('sortLabsPosts newest first and oldest first', () => {
  assert.deepEqual(
    sortLabsPosts(POSTS, 'newest').map((p) => p.slug),
    ['b', 'a', 'c']
  );
  assert.deepEqual(
    sortLabsPosts(POSTS, 'oldest').map((p) => p.slug),
    ['c', 'a', 'b']
  );
});

test('productsOf and ecosystemsOf list unique terms by name', () => {
  assert.deepEqual(
    productsOf(POSTS).map((t) => t.slug),
    ['compute', 'datumctl']
  );
  assert.deepEqual(
    ecosystemsOf(POSTS).map((t) => t.slug),
    ['istio']
  );
});

test('parseLabsQuery clamps', () => {
  const q = parseLabsQuery(new URLSearchParams('per=7&page=0&sort=popular'));
  assert.equal(q.perPage, 10);
  assert.equal(q.page, 1);
  assert.equal(q.sort, 'newest');
  const full = parseLabsQuery(
    new URLSearchParams('per=20&page=3&sort=oldest&product=compute&ecosystem=istio&q=%20mesh%20')
  );
  assert.deepEqual(full, {
    page: 3,
    perPage: 20,
    sort: 'oldest',
    product: 'compute',
    ecosystem: 'istio',
    q: 'mesh',
  });
});

test('buildLabsUrl drops defaults', () => {
  assert.equal(buildLabsUrl({ page: 1, perPage: 10, sort: 'newest' }), '/labs');
  assert.equal(
    buildLabsUrl({ page: 2, perPage: 10, sort: 'newest', product: 'compute' }),
    '/labs/product/compute?page=2'
  );
  assert.equal(
    buildLabsUrl({ page: 1, perPage: 20, sort: 'oldest', ecosystem: 'istio', q: 'a b' }),
    '/labs/ecosystem/istio?q=a+b&sort=oldest&per=20'
  );
  // Product owns the path when both are picked.
  assert.equal(
    buildLabsUrl({
      page: 1,
      perPage: 10,
      sort: 'newest',
      product: 'compute',
      ecosystem: 'istio',
    }),
    '/labs/product/compute?ecosystem=istio'
  );
});

test('normalizeDate finds the date inside a label', () => {
  assert.equal(normalizeDate('Draft, Nov 2026'), '2026-11-01');
  assert.equal(normalizeDate('9 Nov 2026'), '2026-11-09');
  assert.equal(normalizeDate('2026-12-02'), '2026-12-02');
  assert.equal(normalizeDate('someday'), '');
});

test('buildLabsIndex pins the featured short first on the unfiltered first page', () => {
  const posts = [
    post({ slug: 'old-featured', date: '2026-01-01', featured: true }),
    post({ slug: 'new', date: '2026-12-01' }),
    post({ slug: 'mid', date: '2026-06-01' }),
  ];
  const index = buildLabsIndex(posts, parseLabsQuery(new URLSearchParams()));
  assert.deepEqual(
    index.page.items.map((p) => p.slug),
    ['old-featured', 'new', 'mid']
  );
  assert.equal(index.featuredSlug, 'old-featured');
  assert.equal(index.total, 3);
});

test('buildLabsIndex does not pin when filtering or sorting', () => {
  const posts = [
    post({ slug: 'f', date: '2026-01-01', featured: true, title: 'mesh' }),
    post({ slug: 'n', date: '2026-12-01', title: 'mesh' }),
  ];
  const searched = buildLabsIndex(posts, parseLabsQuery(new URLSearchParams('q=mesh')));
  assert.equal(searched.featuredSlug, undefined);
  assert.deepEqual(
    searched.page.items.map((p) => p.slug),
    ['n', 'f']
  );
  const oldest = buildLabsIndex(posts, parseLabsQuery(new URLSearchParams('sort=oldest')));
  assert.equal(oldest.featuredSlug, undefined);
});

test('buildLabsIndex paginates and flags out-of-range pages', () => {
  const posts = Array.from({ length: 12 }, (_, i) =>
    post({ slug: `p${i}`, date: `2026-01-${String(i + 1).padStart(2, '0')}` })
  );
  const page2 = buildLabsIndex(posts, parseLabsQuery(new URLSearchParams('page=2')));
  assert.equal(page2.page.items.length, 2);
  assert.equal(page2.page.totalPages, 2);
  assert.equal(
    buildLabsIndex(posts, parseLabsQuery(new URLSearchParams('page=9'))).page.outOfRange,
    true
  );
  // Filter lists come from every post, not just the current page.
  assert.equal(page2.products.length, 0);
});

test('toLabsPost strips inline markdown from the fallback summary', () => {
  const p = toLabsPost(
    'md',
    '---\ntitle: T\n---\n\nUse `datumctl compute` with **Docker** and [Podman](https://podman.io).\n'
  );
  assert.equal(p.summary, 'Use datumctl compute with Docker and Podman.');
});

test('toLabsPost reads related docs and drops malformed entries', () => {
  const p = toLabsPost(
    'rd',
    `---
title: T
related_docs:
  - title: Compute
    url: https://www.datum.net/docs/compute/
  - title: Missing url
  - https://x.example/not-an-object
  - title: Local
    url: short-rd-reference.md#2-a
---

Body
`
  );
  assert.deepEqual(p.relatedDocs, [
    { title: 'Compute', url: 'https://www.datum.net/docs/compute/' },
    {
      title: 'Local',
      url: 'https://github.com/datum-labs/shorts/blob/main/shorts/rd/short-rd-reference.md#2-a',
    },
  ]);
  assert.deepEqual(toLabsPost('x', '# X\n').relatedDocs, []);
});

test('relatedLabsPosts prefers the same product, then a shared ecosystem, then newest', () => {
  const compute = { name: 'Compute', slug: 'compute' };
  const istio = { name: 'Istio', slug: 'istio' };
  const current = post({ slug: 'cur', products: [compute], ecosystem: [istio] });
  const posts = [
    current,
    post({ slug: 'newest', date: '2026-12-30' }),
    post({ slug: 'same-eco', date: '2026-01-01', ecosystem: [istio] }),
    post({ slug: 'same-product', date: '2026-02-01', products: [compute] }),
    post({ slug: 'older', date: '2025-01-01' }),
  ];
  assert.deepEqual(
    relatedLabsPosts(posts, current).map((p) => p.slug),
    ['same-product', 'same-eco', 'newest']
  );
  assert.deepEqual(relatedLabsPosts([current], current), []);
  // The publisher's picks come first, in their order.
  assert.deepEqual(
    relatedLabsPosts(posts, { ...current, related: ['older', 'newest'] }).map((p) => p.slug),
    ['older', 'newest', 'same-product']
  );
});

test('toLabsPost drops front-matter URLs with unsafe schemes', () => {
  const post = toLabsPost(
    'evil',
    [
      '---',
      'title: Evil',
      'reference file: "javascript:alert(1)"',
      'preview: "data:image/svg+xml,<svg onload=alert(1)>"',
      'related_docs:',
      '  - { title: Bad, url: "javascript:alert(2)" }',
      '  - { title: Vb, url: " JaVaScRiPt:alert(3)" }',
      '  - { title: Good, url: "https://www.datum.net/docs" }',
      '  - { title: Mail, url: "mailto:labs@example.com" }',
      '---',
      '# Evil',
      '',
      'Body.',
    ].join('\n')
  );
  assert.equal(post.referenceUrl, undefined);
  assert.equal(post.preview, undefined);
  assert.deepEqual(
    post.relatedDocs.map((d) => d.url),
    ['https://www.datum.net/docs', 'mailto:labs@example.com']
  );
});

test('toLabsPost ignores # comments inside code when picking a title', () => {
  const p = toLabsPost('nohead', 'Intro text.\n\n```bash\n# install deps\nnpm i\n```\n');
  assert.equal(p.title, 'nohead');
});

test('toLabsPost removes a leading h1 so the page has one h1', () => {
  const p = toLabsPost('h1', '---\ndate: Nov 2026\n---\n\n# Real title\n\nBody.\n');
  assert.equal(p.title, 'Real title');
  assert.ok(!/^#\s/m.test(p.markdown), p.markdown);
  const fm = toLabsPost('h1fm', '---\ntitle: From FM\n---\n\n# From FM\n\nBody.\n');
  assert.ok(!/^#\s/m.test(fm.markdown), fm.markdown);
});

test('labsStatusParts shows the front-matter date when no capture line exists', () => {
  const draft = toLabsPost('d', '---\ntitle: D\ndate: Draft, Nov 2026\n---\n\nBody\n');
  assert.deepEqual(labsStatusParts(draft), ['Draft, Nov 2026']);
  const istio = toLabsPost('istio', ISTIO);
  assert.deepEqual(labsStatusParts(istio), [
    'Datum Compute',
    'captured 9–10 Nov 2026',
    'NLB run 10 Nov',
  ]);
  assert.deepEqual(labsStatusParts(toLabsPost('x', '# X\n\nBody\n')), []);
});

test('hasLabsFilters is true only for product, ecosystem or search', () => {
  assert.equal(hasLabsFilters(parseLabsQuery(new URLSearchParams(''))), false);
  assert.equal(hasLabsFilters(parseLabsQuery(new URLSearchParams('sort=oldest&page=2'))), false);
  assert.equal(hasLabsFilters(parseLabsQuery(new URLSearchParams('q=istio'))), true);
  assert.equal(hasLabsFilters(parseLabsQuery(new URLSearchParams('product=compute'))), true);
});

test('toLabsPost reads product and tags from the meta line when front matter has none', () => {
  const p = toLabsPost('istio', ISTIO);
  assert.deepEqual(p.products, [{ name: 'Datum Compute', slug: 'datum-compute' }]);
  assert.deepEqual(p.tags, ['Istio 1.31.3']);
  assert.deepEqual(labsStatusParts(p), [
    'Datum Compute',
    'captured 9–10 Nov 2026',
    'NLB run 10 Nov',
  ]);
  const fm = toLabsPost(
    'fm',
    ISTIO.replace('date: Nov 2026', 'date: Nov 2026\nproduct: Connectors\ntags: [mesh]')
  );
  assert.equal(fm.products[0]?.name, 'Connectors');
  assert.deepEqual(fm.tags, ['mesh']);
});

test('absolutizeAssets points links between shorts and references at the site', () => {
  const out = absolutizeAssets(
    '[p](short-istio.md) [o](../alb/short-alb-reference.md#2-claims) ' +
      `[g](${BLOB}/short-istio-reference.md#1-a) [l](assets/lab/README.md)`,
    'istio'
  );
  assert.equal(
    out,
    '[p](/labs/istio) [o](/labs/alb/reference#2-claims) ' +
      `[g](/labs/istio/reference#1-a) [l](${RAW}/assets/lab/README.md)`
  );
});
