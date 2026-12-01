// src/libs/cms/config.ts
/**
 * Payload CMS connection settings for the blog.
 *
 * Env vars (read lazily so local `.env` merging in `libs/strapi/_runtime.ts` has run):
 *  - PAYLOAD_URL         CMS origin the server calls. On Datum Compute use the private DNS name of the
 *                        CMS instance (http://<instance>.instances.datum.internal:3000): instances cannot
 *                        reach Datum's own public edge (hairpin), but the private network works.
 *  - PAYLOAD_PUBLIC_URL  Browser-reachable CMS origin, used for media links, OG tags and markdown images.
 *                        Defaults to PAYLOAD_URL.
 *  - PAYLOAD_API_KEY     API key of the read-only `datum-net` API client
 *  - PAYLOAD_TIMEOUT     Per-request timeout in seconds (default 20: the first request to a cold CMS
 *                        instance can take several seconds)
 *
 * The key is only ever sent from the server (Authorization header) and never logged.
 */

const DEFAULT_TIMEOUT_SECONDS = 20;

function readEnv(name: string): string | undefined {
  const fromImport = (import.meta.env as Record<string, unknown> | undefined)?.[name];
  const value = typeof fromImport === 'string' && fromImport ? fromImport : process.env[name];
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

/** CMS origin the server calls, without a trailing slash, or `undefined` when not configured. */
export function getCmsBaseUrl(): string | undefined {
  const url = readEnv('PAYLOAD_URL');
  return url ? url.replace(/\/+$/, '') : undefined;
}

/** Browser-reachable CMS origin (media links, OG tags, markdown images). */
export function getCmsPublicUrl(): string | undefined {
  const url = readEnv('PAYLOAD_PUBLIC_URL');
  return url ? url.replace(/\/+$/, '') : getCmsBaseUrl();
}

export function getCmsApiKey(): string | undefined {
  return readEnv('PAYLOAD_API_KEY');
}

export function getCmsTimeoutMs(): number {
  const parsed = parseInt(readEnv('PAYLOAD_TIMEOUT') ?? '', 10);
  return (Number.isNaN(parsed) || parsed <= 0 ? DEFAULT_TIMEOUT_SECONDS : parsed) * 1000;
}

/**
 * Make a CMS media path absolute with the public origin. Payload returns relative paths such as
 * `/api/media/file/<name>`; absolute URLs are returned unchanged.
 */
export function getCmsMediaUrl(url: string | null | undefined): string | undefined {
  if (!url) return undefined;
  if (url.startsWith('http://') || url.startsWith('https://')) return url;
  const base = getCmsPublicUrl();
  return base ? `${base}${url.startsWith('/') ? '' : '/'}${url}` : url;
}
