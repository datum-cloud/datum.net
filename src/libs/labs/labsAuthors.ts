/**
 * Match each short's author name against the Strapi authors so Labs cards and the post sidebar
 * show the same avatar, colour and profile link as the blog. Without a match (or with Strapi
 * down) the avatar the publisher sent, if any, is used.
 */
import { fetchStrapiAuthors, getStrapiMediaUrl } from '@libs/strapi';
import { getAuthorBgColorFromStrapi } from '@utils/authorUtils';
import type { LabsPost } from './labsIndex';

export interface LabsAuthorInfo {
  avatarUrl?: string;
  href?: string;
  title?: string;
  bgColor?: string;
}

export async function resolveLabsAuthors(
  posts: readonly LabsPost[]
): Promise<Map<string, LabsAuthorInfo>> {
  const result = new Map<string, LabsAuthorInfo>();
  for (const { author } of posts) {
    if (author && !result.get(author.name)?.avatarUrl) {
      result.set(author.name, { avatarUrl: author.avatarUrl });
    }
  }
  if (result.size === 0) return result;

  try {
    const authors = await fetchStrapiAuthors();
    await Promise.all(
      [...result].map(async ([name, fallback]) => {
        const author = authors.find((a) => a.name.toLowerCase() === name.toLowerCase());
        const slug = author?.slug ?? author?.documentId;
        result.set(name, {
          avatarUrl: author?.avatar ? getStrapiMediaUrl(author.avatar.url) : fallback.avatarUrl,
          href: slug && author?.isTeam === true ? `/authors/${slug}` : undefined,
          title: author?.title,
          bgColor: await getAuthorBgColorFromStrapi(author?.name ?? name),
        });
      })
    );
  } catch (error) {
    console.warn('[labs] Could not resolve authors from Strapi:', error);
  }
  return result;
}
