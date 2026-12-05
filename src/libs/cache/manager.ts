// src/libs/cache/manager.ts
/**
 * Cache facade used by the CMS and GitHub fetchers and the webhooks:
 *  - every `set()` also writes a persistent fallback copy (no TTL), so a CMS outage serves stale
 *    content instead of failing;
 *  - `getWithFallback()`: primary hit -> fetcher -> fallback;
 *  - `invalidate(tag)` drops tagged primary entries and keeps the fallback.
 */
import type { CacheDriver, CacheSetOptions } from './types';

export interface CacheManagerOptions {
  primary: CacheDriver;
  fallback: CacheDriver;
  /** Default TTL in seconds (default 3600). */
  defaultTtl?: number;
  debug?: boolean;
}

export class CacheManager {
  private readonly primary: CacheDriver;
  private readonly fallback: CacheDriver;
  private readonly defaultTtl: number;
  private readonly debug: boolean;

  constructor(options: CacheManagerOptions) {
    this.primary = options.primary;
    this.fallback = options.fallback;
    this.defaultTtl = options.defaultTtl ?? 3600;
    this.debug = options.debug ?? false;
  }

  /** Read from the primary cache. `null` on miss or expiry. */
  async get<T>(key: string): Promise<T | null> {
    const value = await this.primary.get<T>(key);
    if (this.debug) console.debug(`[cache] ${value === null ? 'MISS' : 'HIT'} -> ${key}`);
    return value;
  }

  /** Read from the persistent fallback cache. `null` if never populated. */
  async getFallback<T>(key: string): Promise<T | null> {
    return this.fallback.get<T>(key);
  }

  /**
   * Primary hit, else `fetcher()` (written to both caches on success), else the fallback copy.
   * The fetcher returns `null` to signal failure.
   */
  async getWithFallback<T>(
    key: string,
    fetcher: () => Promise<T | null>,
    options: CacheSetOptions = {}
  ): Promise<T | null> {
    const cached = await this.get<T>(key);
    if (cached !== null) return cached;
    const fresh = await fetcher();
    if (fresh !== null) {
      await this.set(key, fresh, options);
      return fresh;
    }
    if (this.debug) console.debug(`[cache] fetcher returned null, reading fallback -> ${key}`);
    return this.getFallback<T>(key);
  }

  /** Write the primary (TTL + tags) and the fallback (no TTL, no tags). */
  async set<T>(key: string, data: T, options: CacheSetOptions = {}): Promise<void> {
    await this.primary.set(key, data, { ttl: options.ttl ?? this.defaultTtl, tags: options.tags });
    await this.fallback.set(key, data);
  }

  /** Remove a key from the primary cache; the fallback is kept. */
  async delete(key: string): Promise<void> {
    await this.primary.delete(key);
  }

  /** Drop every primary entry tagged `tag`; the fallback is kept. */
  async invalidate(tag: string): Promise<void> {
    await this.primary.deleteByTag(tag);
    if (this.debug) console.debug(`[cache] invalidated tag -> ${tag}`);
  }

  /** Drop all primary entries; the fallback is kept. */
  async invalidateAll(): Promise<void> {
    await this.primary.clear();
    if (this.debug) console.debug('[cache] invalidated all');
  }
}
