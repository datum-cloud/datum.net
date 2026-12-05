// src/libs/cms/authors.ts
/**
 * Authors / team roster from the Payload CMS (`authors` collection).
 *
 * One collection serves blog bylines, /about/team (`isTeam`), /hello (`isCard`),
 * /dedicated-cloud and /authors. Documents are mapped to `StrapiAuthorFull`, the
 * shape the components already consume (see mapper.ts).
 *
 * Cache keys (all tagged `authors`, so one webhook clears every derived view):
 *   `strapi-authors-v2`               full author list
 *   `strapi-team-members-v2`          `isTeam === true`, sorted
 *   `strapi-card-members-v2`          `isCard === true`, sorted
 *   `strapi-author-slug-v2-<slug>`    single author by slug
 * The `-v2` suffix keeps entries cached from Strapi (different ids and media hosts)
 * from being served after the switch.
 */

import { cache } from '../strapi/_runtime';
import { payloadGet, payloadGetAll, type PayloadList } from './client';
import { mapAuthorFull, type PayloadAuthorFull } from './mapper';
import type { StrapiAuthorFull } from '../../types/strapi';

export const AUTHORS_CACHE_KEY = 'strapi-authors-v2';
export const TEAM_MEMBERS_CACHE_KEY = 'strapi-team-members-v2';
export const CARD_MEMBERS_CACHE_KEY = 'strapi-card-members-v2';
export const AUTHOR_SLUG_CACHE_PREFIX = 'strapi-author-slug-v2-';

const TEAM_BG_COLORS = ['#5F735E', '#BF9595', '#D1CDC0'] as const;

/** Background color matching the pine-forge avatar variant that /hello always displays. */
export const PINE_FORGE_BG_COLOR = TEAM_BG_COLORS[0];

/**
 * The variant name survives in the uploaded file name (`<slug>_<variant>_<hash>.<ext>`),
 * so an avatar's baked-in backdrop can be read back out of its URL.
 */
const AVATAR_VARIANT_BG_COLORS: Record<string, (typeof TEAM_BG_COLORS)[number]> = {
  pine_forge: TEAM_BG_COLORS[0],
  canyon_clay: TEAM_BG_COLORS[1],
  glacier_mist: TEAM_BG_COLORS[2],
};

/**
 * Background color matching an avatar's actual baked-in variant, detected from its
 * file name. Unlike position-based cycling (`getTeamBgColor`) this cannot drift
 * when the roster order changes.
 */
export function getAvatarVariantBgColor(avatarUrl: string | null | undefined): string | undefined {
  if (!avatarUrl) return undefined;
  const normalized = avatarUrl.toLowerCase().replace(/-/g, '_');
  for (const [variant, color] of Object.entries(AVATAR_VARIANT_BG_COLORS)) {
    if (normalized.includes(variant)) return color;
  }
  return undefined;
}

/** Background color for team avatars, cycling through the palette. */
export function getTeamBgColor(index: number): string {
  return TEAM_BG_COLORS[index % TEAM_BG_COLORS.length];
}

function hashString(str: string): number {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = (hash << 5) - hash + str.charCodeAt(i);
    hash = hash & hash;
  }
  return Math.abs(hash);
}

function isValidAuthor(obj: unknown): obj is StrapiAuthorFull {
  if (!obj || typeof obj !== 'object') return false;
  const author = obj as Record<string, unknown>;
  return typeof author.documentId === 'string' && typeof author.name === 'string';
}

function isValidAuthorList(data: unknown): data is StrapiAuthorFull[] {
  return Array.isArray(data) && data.length > 0 && data.every(isValidAuthor);
}

const lastName = (name: string) => name.trim().split(/\s+/).pop()!.toLowerCase();
const firstName = (name: string) => name.trim().split(/\s+/)[0].toLowerCase();

