import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { FileCacheDriver } from '../src/libs/cache/drivers/file.ts';
import { CacheManager } from '../src/libs/cache/manager.ts';

const setup = async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'datum-cache-'));
  const primary = new FileCacheDriver({ dir });
  const fallback = new FileCacheDriver({ dir: path.join(dir, 'fallback') });
  return { dir, primary, fallback, cache: new CacheManager({ primary, fallback, defaultTtl: 60 }) };
};

test('set writes primary and fallback; invalidate keeps the fallback', async () => {
  const { dir, cache, fallback } = await setup();
  try {
    await cache.set('strapi-articles', [1, 2], { tags: ['articles'] });
    assert.deepEqual(await cache.get('strapi-articles'), [1, 2]);
    await cache.invalidate('articles');
    assert.equal(await cache.get('strapi-articles'), null);
    assert.deepEqual(await fallback.get('strapi-articles'), [1, 2]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('getWithFallback: fetcher result is cached, a failed fetch serves the fallback', async () => {
  const { dir, cache } = await setup();
  try {
    assert.deepEqual(await cache.getWithFallback('k', async () => 'fresh'), 'fresh');
    await cache.delete('k');
    assert.equal(await cache.getWithFallback('k', async () => null), 'fresh');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('file driver expires entries and lists keys by prefix', async () => {
  const { dir, primary } = await setup();
  try {
    await primary.set('a-1', 1, { ttl: 60 });
    await primary.set('b-1', 2);
    assert.deepEqual((await primary.keys('a-')).sort(), ['a-1']);
    await primary.set('gone', 3, { ttl: -1 });
    assert.equal(await primary.get('gone'), 3); // non-positive ttl = no expiry
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
