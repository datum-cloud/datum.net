// The blog index is how readers find posts by type and topic (issue #1953). These tests pin
// the rules that decide what a reader sees: editors pick the hero with the CMS `featured`
// flag (not recency), filters narrow by category, topic tag and search, and every filtered
// view keeps a shareable URL with only the parameters that differ from the defaults.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_PER_PAGE,
  buildBlogIndexUrl,
  filterPosts,
  paginate,
  parseBlogIndexQuery,
  pickFeatured,
  MAX_FEATURED,
  rowCategoriesOf,
  spotlightOf,
  RETIRED_CATEGORY_SLUGS,
  categoriesOf,
  toBlogPost,
  toBlogPosts,
  topicsOf,
  type BlogPost,
} from '../src/libs/blogIndex.ts';
import type { StrapiArticle } from '../src/types/strapi.ts';

const post = (slug: string, extra: Partial<BlogPost> = {}): BlogPost => ({
  slug,
  title: `Title ${slug}`,
  description: '',
  date: '2026-01-01T00:00:00.000Z',
  readingTimeMinutes: 3,
  tags: [],
  featured: false,
  ...extra,
});

const ipv6 = { name: 'IPv6', slug: 'ipv6' };
const vpc = { name: 'Galactic VPC', slug: 'galactic-vpc' };
const eng = { name: 'Engineering', slug: 'engineering' };
const community = { name: 'Community', slug: 'community' };

// Newest first, as fetchStrapiArticles returns them.
const POSTS: BlogPost[] = [
  post('newest', { category: community, tags: [vpc] }),
  post('middle', { category: eng, tags: [ipv6], featured: true }),
  post('older', { category: eng, tags: [ipv6, vpc], description: 'A deep dive into routing' }),
  post('oldest', { author: { name: 'Felix Widjaja' } }),
];

test('every editor-flagged post goes in the featured spot, newest first, even when newer posts exist', () => {
  // Editors pick the posts worth featuring; more than one turns the spot into a slider.
  const flagged = POSTS.map((p) => (p.slug === 'oldest' ? { ...p, featured: true } : p));
  assert.deepEqual(
    pickFeatured(flagged).map((p) => p.slug),
    ['middle', 'oldest']
  );
});

test('the featured slider is capped so posts left flagged by mistake cannot pile up', () => {
  const many = Array.from({ length: MAX_FEATURED + 2 }, (_, i) =>
    post(`f${i}`, { featured: true })
  );
  assert.deepEqual(
    pickFeatured(many).map((p) => p.slug),
    many.slice(0, MAX_FEATURED).map((p) => p.slug),
    'keeps the newest flagged posts'
  );
});

test('with nothing flagged, the featured spot falls back to the newest post so it is never empty', () => {
  const unflagged = POSTS.map((p) => ({ ...p, featured: false }));
  assert.deepEqual(
    pickFeatured(unflagged).map((p) => p.slug),
    ['newest']
  );
  assert.deepEqual(pickFeatured([]), []);
});

test('only Blog Types switched on in the CMS get their own row, so editors can turn the Engineering row off', () => {
  const article = (slug: string, blogType: StrapiArticle['blogType']) =>
    ({ documentId: slug, slug, title: slug, blogType }) as StrapiArticle;
  const articles = [
    article('a', { ...eng, showRowOnBlogIndex: true }),
    article('b', { ...eng, showRowOnBlogIndex: true }),
    article('c', { ...community, showRowOnBlogIndex: false }),
    article('d', { ...community }),
    article('e', undefined),
  ];
  assert.deepEqual(rowCategoriesOf(articles), [eng]);

  const engOff = articles.map((a) =>
    a.blogType?.slug === 'engineering'
      ? { ...a, blogType: { ...eng, showRowOnBlogIndex: false } }
      : a
  );
  assert.deepEqual(rowCategoriesOf(engOff), []);
});

test('category, topic and search narrow the list together', () => {
  assert.deepEqual(
    filterPosts(POSTS, { category: 'engineering' }).map((p) => p.slug),
    ['middle', 'older']
  );
  assert.deepEqual(
    filterPosts(POSTS, { topic: 'galactic-vpc' }).map((p) => p.slug),
    ['newest', 'older']
  );
  assert.deepEqual(
    filterPosts(POSTS, { category: 'engineering', topic: 'galactic-vpc' }).map((p) => p.slug),
    ['older']
  );
});

test('search matches description, tag names and author, case-insensitively', () => {
  assert.deepEqual(
    filterPosts(POSTS, { q: 'ROUTING' }).map((p) => p.slug),
    ['older']
  );
  assert.deepEqual(
    filterPosts(POSTS, { q: 'galactic' }).map((p) => p.slug),
    ['newest', 'older']
  );
  assert.deepEqual(
    filterPosts(POSTS, { q: 'felix' }).map((p) => p.slug),
    ['oldest']
  );
  assert.equal(filterPosts(POSTS, { q: '   ' }).length, POSTS.length, 'blank search is no filter');
});

