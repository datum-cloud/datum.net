// src/libs/cms/twinsPosts.ts
/**
 * "Twins in the Loop" posts shown on /about, from the Payload CMS (`twins-posts`).
 *
 * The newest posts are cached under one key (tagged `twins-posts`); a CMS outage
 * serves the stale fallback copy instead of an empty list.
 *
 * Cache key:
 *   `strapi-twins-posts-v2` — newest posts, newest first (tagged `twins-posts`).
 *   The `-v2` suffix keeps the list cached from Strapi from being served after the switch.
 */

import { cache } from '../strapi/_runtime';
import { payloadGet, type PayloadList } from './client';
import { mapTwinsPost, type PayloadTwinsPost } from './mapper';
import type { StrapiTwinsPost } from '../../types/strapi';

export const TWINS_POSTS_CACHE_KEY = 'strapi-twins-posts-v2';

/** How many posts the cached list keeps; the /about section renders at most this many. */
export const TWINS_POSTS_LIMIT = 3;

function isValidTwinsPost(obj: unknown): obj is StrapiTwinsPost {
  if (!obj || typeof obj !== 'object') return false;
  const post = obj as Record<string, unknown>;
  return (
    typeof post.documentId === 'string' &&
    typeof post.title === 'string' &&
    typeof post.slug === 'string' &&
    typeof post.published === 'string'
  );
}

function isValidCachedTwinsPosts(data: unknown): data is StrapiTwinsPost[] {
  return Array.isArray(data) && data.every(isValidTwinsPost);
}

/**
 * Newest published twins posts (at most `TWINS_POSTS_LIMIT`). Reads cache first; on
 * CMS failure serves the persistent fallback cache, else an empty list so the section
 * can hide itself.
 */
export async function fetchTwinsPosts(): Promise<StrapiTwinsPost[]> {
  const cached = await cache.get<StrapiTwinsPost[]>(TWINS_POSTS_CACHE_KEY);
  if (cached && isValidCachedTwinsPosts(cached)) return cached;

  const result = await payloadGet<PayloadList<PayloadTwinsPost>>('/api/twins-posts', {
    sort: '-published',
    limit: TWINS_POSTS_LIMIT,
    depth: 1,
    'select[title]': true,
    'select[slug]': true,
    'select[description]': true,
    'select[author]': true,
    'select[type]': true,
    'select[published]': true,
    'select[canonical]': true,
    'select[embedUrl]': true,
    'select[cover]': true,
  });

  if (!result || !Array.isArray(result.docs)) {
    console.warn('[cms] twins posts unavailable — checking persistent fallback cache');
    const fallback = await cache.getFallback<StrapiTwinsPost[]>(TWINS_POSTS_CACHE_KEY);
    if (fallback && isValidCachedTwinsPosts(fallback)) return fallback;
    return [];
  }

  const posts = result.docs.map(mapTwinsPost).filter(isValidTwinsPost);
  // An empty answer is authoritative ("nothing published"), so cache it like any other list.
  await cache.set(TWINS_POSTS_CACHE_KEY, posts, { tags: ['twins-posts'] });
  return posts;
}
