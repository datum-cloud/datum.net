// src/libs/strapi/slug.ts

/**
 * True when `slug` is a single path segment that is safe to embed in a file
 * cache key. FileCacheDriver joins keys straight into filesystem paths, so a
 * slug containing `/`, `\`, `..` or NUL could read, write or unlink files
 * outside the cache directory.
 */
export function isSafeSlugSegment(slug: string): boolean {
  if (!slug || slug.includes('/') || slug.includes('\\') || slug.includes('*')) return false;
  if (slug.includes('\0')) return false;
  if (slug === '.' || slug === '..') return false;
  return true;
}