/** Founders first (CEO at the top), then alphabetical by last name. */
export function sortTeamMembers(a: StrapiAuthorFull, b: StrapiAuthorFull): number {
  const aIsFounder = a.team === 'founders';
  const bIsFounder = b.team === 'founders';
  if (aIsFounder !== bIsFounder) return aIsFounder ? -1 : 1;

  if (aIsFounder && bIsFounder) {
    const aIsCeo = a.title?.includes('CEO') ? 0 : 1;
    const bIsCeo = b.title?.includes('CEO') ? 0 : 1;
    if (aIsCeo !== bIsCeo) return aIsCeo - bIsCeo;
  }

  const byLast = lastName(a.name).localeCompare(lastName(b.name));
  return byLast !== 0 ? byLast : firstName(a.name).localeCompare(firstName(b.name));
}

/** Every author, newest data from the CMS on a cache miss; stale fallback when the CMS is down. */
export async function fetchAuthors(): Promise<StrapiAuthorFull[]> {
  const cached = await cache.get<StrapiAuthorFull[]>(AUTHORS_CACHE_KEY);
  if (cached) {
    if (isValidAuthorList(cached)) return cached;
    await cache.delete(AUTHORS_CACHE_KEY);
  }

  const result = await cache.getWithFallback<StrapiAuthorFull[]>(
    AUTHORS_CACHE_KEY,
    async () => {
      const docs = await payloadGetAll<PayloadAuthorFull>('/api/authors', {
        depth: 1,
        sort: 'name',
      });
      if (!docs) return null;
      const authors = docs.map(mapAuthorFull);
      return authors.length > 0 ? authors : null;
    },
    { tags: ['authors'] }
  );
  return result ?? [];
}

/** Lookup by CMS id (`documentId`), served from the cached list. */
export async function fetchAuthorByDocumentId(
  documentId: string
): Promise<StrapiAuthorFull | null> {
  const authors = await fetchAuthors();
  return authors.find((a) => a.documentId === documentId) ?? null;
}

export async function fetchAuthorBySlug(slug: string): Promise<StrapiAuthorFull | null> {
  const cacheKey = `${AUTHOR_SLUG_CACHE_PREFIX}${slug}`;
  const cached = await cache.get<StrapiAuthorFull>(cacheKey);
  if (cached) {
    if (isValidAuthor(cached)) return cached;
    await cache.delete(cacheKey);
  }

  return cache.getWithFallback<StrapiAuthorFull>(
    cacheKey,
    async () => {
      const result = await payloadGet<PayloadList<PayloadAuthorFull>>('/api/authors', {
        'where[slug][equals]': slug,
        limit: 1,
        depth: 1,
      });
      const doc = result?.docs?.[0];
      return doc ? mapAuthorFull(doc) : null;
    },
    { tags: ['authors', `author:${slug}`] }
  );
}

async function cachedSubset(
  key: string,
  filter: (a: StrapiAuthorFull) => boolean
): Promise<StrapiAuthorFull[]> {
  const cached = await cache.get<StrapiAuthorFull[]>(key);
  if (cached) {
    if (isValidAuthorList(cached)) return cached;
    await cache.delete(key);
  }
  const result = await cache.getWithFallback<StrapiAuthorFull[]>(
    key,
    async () => {
      const members = (await fetchAuthors()).filter(filter).sort(sortTeamMembers);
      return members.length > 0 ? members : null;
    },
    { tags: ['authors'] }
  );
  return result ?? [];
}

/** /about/team roster: `isTeam === true`, founders first, then by last name. */
export function getTeamMembers(): Promise<StrapiAuthorFull[]> {
  return cachedSubset(TEAM_MEMBERS_CACHE_KEY, (a) => a.isTeam === true);
}

/** /hello cards: `isCard === true`, same order as the team page. */
export function getCardMembers(): Promise<StrapiAuthorFull[]> {
  return cachedSubset(CARD_MEMBERS_CACHE_KEY, (a) => a.isCard === true);
}

/**
 * Background color for a blog author. Prefers the color baked into their avatar
 * variant, then their position in the sorted team list, then a name hash for
 * authors who are not on the team.
 */
export async function getAuthorBgColor(authorName: string): Promise<string> {
  const teamMembers = await getTeamMembers();
  const index = teamMembers.findIndex((member) => member.name === authorName);
  if (index >= 0) {
    return getAvatarVariantBgColor(teamMembers[index].avatar?.url) ?? getTeamBgColor(index);
  }
  return TEAM_BG_COLORS[hashString(authorName) % TEAM_BG_COLORS.length];
}
