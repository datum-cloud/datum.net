// src/libs/strapi/partialCache.ts
import type { CacheDriver } from '@datum-cloud/strapi-revalidate';

interface PartialCacheDrivers {
  primary: Pick<CacheDriver, 'set'>;
  fallback: Pick<CacheDriver, 'get' | 'set'>;
}

/**
 * Cache data that has denied fields. The fallback copy never expires and is what an
 * outage serves, so it is only written when there is none yet, also not under
 * `legacyKey`: the copy at `key` is read first and would hide the legacy one.
 */
export async function setPartial(
  { primary, fallback }: PartialCacheDrivers,
  key: string,
  data: unknown,
  options: { ttl: number; tags?: string[]; legacyKey: string }
): Promise<void> {
  const { legacyKey, ...setOptions } = options;
  await primary.set(key, data, setOptions);
  const existing = (await fallback.get(key)) ?? (await fallback.get(legacyKey));
  if (existing === null) await fallback.set(key, data);
}
