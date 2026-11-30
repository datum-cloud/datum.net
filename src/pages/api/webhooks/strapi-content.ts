// src/pages/api/webhooks/strapi-content.ts
/**
 * Strapi → datum.net webhook endpoint.
 *
 * Delegates secret verification, payload parsing, tag-based cache invalidation,
 * and cache warm to `@datum-cloud/strapi-revalidate`'s `createWebhookHandler`.
 * Warm failures propagate as HTTP 502 via `webhook.failOnWarmError` (0.3.0+).
 *
 * Header note: the package accepts `Authorization: Bearer <secret>`,
 * `X-Strapi-Signature`, `strapi-webhook-secret`, and `X-Webhook-Secret`.
 * The adapter below still maps `X-Webhook-Secret` → `Authorization: Bearer`
 * for callers that only check the Authorization header.
 */

export const prerender = false;

import type { APIRoute } from 'astro';
import { timingSafeEqual } from 'node:crypto';
import { payloadTooLargeResponse, readBodyWithLimit } from '@libs/readBodyWithLimit';
import { isSafeSlugSegment } from '@libs/strapi/slug';
import { createWebhookHandler } from '@datum-cloud/strapi-revalidate';
import type { WebhookEvent } from '@datum-cloud/strapi-revalidate';
import { cache, config, deleteFallbackCache } from '@libs/strapi/_runtime';
import { fetchStrapiArticles, fetchStrapiArticleBySlug } from '@libs/strapi/articles';
import { fetchStrapiTwinsPosts, TWINS_POSTS_CACHE_KEY } from '@libs/strapi/twinsPosts';
import {
  fetchStrapiAuthors,
  getStrapiTeamMembers,
  getStrapiCardMembers,
} from '@libs/strapi/authors';

/** Primary cache keys — must stay aligned with the Strapi fetcher modules. */
const ARTICLES_CACHE_KEY = 'strapi-articles';
const ARTICLE_CACHE_PREFIX = 'strapi-article-';
/** Pre-migration fallback key for article detail, still read as a backstop by articles.ts. */
const LEGACY_ARTICLE_FALLBACK_PREFIX = 'article-';
const AUTHORS_CACHE_KEY = 'strapi-authors';
const AUTHOR_SLUG_CACHE_PREFIX = 'strapi-author-slug-';
/** Strapi events that mean "the entry no longer exists" — skip the per-slug warm. */
const DELETE_EVENTS = new Set(['entry.delete', 'entry.unpublish']);

const WEBHOOK_AUTH_HEADERS = [
  'authorization',
  'x-strapi-signature',
  'strapi-webhook-secret',
  'x-webhook-secret',
] as const;

/**
 * Map Strapi Admin's `X-Webhook-Secret` to headers the revalidate package reads.
 */
function getWebhookHeader(request: Request, name: string): string | null {
  const lower = name.toLowerCase();

  if (lower === 'authorization') {
    const auth = request.headers.get('authorization');
    if (auth) return auth;
    const legacy = request.headers.get('x-webhook-secret');
    return legacy ? `Bearer ${legacy}` : null;
  }

  if (lower === 'strapi-webhook-secret') {
    return request.headers.get('strapi-webhook-secret') ?? request.headers.get('x-webhook-secret');
  }

  return request.headers.get(lower) ?? request.headers.get(name);
}

/**
 * Secret the caller presented, read in the same header order as the package's
 * `readSecret`, so the pre-check below accepts exactly what the package accepts.
 */
function readPresentedSecret(request: Request): string | null {
  const authorization = getWebhookHeader(request, 'authorization');
  const bearer = authorization ? /^Bearer\s+(.+)$/i.exec(authorization) : null;
  if (bearer) return bearer[1].trim();
  return (
    request.headers.get('x-strapi-signature') ??
    request.headers.get('strapi-webhook-secret') ??
    request.headers.get('x-webhook-secret')
  );
}

/** Constant-time check of the presented secret, done from headers before the body is read. */
function hasValidSecret(request: Request, secret: string): boolean {
  const presented = readPresentedSecret(request);
  if (!presented) return false;
  const expected = Buffer.from(secret, 'utf-8');
  const received = Buffer.from(presented, 'utf-8');
  return expected.length === received.length && timingSafeEqual(expected, received);
}

/** Log inbound webhook details when `STRAPI_DEBUG=true` (secrets redacted). */
function logWebhookRequest(request: Request, rawBody: string): void {
  if (!config.debug) return;

  const headers: Record<string, string> = {};
  for (const name of WEBHOOK_AUTH_HEADERS) {
    const value = request.headers.get(name);
    if (value) headers[name] = '[redacted]';
  }
  const contentType = request.headers.get('content-type');
  if (contentType) headers['content-type'] = contentType;

  let parsedBody: unknown = rawBody;
  if (rawBody.length > 0) {
    try {
      parsedBody = JSON.parse(rawBody);
    } catch {
      // Keep raw string when body isn't JSON.
    }
  }

  console.log('[Webhook] Incoming request', {
    headers,
    body: parsedBody,
  });
}

function logWebhookResponse(status: number, body: unknown): void {
  if (!config.debug) return;
  console.log('[Webhook] Response', { status, body });
}