test('pagination reports the page window and flags pages past the end', () => {
  const items = Array.from({ length: 13 }, (_, i) => i);
  assert.deepEqual(paginate(items, 3, 6), {
    items: [12],
    page: 3,
    totalPages: 3,
    total: 13,
    outOfRange: false,
  });
  assert.equal(paginate(items, 4, 6).outOfRange, true);
  // An empty result is a valid single page, not a 404: "0 posts" for a search with no hits.
  assert.deepEqual(paginate([], 1, 6), {
    items: [],
    page: 1,
    totalPages: 1,
    total: 0,
    outOfRange: false,
  });
});

test('query parsing only accepts the offered page sizes and ignores junk', () => {
  const q = parseBlogIndexQuery(new URLSearchParams('per=500&topic=ipv6&q=%20bgp%20'), 2);
  assert.deepEqual(q, { page: 2, perPage: DEFAULT_PER_PAGE, topic: 'ipv6', q: 'bgp' });
  assert.equal(parseBlogIndexQuery(new URLSearchParams('per=12'), 1).perPage, 12);
  assert.equal(parseBlogIndexQuery(new URLSearchParams(''), 0).page, 1);
});

test('URLs keep the existing /blog/N paths and only carry non-default params', () => {
  assert.equal(buildBlogIndexUrl('/blog', { page: 1, perPage: DEFAULT_PER_PAGE }), '/blog');
  assert.equal(buildBlogIndexUrl('/blog', { page: 2, perPage: DEFAULT_PER_PAGE }), '/blog/2');
  assert.equal(
    buildBlogIndexUrl('/blog/category/engineering', {
      page: 3,
      perPage: 12,
      topic: 'ipv6',
      q: 'a&b',
    }),
    '/blog/category/engineering/3?topic=ipv6&q=a%26b&per=12'
  );
});

test('filter bar options come from posts that exist, so no tab or topic leads to an empty page', () => {
  assert.deepEqual(categoriesOf(POSTS), [eng, community]);
  assert.deepEqual(topicsOf(POSTS), [vpc, ipv6]);
});

test('a post is filed under its CMS Blog Type, not the legacy Category, so tabs match the design', () => {
  // Legacy `category` stays in Strapi until every post has a Blog Type; it must not leak into the index.
  const article = {
    documentId: 'd1',
    title: 'T',
    slug: 'typed',
    blogType: { name: 'Engineering', slug: 'engineering' },
    category: { name: 'Under the Hood', slug: 'under-the-hood' },
  } as StrapiArticle;
  assert.deepEqual(toBlogPost(article, (url) => url).category, eng);

  const untyped = { ...article, blogType: undefined } as StrapiArticle;
  assert.equal(toBlogPost(untyped, (url) => url).category, undefined);
});

test('old Category links land on /blog instead of a 404, but no current Blog Type is ever redirected', () => {
  // Shared links and search results still point at the retired Category pages.
  for (const slug of ['under-the-hood', 'open-source', 'network-security']) {
    assert.ok(RETIRED_CATEGORY_SLUGS.has(slug), slug);
  }
  for (const slug of ['engineering', 'product', 'perspectives', 'community', 'company']) {
    assert.ok(!RETIRED_CATEGORY_SLUGS.has(slug), `${slug} is a live Blog Type`);
  }
});

test('the Engineering row is titled "Under the hood" (Figma) and shows its three newest posts', () => {
  // Input is newest-first, as fetchStrapiArticles returns it; the row must not reorder.
  const engPosts = ['e1', 'e2', 'e3', 'e4'].map((slug) => post(slug, { category: eng }));
  const row = spotlightOf([post('c1', { category: community }), ...engPosts], eng);
  assert.equal(row.title, 'Under the hood');
  assert.equal(row.category, eng, '"See all" still links to and names the Blog Type');
  assert.deepEqual(
    row.posts.map((p) => p.slug),
    ['e1', 'e2', 'e3']
  );
});

