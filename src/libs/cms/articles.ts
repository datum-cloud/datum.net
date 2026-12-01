// src/libs/cms/articles.ts
/**
 * Blog articles from the Payload CMS.
 *
 * Replaces the Strapi article fetchers. Cache duties still go through the shared
 * `cache` from `libs/strapi/_runtime.ts` (Redis/file primary + persistent fallback), and the
 * cache keys are unchanged so the admin cache API, cache viewer and docs stay valid:
 *   `strapi-articles`           full list (tag `articles`)
 *   `strapi-article-<slug>`     one article (tag `article:<slug>`)
 *
 * Payload returns only published posts to the datum.net API client. Article bodies arrive
 * as the computed `contentMarkdown` field and are exposed as a single rich-text block, so
 * the pages' markdown pipeline is unchanged.
 */

import { getReadingTimeMinutesFromContent } from '@libs/string';
import { cache } from '../strapi/_runtime';
import { payloadGet, payloadGetAll, type PayloadList } from './client';
import { mapPostToArticle, type PayloadPost } from './mapper';
import type { StrapiArticle } from '../../types/strapi';

export const ARTICLES_CACHE_KEY = 'strapi-articles';
export const ARTICLE_CACHE_PREFIX = 'strapi-article-';

/** List fields. `contentMarkdown` is requested only to compute reading time, then dropped. */
const LIST_SELECT = {
  'select[title]': true,
  'select[slug]': true,
  'select[description]': true,
  'select[publishedAt]': true,
  'select[readingTimeMinutes]': true,
  'select[cover]': true,
  'select[author]': true,
  'select[category]': true,
  'select[contentMarkdown]': true,
} as const;

export interface ArticleSitemapRow {
  slug: string;
  originalPublishedAt?: string;
}

function isValidArticle(obj: unknown): obj is StrapiArticle {
  if (!obj || typeof obj !== 'object') return false;
  const article = obj as Record<string, unknown>;
  return typeof article.documentId === 'string' && typeof article.slug === 'string';
}

function isValidCachedArticles(data: unknown): data is StrapiArticle[] {
  return Array.isArray(data) && data.every(isValidArticle);
}

/**
 * Strip bodies and keep cover metadata only for the top 3 newest articles (the featured
 * ones) so the list cache stays small. Reading time is computed from the body first.
 * Articles are assumed newest-first (the query sorts by `-publishedAt`).
 */
export function transformArticleList(articles: StrapiArticle[]): StrapiArticle[] {
  const topCoverIds = new Set(articles.slice(0, 3).map((a) => a.documentId));

  return articles.map((article) => {
    const bodyContent = (article.blocks || [])
      .map((block) => block.body || '')
      .filter(Boolean)
      .join('\n\n');
    const readingTimeMinutes = bodyContent
      ? getReadingTimeMinutesFromContent(bodyContent)
      : article.readingTimeMinutes;

    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { blocks, cover, ...rest } = article;
    const base: StrapiArticle = { ...rest, readingTimeMinutes };

    if (topCoverIds.has(article.documentId) && cover) {
      base.cover = {
        url: cover.url,
        alternativeText: cover.alternativeText,
        width: cover.width,
        height: cover.height,
      };
    }
    return base;
  });
}

/**
 * Every published article, newest first. Reads cache first; when the CMS is unreachable,
 * serves stale data from the persistent fallback cache instead of returning empty.
 */
export async function fetchArticles(): Promise<StrapiArticle[]> {
  const cached = await cache.get<StrapiArticle[]>(ARTICLES_CACHE_KEY);
  if (cached && isValidCachedArticles(cached)) return cached;
  if (cached)
    console.warn('Invalid cached articles data detected, fetching fresh data from the CMS');

  const posts = await payloadGetAll<PayloadPost>('/api/posts', {
    sort: '-publishedAt',
    depth: 2,
    ...LIST_SELECT,
  });

  if (!posts) {
    console.warn('CMS unavailable — checking persistent fallback cache for articles');
    const fallback = await cache.getFallback<StrapiArticle[]>(ARTICLES_CACHE_KEY);
    if (fallback && isValidCachedArticles(fallback)) {
      console.warn(`Serving ${fallback.length} articles from stale fallback cache`);
      return fallback;
    }
    return [];
  }

  const articles = transformArticleList(posts.map(mapPostToArticle));
  await cache.set(ARTICLES_CACHE_KEY, articles, { tags: ['articles'] });
  return articles;
}

