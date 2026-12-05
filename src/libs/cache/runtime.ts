// src/libs/cache/runtime.ts
/**
 * Shared server-side cache for CMS (Payload) and GitHub data.
 *
 * Primary cache (in priority order):
 *  1. Redis: when REDIS_URL is set and a connection succeeds (multi-replica)
 *  2. File (`.cache`): single instance / local dev, or when Redis is down
 *
 * Every write is mirrored to a persistent file fallback (`.cache/strapi-fallback`, path kept for
 * existing instances) so a CMS outage serves stale content instead of failing.
 *
 * Env vars:
 *  - CACHE_TTL          Primary cache TTL in seconds (default 2592000 = 30d). Old name STRAPI_CACHE_TTL
 *                       still read.
 *  - CACHE_DEBUG        "true" for verbose cache logging. Old name STRAPI_DEBUG still read.
 *  - REDIS_URL          Redis connection URL (enables the Redis primary cache)
 *  - REDIS_KEY_PREFIX   Key prefix in Redis (default "strapi:", kept so existing keys stay valid)
 */

import { cwd } from 'node:process';
import { loadEnv } from 'vite';
import Redis from 'ioredis';
import { RedisCacheDriver } from './drivers/redis';
import { ResilientCacheDriver } from './drivers/resilient';
import { FileCacheDriver } from './drivers/file';
import { CacheManager } from './manager';
import type { CacheDriver } from './types';

const DEFAULT_CACHE_TTL_SECONDS = 30 * 24 * 60 * 60;

function readEnv(name: string): string | undefined {
  const value = process.env[name];
  if (typeof value === 'string' && value.length > 0) return value;
  return undefined;
}

// Local dev: merge .env into process.env so SSR routes see PAYLOAD_* and REDIS_* without inlining
// secrets into the build output. Deployed instances get their env from the platform.
if (!readEnv('PAYLOAD_API_KEY')) {
  Object.assign(process.env, loadEnv(process.env.NODE_ENV ?? 'development', cwd(), ''));
}

function readSeconds(name: string, fallback: number): number {
  const raw = readEnv(name);
  if (raw === undefined) return fallback;
  const parsed = parseInt(raw, 10);
  return Number.isNaN(parsed) || parsed <= 0 ? fallback : parsed;
}

const debugFlag = readEnv('CACHE_DEBUG') ?? readEnv('STRAPI_DEBUG');
const debug = debugFlag === 'true' || debugFlag === '1';
const ttl = readEnv('CACHE_TTL')
  ? readSeconds('CACHE_TTL', DEFAULT_CACHE_TTL_SECONDS)
  : readSeconds('STRAPI_CACHE_TTL', DEFAULT_CACHE_TTL_SECONDS);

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
      console.debug(`[cache] Redis connection lost, reconnecting in ${delay}ms`)
    );
    client.on('ready', () => console.debug('[cache] Redis reconnected'));
  }

  return client;
}

async function resolvePrimaryCache(): Promise<{
  primary: CacheDriver;
  redisClient: Redis | null;
}> {
  const filePrimary = new FileCacheDriver({ dir: '.cache' });

  if (!redisUrl) {
    if (debug) console.debug('[cache] Primary cache: file (.cache)');
    return { primary: filePrimary, redisClient: null };
  }

  const client = createRedisClient(redisUrl);

  try {
    await client.connect();
    await client.ping();
    if (debug) console.debug('[cache] Primary cache: Redis at', redisUrl);
    const redisDriver = new RedisCacheDriver(client, keyPrefix);
    return {
      primary: new ResilientCacheDriver(redisDriver, filePrimary, { label: 'Redis', debug }),
      redisClient: client,
    };
  } catch {
    client.disconnect();
    console.warn(`[cache] Redis not available at ${redisUrl}, using file cache (.cache)`);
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

/**
 * Delete a single key from the persistent fallback cache (`.cache/strapi-fallback`).
 *
 * Fallback entries normally outlive everything — they exist so CMS outages
 * don't take the site down — but an `entry.delete`/`entry.unpublish` webhook
 * is an authoritative signal that the entry is really gone, not just that
 * the CMS is unreachable. Without this, `getWithFallback`/`getFallback` can't
 * tell "the CMS returned zero rows for this slug" apart from "the CMS timed
 * out", so they'd keep serving the stale fallback copy of deleted content
 * forever. Call this only when the caller has that authoritative signal.
 */
export async function deleteFallbackCache(key: string): Promise<void> {
  await fallback.delete(key);
  if (debug) {
    console.debug(`[cache] deleted fallback cache key "${key}"`);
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
    console.debug(`[cache] deleted ${keys.length} primary cache key(s) with prefix "${prefix}"`);
  }
  return keys;
}
