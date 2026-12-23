// src/libs/lastGoodSource.ts
/**
 * Loads a list through a cache without ever caching a failure.
 *
 * A failed or empty fetch is not written to the cache. Until the next attempt
 * (`retryDelayMs`), callers get the last good list, or an empty one if there is none.
 */

export interface LastGoodSourceOptions<T> {
  label: string;
  readCache: () => Promise<T[] | null>;
  writeCache: (items: T[]) => Promise<void>;
  /** Must throw when the upstream fails. */
  fetchFresh: () => Promise<T[]>;
  retryDelayMs: number;
  now?: () => number;
}

export interface LastGoodSource<T> {
  /** Cached or fresh list. Never throws. */
  load: () => Promise<T[]>;
  /** Fetch now and replace the cache. Throws on failure and leaves the cache as it was. */
  refresh: () => Promise<T[]>;
}

export function createLastGoodSource<T>({
  label,
  readCache,
  writeCache,
  fetchFresh,
  retryDelayMs,
  now = Date.now,
}: LastGoodSourceOptions<T>): LastGoodSource<T> {
  let lastGood: T[] = [];
  let retryAt = 0;

  async function refresh(): Promise<T[]> {
    const items = await fetchFresh();
    if (items.length === 0) throw new Error(`[${label}] Upstream returned an empty list`);
    lastGood = items;
    retryAt = 0;
    await writeCache(items);
    return items;
  }

  async function load(): Promise<T[]> {
    const cached = await readCache();
    if (cached && cached.length > 0) {
      lastGood = cached;
      return cached;
    }
    if (now() < retryAt) return lastGood;

    try {
      return await refresh();
    } catch (err) {
      retryAt = now() + retryDelayMs;
      console.error(`[${label}] Fetch failed, serving ${lastGood.length} last good items:`, err);
      return lastGood;
    }
  }

  return { load, refresh };
}
