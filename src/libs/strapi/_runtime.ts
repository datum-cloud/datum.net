// src/libs/strapi/_runtime.ts
/**
 * Shared @datum-cloud/strapi-revalidate runtime.
 *
 * Cache driver selection (in priority order):
 *  1. Redis  — when REDIS_URL is set and a connection succeeds (multi-replica)
 *  2. File   — fallback for single-instance / local dev, or when Redis is down
 *
 * The file driver is always used as the persistent fallback so Strapi
 * outages don't take the site down even when Redis is the primary.
 *
 * Env vars:
 *  - STRAPI_URL              Strapi base URL
 *  - STRAPI_TOKEN            API token (Authorization: Bearer …)
 *  - STRAPI_CACHE_TTL        Primary cache TTL in seconds (default 2592000 = 30d)
 *  - STRAPI_TIMEOUT          Per-request timeout in seconds (default 6)
 *  - STRAPI_WEBHOOK_SECRET   Secret expected on inbound webhook requests
 *  - STRAPI_DEBUG            "true" to enable verbose cache/client logging
 *  - REDIS_URL               Redis connection URL (enables Redis primary cache)
 *  - REDIS_KEY_PREFIX        Key prefix in Redis (default "strapi:")
 */

import { cwd } from 'node:process';
import { loadEnv } from 'vite';
import Redis from 'ioredis';
import {
  CacheManager,
  FileCacheDriver,
  createWebhookHandler,
  revalidateConfigSchema,
  type CacheDriver,
} from '@datum-cloud/strapi-revalidate';
import { RedisCacheDriver } from './drivers/redis';
import { ResilientCacheDriver } from './drivers/resilient';
import { setPartial } from './partialCache';
import { createResilientStrapiClient } from './resilientGraphqlClient';

const DEFAULT_STRAPI_URL = 'https://grateful-excitement-dfe9d47bad.strapiapp.com';
const DEFAULT_CACHE_TTL_SECONDS = 30 * 24 * 60 * 60;
const DEFAULT_TIMEOUT_SECONDS = 6;

function readEnv(name: string): string | undefined {
  const value = process.env[name];
  if (typeof value === 'string' && value.length > 0) return value;
  return undefined;
}

// Local dev: merge .env into process.env so SSR routes reach Strapi without
// inlining secrets into build output.
if (!readEnv('STRAPI_TOKEN')) {
  Object.assign(process.env, loadEnv(process.env.NODE_ENV ?? 'development', cwd(), ''));
}

function readSeconds(name: string, fallback: number): number {
  const raw = readEnv(name);
  if (raw === undefined) return fallback;
  const parsed = parseInt(raw, 10);
  return Number.isNaN(parsed) || parsed <= 0 ? fallback : parsed;
}

const url = readEnv('STRAPI_URL') ?? DEFAULT_STRAPI_URL;
const token = readEnv('STRAPI_TOKEN');
const debug = readEnv('STRAPI_DEBUG') === 'true' || readEnv('STRAPI_DEBUG') === '1';
const ttl = readSeconds('STRAPI_CACHE_TTL', DEFAULT_CACHE_TTL_SECONDS);

const config = revalidateConfigSchema.parse({
  url,
  token,
  cache: { driver: 'file', dir: '.cache', fallbackDir: '.cache/strapi-fallback', ttl },
  timeout: readSeconds('STRAPI_TIMEOUT', DEFAULT_TIMEOUT_SECONDS) * 1000,
  retry: 0,
  debug,
  webhook: {
    secret: readEnv('STRAPI_WEBHOOK_SECRET'),
    tagMap: {},
  },
});

const fallback = new FileCacheDriver({ dir: '.cache/strapi-fallback' });

const redisUrl = readEnv('REDIS_URL');
const keyPrefix = readEnv('REDIS_KEY_PREFIX') ?? 'strapi:';

/** Key prefix used for all Redis keys in this app (default "strapi:"). */
export const redisKeyPrefix = keyPrefix;

const REDIS_CONNECT_TIMEOUT_MS = 2_000;

/**
 * Bounded backoff for reconnecting after the connection drops (Redis restart,
 * network blip, etc). Capped at 5s between attempts, retried indefinitely.
 *
 * This only governs *automatic* reconnection after a connection that was
 * once established later closes. The initial `client.connect()` call in
 * `resolvePrimaryCache` still fails fast: ioredis resolves/rejects that
 * promise on the very first `ready`/`close` event regardless of this
 * setting, so an unreachable Redis at boot still falls back to the file
 * cache immediately instead of retrying here.
 */
function reconnectRetryStrategy(times: number): number {
  return Math.min(times * 500, 5_000);
}

