// The blog index is how readers find posts by type and topic (issue #1953). These tests pin
// the rules that decide what a reader sees: editors pick the hero with the CMS `featured`
// flag (not recency), filters narrow by category, topic tag and search, and every filtered
// view keeps a shareable URL with only the parameters that differ from the defaults.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_PER_PAGE,
  blogTypePath,
  legacyCategoryRedirect,
  buildBlogIndexUrl,
  filterPosts,
  paginate,
  parseBlogIndexQuery,
  pickFeatured,
  categoriesOf,
  toBlogPost,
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

test('the editor-flagged post is the hero even when a newer post exists', () => {
  assert.equal(pickFeatured(POSTS)?.slug, 'middle');
});

test('with nothing flagged, the hero falls back to the newest post so the slot is never empty', () => {
  const unflagged = POSTS.map((p) => ({ ...p, featured: false }));
  assert.equal(pickFeatured(unflagged)?.slug, 'newest');
  assert.equal(pickFeatured([]), undefined);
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
    buildBlogIndexUrl(blogTypePath('engineering'), {
      page: 3,
      perPage: 12,
      topic: 'ipv6',
      q: 'a&b',
    }),
    '/blog/engineering/3?topic=ipv6&q=a%26b&per=12'
  );
});

test('each Blog Type lives at /blog/<type>; "All" is /blog', () => {
  // The old /blog/category/<slug> URLs are retired with the Category collection.
  assert.equal(blogTypePath('engineering'), '/blog/engineering');
  assert.equal(blogTypePath(undefined), '/blog');
});

test('filter bar options come from posts that exist, so no tab or topic leads to an empty page', () => {
  assert.deepEqual(categoriesOf(POSTS), [community, eng]);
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

test('old /blog/category/<slug> links keep working after the move to Blog Types', () => {
  // Shared links and search results point at the retired category URLs; they must not 404.
  const types = [eng, community];
  assert.equal(legacyCategoryRedirect('under-the-hood', types), '/blog');
  assert.equal(legacyCategoryRedirect('engineering', types), '/blog/engineering');
  assert.equal(legacyCategoryRedirect(undefined, types), '/blog');
});
