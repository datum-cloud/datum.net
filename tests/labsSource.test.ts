// Labs posts come from GitHub at request time. These tests pin what a reader gets when GitHub is
// slow, down or missing a file: cached posts are reused, a failed refresh serves the last good
// list instead of an error, and only `short-<topic>.md` files become posts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createShortsSource,
  memoryStore,
  topicsFromTree,
  type ShortsFetcher,
} from '../src/libs/labs/shortsSource.ts';

const short = (title: string) => `---\ntitle: ${title}\ndate: Nov 2026\n---\n\nBody\n`;

function fakeFetcher(files: Record<string, string | null>) {
  const calls = { list: 0, read: 0 };
  let fail = false;
  const fetcher: ShortsFetcher = {
    async listTopics() {
      calls.list++;
      if (fail) throw new Error('GitHub down');
      return Object.keys(files);
    },
    async readShort(topic) {
      calls.read++;
      if (fail) throw new Error('GitHub down');
      return files[topic] ?? null;
    },
  };
  return { fetcher, calls, setFail: (v: boolean) => (fail = v) };
}

test('topicsFromTree keeps only short-<topic>.md files', () => {
  assert.deepEqual(
    topicsFromTree([
      'shorts/istio/short-istio.md',
      'shorts/istio/short-istio-reference.md',
      'shorts/alb-as-httpd/short-alb-as-httpd-reference.md',
      'shorts/x/assets/short-x.md',
      'README.md',
    ]),
    ['istio']
  );
});

test('loadShorts skips topics without a short file', async () => {
  const { fetcher } = fakeFetcher({ istio: short('Istio'), 'alb-as-httpd': null });
  const source = createShortsSource({ fetcher, store: memoryStore() });
  const posts = await source.loadShorts();
  assert.deepEqual(
    posts.map((p) => p.slug),
    ['istio']
  );
});

test('loadShorts caches', async () => {
  const { fetcher, calls } = fakeFetcher({ istio: short('Istio') });
  const source = createShortsSource({ fetcher, store: memoryStore() });
  await source.loadShorts();
  await source.loadShorts();
  assert.equal(calls.list, 1);
});

test('loadShorts refreshes after the TTL', async () => {
  let now = 0;
  const { fetcher, calls } = fakeFetcher({ istio: short('Istio') });
  const source = createShortsSource({
    fetcher,
    store: memoryStore(),
    ttlMs: 1000,
    now: () => now,
  });
  await source.loadShorts();
  now = 1001;
  await source.loadShorts();
  assert.equal(calls.list, 2);
});

test('loadShorts returns stale cache on fetch error', async () => {
  let now = 0;
  const { fetcher, setFail } = fakeFetcher({ istio: short('Istio') });
  const source = createShortsSource({
    fetcher,
    store: memoryStore(),
    ttlMs: 1000,
    now: () => now,
  });
  await source.loadShorts();
  setFail(true);
  now = 5000;
  const posts = await source.loadShorts();
  assert.deepEqual(
    posts.map((p) => p.slug),
    ['istio']
  );
});

test('loadShorts returns [] when GitHub fails with no cache', async () => {
  const { fetcher, setFail } = fakeFetcher({});
  setFail(true);
  const source = createShortsSource({ fetcher, store: memoryStore() });
  assert.deepEqual(await source.loadShorts(), []);
});

test('loadShorts shares one fetch between concurrent callers', async () => {
  const { fetcher, calls } = fakeFetcher({ istio: short('Istio') });
  const source = createShortsSource({ fetcher, store: memoryStore() });
  await Promise.all([source.loadShorts(), source.loadShorts()]);
  assert.equal(calls.list, 1);
});

test('getShort returns null for unknown topic', async () => {
  const { fetcher } = fakeFetcher({ istio: short('Istio') });
  const source = createShortsSource({ fetcher, store: memoryStore() });
  assert.equal(await source.getShort('nope'), null);
  assert.equal((await source.getShort('istio'))?.title, 'Istio');
});

test('invalidate forces a refetch', async () => {
  const { fetcher, calls } = fakeFetcher({ istio: short('Istio') });
  const source = createShortsSource({ fetcher, store: memoryStore() });
  await source.loadShorts();
  await source.invalidate();
  await source.loadShorts();
  assert.equal(calls.list, 2);
});

test('a failed refresh waits before retrying GitHub', async () => {
  let now = 0;
  const { fetcher, calls, setFail } = fakeFetcher({ istio: short('Istio') });
  const source = createShortsSource({
    fetcher,
    store: memoryStore(),
    ttlMs: 60_000,
    retryMs: 10_000,
    now: () => now,
  });
  await source.loadShorts();
  setFail(true);
  now = 70_000;
  await source.loadShorts(); // fails, serves stale
  now = 75_000;
  await source.loadShorts(); // inside the retry window: no new call
  assert.equal(calls.list, 2);
  now = 81_000;
  setFail(false);
  const posts = await source.loadShorts();
  assert.equal(calls.list, 3);
  assert.equal(posts.length, 1);
});
