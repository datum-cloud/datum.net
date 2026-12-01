// src/libs/cms/config.ts
/**
 * Payload CMS connection settings for the blog.
 *
 * Env vars (read lazily so local `.env` merging in `libs/strapi/_runtime.ts` has run):
 *  - PAYLOAD_URL      CMS origin, e.g. https://cms.example.com
 *  - PAYLOAD_API_KEY  API key of the read-only `datum-net` API client
 *  - STRAPI_TIMEOUT   Per-request timeout in seconds (shared with the Strapi client, default 6)
 *
 * The key is only ever sent from the server (Authorization header) and never logged.
 */

const DEFAULT_TIMEOUT_SECONDS = 6;

function readEnv(name: string): string | undefined {
  const fromImport = (import.meta.env as Record<string, unknown> | undefined)?.[name];
  const value = typeof fromImport === 'string' && fromImport ? fromImport : process.env[name];
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

/** CMS origin without a trailing slash, or `undefined` when not configured. */
export function getCmsBaseUrl(): string | undefined {
  const url = readEnv('PAYLOAD_URL');
  return url ? url.replace(/\/+$/, '') : undefined;
}

export function getCmsApiKey(): string | undefined {
  return readEnv('PAYLOAD_API_KEY');
}

export function getCmsTimeoutMs(): number {
  const parsed = parseInt(readEnv('STRAPI_TIMEOUT') ?? '', 10);
  return (Number.isNaN(parsed) || parsed <= 0 ? DEFAULT_TIMEOUT_SECONDS : parsed) * 1000;
}

/**
 * Make a CMS media path absolute. Payload returns relative paths such as
 * `/api/media/file/<name>`; absolute URLs are returned unchanged.
 */
export function getCmsMediaUrl(url: string | null | undefined): string | undefined {
  if (!url) return undefined;
  if (url.startsWith('http://') || url.startsWith('https://')) return url;
  const base = getCmsBaseUrl();
  return base ? `${base}${url.startsWith('/') ? '' : '/'}${url}` : url;
}