function createRedisClient(url: string): Redis {
  const client = new Redis(url, {
    lazyConnect: true,
    enableReadyCheck: false,
    connectTimeout: REDIS_CONNECT_TIMEOUT_MS,
    maxRetriesPerRequest: 1,
    retryStrategy: reconnectRetryStrategy,
  });

  // Avoid ioredis "Unhandled error event" noise when Redis is unreachable.
  client.on('error', () => {});
  if (debug) {
    client.on('reconnecting', (delay: number) =>
      console.debug(`[strapi-runtime] Redis connection lost, reconnecting in ${delay}ms`)
    );
    client.on('ready', () => console.debug('[strapi-runtime] Redis reconnected'));
  }

  return client;
}

async function resolvePrimaryCache(): Promise<{
  primary: CacheDriver;
  redisClient: Redis | null;
}> {
  const filePrimary = new FileCacheDriver({ dir: '.cache' });

  if (!redisUrl) {
    if (debug) console.debug('[strapi-runtime] Primary cache: file (.cache)');
    return { primary: filePrimary, redisClient: null };
  }

  const client = createRedisClient(redisUrl);

  try {
    await client.connect();
    await client.ping();
    if (debug) console.debug('[strapi-runtime] Primary cache: Redis at', redisUrl);
    const redisDriver = new RedisCacheDriver(client, keyPrefix);
    return {
      primary: new ResilientCacheDriver(redisDriver, filePrimary, { label: 'Redis', debug }),
      redisClient: client,
    };
  } catch {
    client.disconnect();
    console.warn(`[strapi-runtime] Redis not available at ${redisUrl}, using file cache (.cache)`);
    return { primary: filePrimary, redisClient: null };
  }
}

const { primary, redisClient: resolvedRedisClient } = await resolvePrimaryCache();

/**
 * Shared raw ioredis client. `null` when Redis is not configured or unreachable.
 * Import this in other libs (e.g. githubBacklog.ts) to reuse the same connection
 * instead of opening a second ioredis socket.
 */
export const redisClient: Redis | null = resolvedRedisClient;

/**
 * True when the shared Redis client is connected and ready to accept
 * commands right now. Callers must check this before issuing a command:
 * ioredis queues commands issued while `reconnecting` until the next
 * background reconnect attempt fires (see `reconnectRetryStrategy`), which
 * can take up to a few seconds and would otherwise stall the caller instead
 * of failing fast to the file cache fallback.
 */
export function isRedisReady(): boolean {
  return redisClient?.status === 'ready';
}

export const cache = new CacheManager({ primary, fallback, defaultTtl: ttl, debug });

/** TTL for data with denied fields, so it becomes complete soon after access is restored. */
const PARTIAL_CACHE_TTL_SECONDS = 5 * 60;

/** Cache data that has denied fields: short TTL, and an existing fallback copy is kept. */
export async function cachePartial(
  key: string,
  data: unknown,
  options: { tags: string[]; legacyKey: string }
): Promise<void> {
  await setPartial({ primary, fallback }, key, data, {
    ttl: PARTIAL_CACHE_TTL_SECONDS,
    ...options,
  });
}

/**
 * Delete a single key from the persistent fallback cache (`.cache/strapi-fallback`).
 *
 * Fallback entries normally outlive everything — they exist so Strapi outages
 * don't take the site down — but an `entry.delete`/`entry.unpublish` webhook
 * is an authoritative signal that the entry is really gone, not just that
 * Strapi is unreachable. Without this, `getWithFallback`/`getFallback` can't
 * tell "Strapi returned zero rows for this slug" apart from "Strapi timed
 * out", so they'd keep serving the stale fallback copy of deleted content
 * forever. Call this only when the caller has that authoritative signal.
 */
export async function deleteFallbackCache(key: string): Promise<void> {
  await fallback.delete(key);
  if (debug) {
    console.debug(`[strapi-runtime] deleted fallback cache key "${key}"`);
  }
}

/**
 * Delete all primary-cache keys whose names start with `prefix`.
 * Fallback entries are preserved (same semantics as `cache.delete`).
 * @returns Deleted key names
 */
export async function deletePrimaryCacheByPrefix(prefix: string): Promise<string[]> {
  const keys = await primary.keys(prefix);
  await Promise.all(keys.map((key) => cache.delete(key)));
  if (debug && keys.length > 0) {
    console.debug(
      `[strapi-runtime] deleted ${keys.length} primary cache key(s) with prefix "${prefix}"`
    );
  }
  return keys;
}

export const client = createResilientStrapiClient({
  url: config.url,
  token: config.token,
  timeout: config.timeout,
  retry: config.retry,
  debug,
});
export const webhook = createWebhookHandler({ config, cache });
export { config };
export type { RevalidateConfig } from '@datum-cloud/strapi-revalidate';
