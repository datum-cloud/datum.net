// src/libs/strapi/deniedFields.ts
import type { StrapiArticle } from '../../types/strapi';

/** GraphQL error path, e.g. `['articles', 3, 'blogType']`. */
export type GraphQLPath = Array<string | number>;

/** Article slug → its top-level fields that Strapi denied, fully or in part. */
export type DeniedFields = ReadonlyMap<string, ReadonlySet<string>>;

/** Map error paths, which index into one response, to article slugs. */
export function getDeniedFields(articles: StrapiArticle[], paths: GraphQLPath[]): DeniedFields {
  const denied = new Map<string, Set<string>>();
  for (const [, index, field] of paths) {
    const slug = articles[Number(index)]?.slug;
    if (!slug || typeof field !== 'string') continue;
    denied.set(slug, new Set([...(denied.get(slug) ?? []), field]));
  }
  return denied;
}

/**
 * Fill denied fields from an older copy of the same article. Only denied fields are
 * taken, so a field that is empty in Strapi stays empty and other edits stay fresh.
 */
export function fillDeniedFields(
  articles: StrapiArticle[],
  denied: DeniedFields,
  fallback: StrapiArticle[]
): StrapiArticle[] {
  const fallbackBySlug = new Map(fallback.map((article) => [article.slug, article]));
  return articles.map((article) => {
    const older = fallbackBySlug.get(article.slug);
    const fields = denied.get(article.slug);
    if (!older || !fields) return article;

    // Reading time is computed from the blocks, so it is wrong when they are denied.
    const names = fields.has('blocks') ? [...fields, 'readingTimeMinutes'] : [...fields];
    const filled = Object.entries(older).filter(
      ([name, value]) => names.includes(name) && value != null
    );
    return { ...article, ...Object.fromEntries(filled) };
  });
}