/** Articles in a category, derived from the cached full list. */
export async function fetchArticlesByCategory(categorySlug: string): Promise<StrapiArticle[]> {
  const articles = await fetchArticles();
  return articles.filter((article) => article.category?.slug === categorySlug);
}

/** Every published article slug + date for sitemap builders. */
export async function fetchArticleSitemapRows(): Promise<ArticleSitemapRow[]> {
  const posts = await payloadGetAll<Pick<PayloadPost, 'slug' | 'publishedAt'>>('/api/posts', {
    sort: '-publishedAt',
    depth: 0,
    'select[slug]': true,
    'select[publishedAt]': true,
  });
  if (posts) {
    return posts.map((p) => ({ slug: p.slug, originalPublishedAt: p.publishedAt ?? undefined }));
  }

  const articles = await fetchArticles();
  return articles.map((article) => ({
    slug: article.slug,
    originalPublishedAt: article.originalPublishedAt,
  }));
}

function withReadingTime(article: StrapiArticle): StrapiArticle {
  if (article.readingTimeMinutes || !article.blocks) return article;
  const bodyContent = article.blocks
    .map((block) => block.body || '')
    .filter(Boolean)
    .join('\n\n');
  if (bodyContent) article.readingTimeMinutes = getReadingTimeMinutesFromContent(bodyContent);
  return article;
}

async function readArticleDetailFallback(slug: string): Promise<StrapiArticle | null> {
  const fallback = await cache.getFallback<StrapiArticle>(`${ARTICLE_CACHE_PREFIX}${slug}`);
  return fallback && isValidArticle(fallback) ? fallback : null;
}

/** Fetch the full article (with body and SEO) from the CMS and persist it to the per-slug cache. */
async function pullArticleDetailFromApi(slug: string): Promise<StrapiArticle | null> {
  const result = await payloadGet<PayloadList<PayloadPost>>('/api/posts', {
    'where[slug][equals]': slug,
    limit: 1,
    depth: 2,
  });
  const post = result?.docs?.[0];
  if (!post) return null;

  // Prefer the stored reading time only when the body is missing; otherwise compute it.
  const article = mapPostToArticle(post);
  article.readingTimeMinutes = undefined;
  withReadingTime(article);
  if (!article.readingTimeMinutes)
    article.readingTimeMinutes = post.readingTimeMinutes ?? undefined;

  await cache.set(`${ARTICLE_CACHE_PREFIX}${slug}`, article, { tags: [`article:${slug}`] });
  return article;
}

/**
 * Fetch a single article by slug. Cached per slug; falls back to stale data when the CMS is
 * unreachable.
 */
export async function fetchArticleBySlug(slug: string): Promise<StrapiArticle | null> {
  const cacheKey = `${ARTICLE_CACHE_PREFIX}${slug}`;

  const cached = await cache.get<StrapiArticle>(cacheKey);
  if (cached && isValidArticle(cached)) return cached;
  if (cached) {
    console.warn(`Invalid cached article data detected for slug "${slug}", fetching fresh data`);
  }

  const fromApi = await pullArticleDetailFromApi(slug);
  if (fromApi) return fromApi;

  console.warn(`CMS returned nothing — checking persistent fallback cache for article "${slug}"`);
  const fallback = await readArticleDetailFallback(slug);
  if (fallback) {
    console.warn(`Serving article "${slug}" from stale fallback cache`);
    return fallback;
  }
  return null;
}

/**
 * Load article detail for a published slug, repopulating the per-slug cache on a miss before
 * giving up. Use in SSR blog routes instead of redirecting to 404 when the list cache already
 * contains the slug.
 */
export async function ensureArticleDetail(slug: string): Promise<StrapiArticle | null> {
  const article = await fetchArticleBySlug(slug);
  if (article) return article;

  const articles = await fetchArticles();
  if (!articles.some((entry) => entry.slug === slug)) return null;

  await cache.delete(`${ARTICLE_CACHE_PREFIX}${slug}`);

  const fromApi = await pullArticleDetailFromApi(slug);
  if (fromApi) return fromApi;

  const fallback = await readArticleDetailFallback(slug);
  if (fallback) return fallback;

  console.error(`[cms] Article "${slug}" is in the list cache but its detail could not be loaded`);
  return null;
}
