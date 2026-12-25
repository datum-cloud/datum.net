/**
 * Blog index rules (issue #1953): hero selection, category/topic/search filters,
 * pagination and shareable URLs. Pure functions so pages and tests share one
 * source of truth; Strapi mapping lives in `toBlogPost`.
 */
import type { StrapiArticle } from '../types/strapi';

/**
 * Legacy Strapi Category slugs replaced by Blog Types. Their old `/blog/category/*` URLs
 * 301 to `/blog` so shared links and search results don't 404.
 */
export const RETIRED_CATEGORY_SLUGS: ReadonlySet<string> = new Set([
  'business-strategy',
  'cloud-infrastructure',
  'network-architecture',
  'network-security',
  'open-source',
  'under-the-hood',
]);

export const PER_PAGE_OPTIONS = [6, 12, 24] as const;
export const DEFAULT_PER_PAGE = PER_PAGE_OPTIONS[0];

export interface BlogTerm {
  name: string;
  slug: string;
}

/** Category tab order from the design (Figma 370:26865); types not listed here follow, A–Z. */
const CATEGORY_ORDER: readonly string[] = [
  'engineering',
  'product',
  'perspectives',
  'community',
  'company',
];

/** Display names where the CMS spelling is off. Slugs (and so URLs) are never changed. */
const TOPIC_LABELS: Readonly<Record<string, string>> = {
  ipv6: 'IPv6',
  'kubernetes-milo': 'Kubernetes',
};

export interface BlogPost {
  slug: string;
  title: string;
  description: string;
  /** ISO date string. */
  date: string;
  readingTimeMinutes: number;
  category?: BlogTerm;
  tags: BlogTerm[];
  author?: { name: string; avatarUrl?: string };
  thumbnail?: string;
  featured: boolean;
}

export interface BlogFilters {
  category?: string;
  topic?: string;
  q?: string;
}

export interface BlogIndexQuery {
  page: number;
  perPage: number;
  topic?: string;
  q?: string;
}

export interface Page<T> {
  items: T[];
  page: number;
  totalPages: number;
  total: number;
  outOfRange: boolean;
}

/** Map a Strapi list article to the index shape. `mediaUrl` resolves Strapi-relative URLs. */
export function toBlogPost(
  article: StrapiArticle,
  mediaUrl: (url: string | undefined) => string | undefined
): BlogPost {
  const cover = article.cover;
  return {
    slug: article.slug,
    title: article.title,
    description: article.description ?? '',
    date: article.originalPublishedAt ?? '',
    readingTimeMinutes: article.readingTimeMinutes ?? 1,
    category: article.blogType?.slug
      ? { name: article.blogType.name, slug: article.blogType.slug }
      : undefined,
    tags: (article.tags ?? [])
      .filter((t) => t.slug)
      .map(({ name, slug }) => ({ name: TOPIC_LABELS[slug] ?? name, slug })),
    author: article.author?.name
      ? { name: article.author.name, avatarUrl: mediaUrl(article.author.avatar?.url) }
      : undefined,
    thumbnail:
      mediaUrl(cover?.formats?.medium?.url) ??
      mediaUrl(cover?.formats?.small?.url) ??
      mediaUrl(cover?.url),
    featured: article.featured === true,
  };
}

/** Publish time for sorting; posts without a date sort last. */
const publishedAt = (post: BlogPost): number => Date.parse(post.date) || 0;

/** Sort comparator: newest publish date first. */
const newestFirst = (a: BlogPost, b: BlogPost): number => publishedAt(b) - publishedAt(a);

/**
 * Map the Strapi article list to index posts, newest first by publish date. Every view
 * (All, category pages, featured fallback) keeps this order, so it doesn't depend on the
 * CMS response order.
 */
export function toBlogPosts(
  articles: readonly StrapiArticle[],
  mediaUrl: (url: string | undefined) => string | undefined
): BlogPost[] {
  return articles.map((a) => toBlogPost(a, mediaUrl)).sort(newestFirst);
}

/** Most slides the featured spot shows, so posts left flagged by mistake don't pile up. */
export const MAX_FEATURED = 5;

/**
 * Editor-flagged posts (newest first, capped); more than one renders as a slider.
 * With none flagged, the newest post, so the spot is never empty (input is from toBlogPosts).
 */
export function pickFeatured(posts: readonly BlogPost[]): BlogPost[] {
  const flagged = posts.filter((p) => p.featured).slice(0, MAX_FEATURED);
  return flagged.length > 0 ? flagged : posts.slice(0, 1);
}

