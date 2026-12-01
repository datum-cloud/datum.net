// src/libs/cms/media.ts
/**
 * Helpers for CMS images that go through the same-origin proxy `/cms-media/<file>?w=<width>`.
 *
 * Why a proxy: Astro's `<Image>` optimises remote images by fetching them from the server, and a
 * Datum Compute instance cannot reach Datum's own public edge (where the CMS lives). The proxy
 * fetches the original over the private network instead and resizes it with sharp.
 *
 * Pure functions only (no I/O) so they are unit tested; the route is src/pages/cms-media/[filename].ts.
 */

import { getCmsPublicUrl } from './config.ts';

const MEDIA_PATH_PREFIX = '/api/media/file/';

/** Widths the proxy will produce. A fixed list keeps anonymous callers from forcing arbitrary resizes. */
export const CMS_IMAGE_WIDTHS = [68, 136, 400, 717, 1200, 1600, 2400] as const;

const SAFE_FILENAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,200}$/;

/** A single path segment of plain characters: no slashes, no `..`, nothing that could escape the media path. */
export function isSafeMediaFilename(name: string): boolean {
  return SAFE_FILENAME.test(name) && !name.includes('..');
}

/** File name of a CMS media URL (absolute on the public origin, or `/api/media/file/...`), else `null`. */
export function cmsMediaFilename(url: string | null | undefined): string | null {
  if (!url) return null;
  let path = url;
  if (url.startsWith('http://') || url.startsWith('https://')) {
    const publicUrl = getCmsPublicUrl();
    if (!publicUrl || !url.startsWith(`${publicUrl}/`)) return null;
    path = url.slice(publicUrl.length);
  }
  if (!path.startsWith(MEDIA_PATH_PREFIX)) return null;
  let name: string;
  try {
    name = decodeURIComponent(path.slice(MEDIA_PATH_PREFIX.length).split(/[?#]/)[0]);
  } catch {
    return null;
  }
  return isSafeMediaFilename(name) ? name : null;
}

/** `/cms-media/<file>?w=<width>` */
export function cmsImageUrl(filename: string, width: number): string {
  return `/cms-media/${encodeURIComponent(filename)}?w=${width}`;
}

/** `srcset` attribute value for the given widths. */
export function cmsImageSrcSet(filename: string, widths: readonly number[]): string {
  return widths.map((w) => `${cmsImageUrl(filename, w)} ${w}w`).join(', ');
}

/** `null` = no resize requested, a number = an allowed width, `'invalid'` = reject the request. */
export function parseImageWidth(raw: string | null): number | null | 'invalid' {
  if (raw === null || raw === '') return null;
  const width = Number(raw);
  return (CMS_IMAGE_WIDTHS as readonly number[]).includes(width) ? width : 'invalid';
}
