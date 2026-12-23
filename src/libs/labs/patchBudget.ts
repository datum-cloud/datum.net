/**
 * Site-wide daily cap on Patch turns. Datum pays for every visitor's turn, so this bounds the
 * cost even when the per-visitor limit is dodged. Counted in Redis so replicas share one budget;
 * without Redis (or while it fails) each process counts for itself.
 */
interface Counter {
  incr(key: string): Promise<number>;
  expire(key: string, seconds: number): Promise<unknown>;
}

const KEY_TTL_SECONDS = 2 * 24 * 60 * 60;

let local = { day: '', count: 0 };

export async function takeDailyTurn(
  limit: number,
  options: { redis?: Counter | null; keyPrefix?: string; now?: number } = {}
): Promise<boolean> {
  const day = new Date(options.now ?? Date.now()).toISOString().slice(0, 10);

  if (options.redis) {
    try {
      const key = `${options.keyPrefix ?? ''}labs-patch-turns:${day}`;
      const count = await options.redis.incr(key);
      if (count === 1) await options.redis.expire(key, KEY_TTL_SECONDS);
      return count <= limit;
    } catch (error) {
      console.error('[labs-patch] Redis turn counter failed, counting in memory:', error);
    }
  }

  if (local.day !== day) local = { day, count: 0 };
  local.count++;
  return local.count <= limit;
}