export function filterPosts(posts: readonly BlogPost[], filters: BlogFilters): BlogPost[] {
  const q = filters.q?.trim().toLowerCase();
  return posts.filter((p) => {
    if (filters.category && p.category?.slug !== filters.category) return false;
    if (filters.topic && !p.tags.some((t) => t.slug === filters.topic)) return false;
    if (!q) return true;
    const haystack = [p.title, p.description, p.author?.name ?? '', ...p.tags.map((t) => t.name)]
      .join(' ')
      .toLowerCase();
    return haystack.includes(q);
  });
}

export function paginate<T>(items: readonly T[], page: number, perPage: number): Page<T> {
  const total = items.length;
  const totalPages = Math.max(1, Math.ceil(total / perPage));
  const start = (page - 1) * perPage;
  return {
    items: items.slice(start, start + perPage),
    page,
    totalPages,
    total,
    outOfRange: page > totalPages,
  };
}

export function parseBlogIndexQuery(params: URLSearchParams, pathPage: number): BlogIndexQuery {
  const per = Number(params.get('per'));
  const perPage = (PER_PAGE_OPTIONS as readonly number[]).includes(per) ? per : DEFAULT_PER_PAGE;
  const topic = params.get('topic')?.trim() || undefined;
  const q = params.get('q')?.trim().slice(0, 100) || undefined;
  return {
    page: Number.isInteger(pathPage) && pathPage > 0 ? pathPage : 1,
    perPage,
    ...(topic ? { topic } : {}),
    ...(q ? { q } : {}),
  };
}

/** `/base` for page 1, `/base/N` otherwise, plus only non-default query params. */
export function buildBlogIndexUrl(base: string, query: BlogIndexQuery): string {
  const path = query.page > 1 ? `${base}/${query.page}` : base;
  const params = new URLSearchParams();
  if (query.topic) params.set('topic', query.topic);
  if (query.q) params.set('q', query.q);
  if (query.perPage !== DEFAULT_PER_PAGE) params.set('per', String(query.perPage));
  const qs = params.toString();
  return qs ? `${path}?${qs}` : path;
}

function uniqueTerms(terms: BlogTerm[]): BlogTerm[] {
  const bySlug = new Map(terms.map((t) => [t.slug, t]));
  return [...bySlug.values()].sort((a, b) => a.name.localeCompare(b.name));
}

const categoryRank = (slug: string): number => {
  const i = CATEGORY_ORDER.indexOf(slug);
  return i === -1 ? CATEGORY_ORDER.length : i;
};

/** Categories that have posts, in design order. */
export function categoriesOf(posts: readonly BlogPost[]): BlogTerm[] {
  return uniqueTerms(posts.flatMap((p) => (p.category ? [p.category] : []))).sort(
    (a, b) => categoryRank(a.slug) - categoryRank(b.slug) || a.name.localeCompare(b.name)
  );
}

export function topicsOf(posts: readonly BlogPost[]): BlogTerm[] {
  return uniqueTerms(posts.flatMap((p) => p.tags));
}

/** Blog Types switched on in the CMS (`showRowOnBlogIndex`) for their own row under the grid. */
export function rowCategoriesOf(articles: readonly StrapiArticle[]): BlogTerm[] {
  return uniqueTerms(
    articles.flatMap(({ blogType }) =>
      blogType?.slug && blogType.showRowOnBlogIndex
        ? [{ name: blogType.name, slug: blogType.slug }]
        : []
    )
  );
}

/** Latest posts per Blog Type row under the grid. */
const SPOTLIGHT_SIZE = 3;

/** Row headings that differ from the Blog Type name (Figma 370:27170). */
const SPOTLIGHT_TITLES: Readonly<Record<string, string>> = { engineering: 'Under the hood' };

export interface Spotlight {
  category: BlogTerm;
  /** Row heading; the "See all" link still uses the category name. */
  title: string;
  posts: BlogPost[];
}

/** A Blog Type row: its newest posts by publish date, under its heading. */
export function spotlightOf(posts: readonly BlogPost[], category: BlogTerm): Spotlight {
  return {
    category,
    title: SPOTLIGHT_TITLES[category.slug] ?? category.name,
    posts: filterPosts(posts, { category: category.slug })
      .sort(newestFirst)
      .slice(0, SPOTLIGHT_SIZE),
  };
}
