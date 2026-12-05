// src/libs/cms/avatarVariants.ts
/**
 * Team headshot variants. Each person is uploaded in three pre-rendered variants
 * (`glacier-mist`, `canyon-clay`, `pine-forge`) whose hair/beard tones are tuned to
 * one of the three card backdrops; they live in the author's `avatarVariants` group
 * in the CMS.
 *
 *  - /about/team picks the variant matching each card's position, so the backdrop
 *    rhythm survives roster changes (`getTeamAvatarVariantMap`).
 *  - /hello and /dedicated-cloud always use pine forge (`getHelloPineForgeAvatarUrl`).
 *
 * Both read the cached author list, so they need no cache of their own.
 */
import { fetchAuthors } from './authors';

/** Variants in backdrop order: card 0 → glacier, 1 → canyon, 2 → pine, repeating. */
export const TEAM_AVATAR_VARIANTS = ['glacier-mist', 'canyon-clay', 'pine-forge'] as const;
export type TeamAvatarVariant = (typeof TEAM_AVATAR_VARIANTS)[number];

/** Backdrop colour baked to each variant's tones. */
export const TEAM_AVATAR_VARIANT_BG: Record<TeamAvatarVariant, string> = {
  'glacier-mist': '#D1CDC0',
  'canyon-clay': '#BF9595',
  'pine-forge': '#5F735E',
};

export type TeamAvatarVariantMap = Record<string, Partial<Record<TeamAvatarVariant, string>>>;

/** slug → { variant → URL } for every author with uploaded variants. */
export async function getTeamAvatarVariantMap(): Promise<TeamAvatarVariantMap> {
  const map: TeamAvatarVariantMap = {};
  for (const author of await fetchAuthors()) {
    if (author.slug && author.avatarVariants && Object.keys(author.avatarVariants).length > 0) {
      map[author.slug.toLowerCase()] = author.avatarVariants;
    }
  }
  return map;
}

/** Pine-forge avatar URL for an author slug, or `undefined` if none was uploaded. */
export async function getHelloPineForgeAvatarUrl(slug: string): Promise<string | undefined> {
  const map = await getTeamAvatarVariantMap();
  return map[slug.toLowerCase()]?.['pine-forge'];
}
