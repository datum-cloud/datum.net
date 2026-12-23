// src/libs/strapi/partialCache.ts
import type { CacheDriver } from '@datum-cloud/strapi-revalidate';

interface PartialCacheDrivers {
  primary: Pick<CacheDriver, 'set'>;
  fallback: Pick<CacheDriver, 'get' | 'set'>;
}

/**
 * Cache data that has denied fields. The fallback copy never expires and is what an
 * outage serves, so it is only written when there is none yet.
 */
export async function setPartial(
  { primary, fallback }: PartialCacheDrivers,
  key: string,
  data: unknown,
  options: { ttl: number; tags?: string[] }
): Promise<void> {
  await primary.set(key, data, options);
  if ((await fallback.get(key)) === null) await fallback.set(key, data);
}
