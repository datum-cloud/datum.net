/**
 * Shorts only carry an author name. Match it against the Strapi authors so Labs cards and the
 * post sidebar show the same avatar, colour and profile link as the blog. Strapi being down
 * only costs the avatars.
 */
import { fetchStrapiAuthors, getStrapiMediaUrl } from '@libs/strapi';
import { getAuthorBgColorFromStrapi } from '@utils/authorUtils';

export interface LabsAuthorInfo {
  avatarUrl?: string;
  href?: string;
  title?: string;
  bgColor?: string;
}

export async function resolveLabsAuthors(names: string[]): Promise<Map<string, LabsAuthorInfo>> {
  const unique = [...new Set(names.filter(Boolean))];
  const result = new Map<string, LabsAuthorInfo>();
  if (unique.length === 0) return result;

  try {
    const authors = await fetchStrapiAuthors();
    await Promise.all(
      unique.map(async (name) => {
        const author = authors.find((a) => a.name.toLowerCase() === name.toLowerCase());
        const slug = author?.slug ?? author?.documentId;
        result.set(name, {
          avatarUrl: author?.avatar ? getStrapiMediaUrl(author.avatar.url) : undefined,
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
