// src/pages/api/webhooks/payload-content.ts
/**
 * Payload CMS -> datum.net webhook endpoint (blog articles, authors/team, twins posts).
 *
 * Contract (see the payload repo's docs/datum-net-integration.md):
 *   POST JSON { event, collection, id, slug, timestamp }
 *   X-Datum-Timestamp: <unix seconds>
 *   X-Datum-Signature: sha256=<hex HMAC-SHA256(secret, "<timestamp>.<raw body>")>
 *
 * The shared secret is `STRAPI_WEBHOOK_SECRET` (same value the CMS signs with). The request is
 * authenticated before any cache work happens, and the endpoint fails closed without a secret.
 *
 *   posts       refresh the list; refresh the article for `slug` (or drop it on delete/unpublish)
 *   categories  refresh the list and drop cached article details (category names are embedded)
 *   authors     refresh the author list, team and /hello cards (drop the author's slug entry on
 *               delete), then drop cached article details and refresh the article list
 *               (author fields are embedded in articles)
 *   twins-posts refresh the /about "Twins in the Loop" list
 */

export const prerender = false;

import type { APIRoute } from 'astro';
import { payloadTooLargeResponse, readBodyWithLimit } from '@libs/readBodyWithLimit';
import { isSafeSlugSegment } from '@libs/cache/slug';
import { cache, deleteFallbackCache, deletePrimaryCacheByPrefix } from '@libs/cache/runtime';
import {
  ARTICLES_CACHE_KEY,
  ARTICLE_CACHE_PREFIX,
  fetchArticleBySlug,
  fetchArticles,
} from '@libs/cms/articles';
import {
  AUTHORS_CACHE_KEY,
  AUTHOR_SLUG_CACHE_PREFIX,
  fetchAuthors,
  getCardMembers,
  getTeamMembers,
} from '@libs/cms/authors';
import { fetchTwinsPosts, TWINS_POSTS_CACHE_KEY } from '@libs/cms/twinsPosts';
import {
  parseCmsWebhookPayload,
  verifyCmsWebhook,
  type CmsWebhookPayload,
} from '@libs/cms/webhook';

function json(status: number, body: Record<string, unknown>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

async function assertPrimaryCache(key: string, label: string): Promise<void> {
  if ((await cache.get(key)) === null) {
    throw new Error(`Cache warm failed: primary cache miss for ${label} (${key})`);
  }
}

async function refreshList(): Promise<void> {
  await cache.invalidate('articles');
  await fetchArticles();
  await assertPrimaryCache(ARTICLES_CACHE_KEY, 'articles list');
}

async function applyEvent(payload: CmsWebhookPayload): Promise<void> {
  if (payload.collection === 'posts') {
    const gone = payload.event === 'document.deleted' || payload.event === 'document.unpublished';
    const slug = payload.slug;

    if (slug) {
      await cache.invalidate(`article:${slug}`);
      if (gone) {
        // An authoritative "this is gone" signal. The fetch layer cannot tell "zero rows" from
        // "CMS unreachable" and would serve the stale fallback copy forever without this.
        await deleteFallbackCache(`${ARTICLE_CACHE_PREFIX}${slug}`);
      }
    }

    // Refresh the list first so a deleted article disappears from it, then warm the detail.
    await refreshList();

    if (slug && !gone) {
      const article = await fetchArticleBySlug(slug);
      if (!article) throw new Error(`Cache warm failed: could not load article "${slug}"`);
      await assertPrimaryCache(`${ARTICLE_CACHE_PREFIX}${slug}`, `article "${slug}"`);
    }
    return;
  }

  if (payload.collection === 'twins-posts') {
    await cache.invalidate('twins-posts');
    await fetchTwinsPosts();
    await assertPrimaryCache(TWINS_POSTS_CACHE_KEY, 'twins posts list');
    return;
  }

  if (payload.collection === 'authors') {
    // Every author view is tagged `authors`. Refresh the source list first so the derived team and
    // card lists are computed from fresh data.
    await cache.invalidate('authors');
    if (payload.event === 'document.deleted' && payload.slug) {
      // Authoritative "gone": otherwise the slug lookup would keep serving its fallback copy.
      await deleteFallbackCache(`${AUTHOR_SLUG_CACHE_PREFIX}${payload.slug}`);
    }
    await fetchAuthors();
    await Promise.all([getTeamMembers(), getCardMembers()]);
    await assertPrimaryCache(AUTHORS_CACHE_KEY, 'authors list');
  }

  // categories / authors: embedded in every article, so drop cached details (refilled lazily).
  await deletePrimaryCacheByPrefix(ARTICLE_CACHE_PREFIX);
  await refreshList();
}

export const POST: APIRoute = async ({ request }) => {
  const startTime = Date.now();
  const secret = process.env.STRAPI_WEBHOOK_SECRET || undefined;

  // Fail closed: without a secret this cache-purge endpoint must never be open.
  if (!secret) {
    console.error('[cms-webhook] STRAPI_WEBHOOK_SECRET is not configured — rejecting request');
    return json(503, { ok: false, error: 'Webhook secret not configured' });
  }

  // Cheap header check first so anonymous callers cannot make the server buffer a big body.
  if (!request.headers.get('x-datum-signature') || !request.headers.get('x-datum-timestamp')) {
    return json(401, { ok: false, error: 'Unauthorized' });
  }

  const bodyResult = await readBodyWithLimit(request);
  if (!bodyResult.ok) return payloadTooLargeResponse();
  const rawBody = bodyResult.body;

  if (!verifyCmsWebhook(rawBody, request.headers, secret)) {
    return json(401, { ok: false, error: 'Unauthorized' });
  }

  const payload = parseCmsWebhookPayload(rawBody);
  if (!payload) return json(400, { ok: false, error: 'Invalid payload' });

  // The slug becomes a file-cache key, so a slug with `/`, `\` or `..` could touch files
  // outside the cache directory. Same rule the cache API applies. A 4xx is not retried.
  if (payload.slug && !isSafeSlugSegment(payload.slug)) {
    return json(400, { ok: false, error: 'Invalid slug' });
  }

  try {
    await applyEvent(payload);
  } catch (err) {
    console.error('[cms-webhook] Warm failed:', err instanceof Error ? err.message : err);
    return json(502, { ok: false, error: 'Cache refresh failed' });
  }

  return json(200, {
    ok: true,
    event: payload.event,
    collection: payload.collection,
    slug: payload.slug,
    duration: `${Date.now() - startTime}ms`,
  });
};
