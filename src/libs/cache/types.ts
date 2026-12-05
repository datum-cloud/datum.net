// src/libs/cache/types.ts
/**
 * Cache driver contract. Drivers (file, Redis, resilient wrapper) only store data; tag accounting
 * and the persistent fallback live in `CacheManager` (./manager.ts).
 */

/** Options accepted by `CacheDriver.set`. */
export interface CacheSetOptions {
  /** Time-to-live in **seconds**. Omit for no expiry. */
  ttl?: number;
  /** Tag names associated with this key, used by `deleteByTag`. */
  tags?: string[];
}

export interface CacheDriver {
  /** Returns the cached value for `key`, or `null` if missing or expired. */
  get<T>(key: string): Promise<T | null>;
  /** Stores `data` under `key` with optional ttl (seconds) and tags. */
  set<T>(key: string, data: T, options?: CacheSetOptions): Promise<void>;
  /** Removes a single key. No-op if absent. */
  delete(key: string): Promise<void>;
  /** Removes every key associated with `tag`. */
  deleteByTag(tag: string): Promise<void>;
  /** Removes every key managed by this driver. */
  clear(): Promise<void>;
  /** Lists all keys, optionally filtered by a string prefix. */
  keys(prefix?: string): Promise<string[]>;
}
