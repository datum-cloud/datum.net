/**
 * Loads Datum Labs posts (issue #1958) from two public sources and merges them:
 * - github.com/datum-labs/shorts: one GitHub API call lists the tree, then each
 *   `short-<topic>.md` is read from raw.githubusercontent.com (not API rate-limited).
 * - datum-labs/patchwork: the published `labs.json` feed (see `patchworkFeed.ts`).
 *
 * Cache: Redis when the Strapi runtime has a client (shared across replicas), else an
 * in-memory value, one entry per source. Entries are fresh for `ttlMs` (1 h); a failed refresh
 * keeps serving the last good list, so an outage of one source never empties /labs.
 */
import { SHORTS_BRANCH, SHORTS_REPO, rawUrl, shortFileName, toLabsPost } from './labsIndex.ts';
import type { LabsPost } from './labsIndex.ts';
import { loadPatchworkPosts } from './patchworkFeed.ts';

export interface ShortsFetcher {
  listTopics(): Promise<string[]>;
  /** Raw markdown, or null when the topic has no short file. */
  readShort(topic: string): Promise<string | null>;
}

interface CachedShorts {
  fetchedAt: number;
  posts: LabsPost[];
}

export interface ShortsStore {
  get(): Promise<CachedShorts | null>;
  set(value: CachedShorts): Promise<void>;
  clear(): Promise<void>;
}

const DEFAULT_TTL_MS = 60 * 60 * 1000;
const DEFAULT_RETRY_MS = 5 * 60 * 1000;
const FETCH_TIMEOUT_MS = 8000;
const SHORT_PATH = /^shorts\/([^/]+)\/short-([^/]+)\.md$/;

/** Topics that have a `shorts/<topic>/short-<topic>.md` file; reference files are not posts. */
export function topicsFromTree(paths: readonly string[]): string[] {
  return paths.flatMap((path) => {
    const m = path.match(SHORT_PATH);
    return m && m[1] === m[2] ? [m[1]] : [];
  });
}