async function assertPrimaryCache(key: string, label: string): Promise<void> {
  const value = await cache.get(key);
  if (value === null) {
    throw new Error(`Cache warm failed: primary cache miss for ${label} (${key})`);
  }
}

async function warmAfterRevalidate(event: WebhookEvent): Promise<void> {
  const isDelete = DELETE_EVENTS.has(event.event);

  // The slug becomes a file-cache key (FileCacheDriver joins keys into paths),
  // so a slug with `/`, `\` or `..` could unlink or write files outside the
  // cache directory. Same rule the /api/cache/strapi route already applies.
  if (event.slug && !isSafeSlugSegment(event.slug)) {
    throw new Error(`Rejected unsafe slug "${event.slug}"`);
  }

  switch (event.model) {
    case 'article': {
      const tasks: Promise<void>[] = [
        fetchStrapiArticles().then(() => assertPrimaryCache(ARTICLES_CACHE_KEY, 'articles list')),
      ];

      if (event.slug) {
        const slug = event.slug;
        if (isDelete) {
          // entry.delete/entry.unpublish is an authoritative "this is really gone" signal.
          // The fetch layer can't tell "Strapi returned zero rows" apart from "Strapi is
          // unreachable" and falls back to stale fallback data in both cases — without this,
          // the deleted/unpublished article would keep being served from fallback forever.
          tasks.push(deleteFallbackCache(`${ARTICLE_CACHE_PREFIX}${slug}`));
          tasks.push(deleteFallbackCache(`${LEGACY_ARTICLE_FALLBACK_PREFIX}${slug}`));
        } else {
          tasks.push(
            fetchStrapiArticleBySlug(slug).then(async (article) => {
              if (!article) {
                throw new Error(`Cache warm failed: could not load article "${slug}"`);
              }
              await assertPrimaryCache(`${ARTICLE_CACHE_PREFIX}${slug}`, `article "${slug}"`);
            })
          );
        }
      }

      await Promise.all(tasks);
      break;
    }
    case 'author': {
      // Order matters: refresh the source list first so derived caches are
      // computed from fresh data when getStrapiTeamMembers/getStrapiCardMembers run.
      await fetchStrapiAuthors();
      await Promise.all([getStrapiTeamMembers(), getStrapiCardMembers()]);
      await assertPrimaryCache(AUTHORS_CACHE_KEY, 'authors list');
      if (isDelete && event.slug) {
        // Same authoritative-deletion reasoning as the article case above.
        await deleteFallbackCache(`${AUTHOR_SLUG_CACHE_PREFIX}${event.slug}`);
      }
      break;
    }
    case 'twins-post': {
      await fetchStrapiTwinsPosts();
      await assertPrimaryCache(TWINS_POSTS_CACHE_KEY, 'twins posts list');
      break;
    }
    default:
      console.warn(`[Webhook] No warm strategy for model "${event.model}"`);
  }
}

const handle = createWebhookHandler({
  config: {
    ...config,
    webhook: {
      ...config.webhook,
      failOnWarmError: true,
      onRevalidate: warmAfterRevalidate,
    },
  },
  cache,
});

export const POST: APIRoute = async ({ request }) => {
  const startTime = Date.now();
  let status = 200;
  let body: unknown = {};

  // Fail closed: the package handler skips verification entirely when no secret is
  // configured, which would leave this cache-purge endpoint open to anyone. Reject
  // before delegating so a missing `STRAPI_WEBHOOK_SECRET` can never disable auth.
  if (!config.webhook?.secret) {
    console.error('[Webhook] STRAPI_WEBHOOK_SECRET is not configured — rejecting request');
    return new Response(JSON.stringify({ ok: false, error: 'Webhook secret not configured' }), {
      status: 503,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  // Authenticate from headers before touching the body, so an anonymous caller
  // cannot make the server buffer (or, in debug mode, parse and log) a large payload.
  if (!hasValidSecret(request, config.webhook.secret)) {
    return new Response(JSON.stringify({ ok: false, error: 'Unauthorized' }), {
      status: 401,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  // Read body once — Request streams are single-use, and we log the payload in debug mode.
  const bodyResult = await readBodyWithLimit(request);
  if (!bodyResult.ok) return payloadTooLargeResponse();
  const rawBody = bodyResult.body;
  logWebhookRequest(request, rawBody);

  // Adapt Astro's `Request` to the package's lowest-common-denominator shape.
  // Fetch `Headers` doesn't have a string index signature so the package's
  // `WebhookRequest` rejects it at the type level, even though `.get()` works
  // at runtime — wrap it so only the methods the handler needs are exposed.
  const webhookReq = {
    method: request.method,
    headers: {
      get: (name: string): string | null => getWebhookHeader(request, name),
    },
    text: () => Promise.resolve(rawBody),
    json: () => Promise.resolve(JSON.parse(rawBody.length > 0 ? rawBody : '{}')),
  };

  try {
    await handle(webhookReq, {
      status: (code) => {
        status = code;
      },
      json: (value) => {
        body = value;
      },
    });
  } catch (err) {
    console.error('[Webhook] Unexpected error from package handler:', err);
    status = 500;
    body = { ok: false, error: 'Internal server error' };
  }

  if (body && typeof body === 'object' && (status === 200 || status === 502)) {
    (body as Record<string, unknown>).duration = `${Date.now() - startTime}ms`;
  }

  logWebhookResponse(status, body);

  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
};
