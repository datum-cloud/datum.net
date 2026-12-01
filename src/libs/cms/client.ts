// src/libs/cms/client.ts
/**
 * Minimal read-only REST client for the Payload CMS.
 *
 * Returns `null` on any transport or HTTP failure (never throws) so callers can
 * fall back to stale cache exactly like the Strapi fetchers did. The API key is
 * never logged.
 */

import { getCmsApiKey, getCmsBaseUrl, getCmsTimeoutMs } from './config';

export type QueryValue = string | number | boolean;

/** Payload list response (`find`). */
export interface PayloadList<T> {
  docs: T[];
  totalDocs: number;
  limit: number;
  page: number;
  totalPages: number;
  hasNextPage: boolean;
}

/** Build a query string; keys may use Payload's bracket syntax (`where[slug][equals]`). */
export function buildQuery(query: Record<string, QueryValue | undefined>): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined) params.append(key, String(value));
  }
  return params.toString();
}

export async function payloadGet<T>(
  path: string,
  query: Record<string, QueryValue | undefined> = {}
): Promise<T | null> {
  const base = getCmsBaseUrl();
  const apiKey = getCmsApiKey();
  if (!base || !apiKey) {
    console.error('[cms] PAYLOAD_URL or PAYLOAD_API_KEY is not configured');
    return null;
  }

  const qs = buildQuery(query);
  const url = `${base}${path}${qs ? `?${qs}` : ''}`;

  try {
    const response = await fetch(url, {
      headers: { Authorization: `api-clients API-Key ${apiKey}`, Accept: 'application/json' },
      signal: AbortSignal.timeout(getCmsTimeoutMs()),
    });
    if (!response.ok) {
      console.warn(`[cms] GET ${path} failed with HTTP ${response.status}`);
      return null;
    }
    return (await response.json()) as T;
  } catch (err) {
    // `fetch failed` hides the real reason in `cause` (ENOTFOUND, ETIMEDOUT, certificate errors...).
    const cause =
      err instanceof Error
        ? (err.cause as { code?: string; message?: string } | undefined)
        : undefined;
    console.warn(
      `[cms] GET ${path} failed:`,
      err instanceof Error ? err.message : err,
      cause?.code ?? cause?.message ?? ''
    );
    return null;
  }
}

/**
 * Fetch every page of a collection query. Returns `null` if the first page fails,
 * and also if a later page fails (a partial list must never overwrite a good cache).
 */
export async function payloadGetAll<T>(
  path: string,
  query: Record<string, QueryValue | undefined>,
  pageSize = 100
): Promise<T[] | null> {
  const docs: T[] = [];
  for (let page = 1; ; page += 1) {
    const result = await payloadGet<PayloadList<T>>(path, { ...query, limit: pageSize, page });
    if (!result || !Array.isArray(result.docs)) return null;
    docs.push(...result.docs);
    if (!result.hasNextPage) return docs;
    if (page >= 200) return null; // runaway guard
  }
}