async function get(url: string, accept: string): Promise<Response> {
  return fetch(url, {
    headers: { Accept: accept, 'User-Agent': 'datum-net-labs' },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
}

export function githubShortsFetcher(): ShortsFetcher {
  return {
    async listTopics() {
      const res = await get(
        `https://api.github.com/repos/${SHORTS_REPO}/git/trees/${SHORTS_BRANCH}?recursive=1`,
        'application/vnd.github+json'
      );
      if (!res.ok) throw new Error(`GitHub tree ${res.status}`);
      const body = (await res.json()) as { tree?: { path: string; type: string }[] };
      return topicsFromTree((body.tree ?? []).filter((n) => n.type === 'blob').map((n) => n.path));
    },
    async readShort(topic) {
      const res = await get(rawUrl(topic, shortFileName(topic)), 'text/plain');
      if (res.status === 404) return null;
      if (!res.ok) throw new Error(`GitHub raw ${res.status}`);
      return res.text();
    },
  };
}

export function memoryStore(): ShortsStore {
  let value: CachedShorts | null = null;
  return {
    get: async () => value,
    set: async (v) => {
      value = v;
    },
    clear: async () => {
      value = null;
    },
  };
}

/** Redis when available, memory otherwise. Imported lazily so unit tests skip the runtime. */
function runtimeStore(name: string): ShortsStore {
  const memory = memoryStore();
  const KEY_TTL_SECONDS = 7 * 24 * 60 * 60; // keep stale copies for outages
  const redis = async () => {
    try {
      const { redisClient, redisKeyPrefix } = await import('../strapi/_runtime');
      return redisClient ? { client: redisClient, key: `${redisKeyPrefix}github:${name}` } : null;
    } catch {
      return null;
    }
  };
  return {
    async get() {
      const r = await redis();
      if (r) {
        try {
          const raw = await r.client.get(r.key);
          if (raw) return JSON.parse(raw) as CachedShorts;
        } catch {
          /* fall through to memory */
        }
      }
      return memory.get();
    },
    async set(value) {
      await memory.set(value);
      const r = await redis();
      if (r)
        await r.client.set(r.key, JSON.stringify(value), 'EX', KEY_TTL_SECONDS).catch(() => {});
    },
    async clear() {
      await memory.clear();
      const r = await redis();
      if (r) await r.client.del(r.key).catch(() => 0);
    },
  };
}

export interface CacheOptions {
  store?: ShortsStore;
  ttlMs?: number;
  /** After a failed refresh, wait this long before asking the source again. */
  retryMs?: number;
  now?: () => number;
}

export interface LabsSource {
  loadShorts(): Promise<LabsPost[]>;
  invalidate(): Promise<void>;
}

/** Caches whatever `load` returns, serving the last good list when it throws. */
export function createCachedSource(
  label: string,
  load: () => Promise<LabsPost[]>,
  options: CacheOptions = {}
): LabsSource {
  const store = options.store ?? memoryStore();
  const ttlMs = options.ttlMs ?? DEFAULT_TTL_MS;
  const retryMs = Math.min(options.retryMs ?? DEFAULT_RETRY_MS, ttlMs);
  const now = options.now ?? Date.now;
  let inFlight: Promise<LabsPost[]> | null = null;

  async function refresh(stale: CachedShorts | null): Promise<LabsPost[]> {
    try {
      const posts = await load();
      await store.set({ fetchedAt: now(), posts });
      return posts;
    } catch (error) {
      console.error(`[labs] Failed to load ${label}:`, error);
      const posts = stale?.posts ?? [];
      // Keep serving what we have and back off, instead of fetching on every request.
      await store.set({ fetchedAt: now() - ttlMs + retryMs, posts }).catch(() => {});
      return posts;
    }
  }

  async function loadShorts(): Promise<LabsPost[]> {
    const cached = await store.get();
    if (cached && now() - cached.fetchedAt <= ttlMs) return cached.posts;
    inFlight ??= refresh(cached).finally(() => {
      inFlight = null;
    });
    return inFlight;
  }

  return { loadShorts, invalidate: () => store.clear() };
}

/** One list out of several sources. On a shared slug the later source wins. */
export function mergeSources(sources: readonly LabsSource[]) {
  async function loadShorts(): Promise<LabsPost[]> {
    const lists = await Promise.all(sources.map((source) => source.loadShorts()));
    return [...new Map(lists.flat().map((post) => [post.slug, post])).values()];
  }

  async function getShort(slug: string): Promise<LabsPost | null> {
    return (await loadShorts()).find((p) => p.slug === slug) ?? null;
  }

  async function invalidate(): Promise<void> {
    await Promise.all(sources.map((source) => source.invalidate()));
  }

  return { loadShorts, getShort, invalidate };
}

export interface ShortsSourceOptions extends CacheOptions {
  fetcher?: ShortsFetcher;
}

/** The datum-labs/shorts repo on its own. */
export function createShortsSource(options: ShortsSourceOptions = {}) {
  const fetcher = options.fetcher ?? githubShortsFetcher();
  const load = async () => {
    const topics = await fetcher.listTopics();
    const files = await Promise.all(topics.map((t) => fetcher.readShort(t)));
    return topics.flatMap((topic, i) => {
      const raw = files[i];
      return raw ? [toLabsPost(topic, raw)] : [];
    });
  };
  return mergeSources([createCachedSource('shorts from GitHub', load, options)]);
}

// Bump the version in these keys when `LabsPost` changes, so old cached posts are not reused.
const defaultSource = mergeSources([
  createShortsSource({ store: runtimeStore('labs-shorts:v3') }),
  createCachedSource('the patchwork feed', () => loadPatchworkPosts(), {
    store: runtimeStore('labs-patchwork:v3'),
  }),
]);

export const loadShorts = () => defaultSource.loadShorts();
export const getShort = (slug: string) => defaultSource.getShort(slug);
export const invalidateShortsCache = () => defaultSource.invalidate();
