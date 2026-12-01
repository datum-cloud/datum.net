// src/pages/cms-media/[filename].ts
/**
 * Same-origin proxy for CMS images: GET /cms-media/<file>?w=<width>
 *
 * Fetches `/api/media/file/<file>` from the CMS over `PAYLOAD_URL` (the private network on Datum
 * Compute) and, when `w` is given, resizes it to WebP with sharp. Only a validated file name and a
 * whitelisted width are accepted, and the upstream is always the configured CMS, so this cannot be
 * used to fetch arbitrary URLs.
 */

export const prerender = false;

import type { APIRoute } from 'astro';
import sharp from 'sharp';
import { getCmsBaseUrl, getCmsTimeoutMs } from '@libs/cms/config';
import { isSafeMediaFilename, parseImageWidth } from '@libs/cms/media';

const MAX_SOURCE_BYTES = 25 * 1024 * 1024;
const RESIZABLE = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/avif']);
const CACHE_CONTROL = 'public, max-age=86400, s-maxage=86400';

// Small in-memory cache of resized results (this instance only).
const MAX_ENTRIES = 48;
const MAX_TOTAL_BYTES = 24 * 1024 * 1024;
const memo = new Map<string, { body: Uint8Array; type: string }>();
let memoBytes = 0;

function remember(key: string, value: { body: Uint8Array; type: string }): void {
  if (value.body.byteLength > MAX_TOTAL_BYTES / 4) return;
  memo.set(key, value);
  memoBytes += value.body.byteLength;
  for (const [oldKey, old] of memo) {
    if (memo.size <= MAX_ENTRIES && memoBytes <= MAX_TOTAL_BYTES) break;
    memo.delete(oldKey);
    memoBytes -= old.body.byteLength;
  }
}

function image(body: Uint8Array, type: string): Response {
  return new Response(body as unknown as BodyInit, {
    headers: {
      'Content-Type': type,
      'Cache-Control': CACHE_CONTROL,
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

export const GET: APIRoute = async ({ params, url }) => {
  const filename = params.filename;
  if (!filename || !isSafeMediaFilename(filename))
    return new Response('Not found', { status: 404 });

  const width = parseImageWidth(url.searchParams.get('w'));
  if (width === 'invalid') return new Response('Unsupported width', { status: 400 });

  const base = getCmsBaseUrl();
  if (!base) return new Response('CMS not configured', { status: 503 });

  const key = `${filename}|${width ?? 'original'}`;
  const hit = memo.get(key);
  if (hit) return image(hit.body, hit.type);

  let upstream: Response;
  try {
    upstream = await fetch(`${base}/api/media/file/${encodeURIComponent(filename)}`, {
      signal: AbortSignal.timeout(getCmsTimeoutMs()),
    });
  } catch (err) {
    console.warn('[cms-media] upstream request failed:', err instanceof Error ? err.message : err);
    return new Response('CMS unavailable', { status: 502 });
  }
  if (upstream.status === 404) return new Response('Not found', { status: 404 });
  if (!upstream.ok) return new Response('CMS error', { status: 502 });

  const type = (upstream.headers.get('content-type') ?? 'application/octet-stream')
    .split(';')[0]
    .trim();
  const source = new Uint8Array(await upstream.arrayBuffer());
  if (source.byteLength > MAX_SOURCE_BYTES) return new Response('Image too large', { status: 502 });

  // No resize requested, or a format sharp would flatten (animated GIF) or that is not a raster image.
  if (width === null || !RESIZABLE.has(type)) return image(source, type);

  try {
    const resized = new Uint8Array(
      await sharp(source, { failOn: 'none' })
        .resize({ width, withoutEnlargement: true })
        .webp({ quality: 80 })
        .toBuffer()
    );
    remember(key, { body: resized, type: 'image/webp' });
    return image(resized, 'image/webp');
  } catch (err) {
    console.warn(
      '[cms-media] resize failed, serving the original:',
      err instanceof Error ? err.message : err
    );
    return image(source, type);
  }
};