describe('"Under the hood" row: only the 3 newest Engineering posts', () => {
  // Readers use the row to catch up on recent Engineering writing, so it must show exactly
  // the three latest Engineering posts by publish date, whatever else is on the blog.
  const at = (day: number) => `2026-12-${String(day).padStart(2, '0')}T00:00:00.000Z`;
  const engAt = (slug: string, day: number) => post(slug, { category: eng, date: at(day) });

  test('picks the newest by publish date, not by the order posts arrive in', () => {
    // Out of order on purpose: an editor backdating a post or a reordered CMS response
    // must not push an older post into the row.
    const posts = [
      engAt('e10', 10),
      engAt('e18', 18),
      engAt('e02', 2),
      engAt('e15', 15),
      engAt('e12', 12),
    ];
    assert.deepEqual(
      spotlightOf(posts, eng).posts.map((p) => p.slug),
      ['e18', 'e15', 'e12']
    );
  });

  test('never includes other Blog Types, even when they are newer', () => {
    const posts = [
      post('community-new', { category: community, date: at(20) }),
      post('untyped-new', { date: at(19) }),
      engAt('e05', 5),
      engAt('e03', 3),
      engAt('e04', 4),
      engAt('e01', 1),
    ];
    const row = spotlightOf(posts, eng).posts;
    assert.ok(
      row.every((p) => p.category?.slug === 'engineering'),
      'only Engineering posts'
    );
    assert.deepEqual(
      row.map((p) => p.slug),
      ['e05', 'e04', 'e03']
    );
  });

  test('shows fewer than 3 when there are fewer Engineering posts, without filling from other types', () => {
    const posts = [post('c1', { category: community, date: at(9) }), engAt('e07', 7)];
    assert.deepEqual(
      spotlightOf(posts, eng).posts.map((p) => p.slug),
      ['e07']
    );
  });
});

test('other Blog Types switched on in the CMS keep their own name as the row title', () => {
  assert.equal(spotlightOf([post('c1', { category: community })], community).title, 'Community');
});

describe('blog grid order: newest first on All and every category page', () => {
  // Readers expect the latest writing first. The order must come from each post's publish
  // date, not from the CMS response order, so a reordered or unsorted response can't shuffle
  // the blog.
  const article = (slug: string, day: number, type?: string) =>
    ({
      documentId: slug,
      slug,
      title: slug,
      originalPublishedAt: `2026-12-${String(day).padStart(2, '0')}T00:00:00.000Z`,
      blogType: type ? { name: type, slug: type } : undefined,
    }) as StrapiArticle;
  // Deliberately out of order.
  const ARTICLES = [
    article('d05', 5, 'engineering'),
    article('d20', 20, 'community'),
    article('d01', 1),
    article('d12', 12, 'engineering'),
    article('d16', 16, 'engineering'),
    article('d09', 9, 'community'),
  ];
  const posts = toBlogPosts(ARTICLES, (url) => url);

  test('All lists every post newest first', () => {
    assert.deepEqual(
      posts.map((p) => p.slug),
      ['d20', 'd16', 'd12', 'd09', 'd05', 'd01']
    );
  });

  test('a category page keeps newest first', () => {
    assert.deepEqual(
      filterPosts(posts, { category: 'engineering' }).map((p) => p.slug),
      ['d16', 'd12', 'd05']
    );
    assert.deepEqual(
      filterPosts(posts, { category: 'community' }).map((p) => p.slug),
      ['d20', 'd09']
    );
  });

  test('pages continue the same order, so page 2 starts where page 1 ended', () => {
    assert.deepEqual(
      [1, 2, 3].map((n) => paginate(posts, n, 2).items.map((p) => p.slug)),
      [
        ['d20', 'd16'],
        ['d12', 'd09'],
        ['d05', 'd01'],
      ]
    );
  });

  test('with nothing flagged, the featured spot falls back to the newest post by date', () => {
    assert.deepEqual(
      pickFeatured(posts).map((p) => p.slug),
      ['d20']
    );
  });

  test('sorting does not change the CMS list it was given', () => {
    toBlogPosts(ARTICLES, (url) => url);
    assert.equal(ARTICLES[0].slug, 'd05');
  });
});

test('category tabs follow the design order, not A–Z', () => {
  const named = (name: string) => ({ name, slug: name.toLowerCase() });
  const posts = ['Company', 'Community', 'Perspectives', 'Product', 'Engineering', 'Zeta'].map(
    (name) => post(name, { category: named(name) })
  );
  assert.deepEqual(
    categoriesOf(posts).map((c) => c.name),
    ['Engineering', 'Product', 'Perspectives', 'Community', 'Company', 'Zeta']
  );
});

test('CMS tag spellings are tidied for display while slugs stay put', () => {
  const article = {
    documentId: 'd2',
    title: 'T',
    slug: 't',
    tags: [
      { name: 'IPV6', slug: 'ipv6' },
      { name: 'Kubernetes/Milo', slug: 'kubernetes-milo' },
      { name: 'Edge', slug: 'edge' },
    ],
  } as StrapiArticle;
  assert.deepEqual(toBlogPost(article, () => undefined).tags, [
    { name: 'IPv6', slug: 'ipv6' },
    { name: 'Kubernetes', slug: 'kubernetes-milo' },
    { name: 'Edge', slug: 'edge' },
  ]);
});
