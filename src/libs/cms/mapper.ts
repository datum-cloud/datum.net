// src/libs/cms/mapper.ts
/**
 * Pure mapping from a Payload `posts` document to the `StrapiArticle` shape the
 * blog pages and components already consume. No I/O, no env access except the
 * media-URL helper, so it is trivial to unit test.
 */

import type { StrapiArticle, StrapiAuthor, StrapiImage } from '../../types/strapi';
import { getCmsMediaUrl } from './config.ts';

export interface PayloadMedia {
  url?: string | null;
  alt?: string | null;
  width?: number | null;
  height?: number | null;
}

export interface PayloadAuthor {
  id: number | string;
  name: string;
  slug?: string | null;
  title?: string | null;
  isTeam?: boolean | null;
  avatar?: PayloadMedia | number | string | null;
}

export interface PayloadCategory {
  id: number | string;
  name: string;
  slug: string;
}

export interface PayloadPost {
  id: number | string;
  title: string;
  slug: string;
  description?: string | null;
  publishedAt?: string | null;
  contentMarkdown?: string | null;
  readingTimeMinutes?: number | null;
  cover?: PayloadMedia | number | string | null;
  author?: PayloadAuthor | number | string | null;
  category?: PayloadCategory | number | string | null;
  seo?: {
    metaTitle?: string | null;
    metaDescription?: string | null;
    ogTitle?: string | null;
    ogDescription?: string | null;
    shareImage?: PayloadMedia | number | string | null;
  } | null;
}

/** A relationship that was not populated arrives as a bare id; treat it as absent. */
function populated<T extends object>(value: T | number | string | null | undefined): T | undefined {
  return value && typeof value === 'object' ? value : undefined;
}

function mapImage(
  media: PayloadMedia | number | string | null | undefined
): StrapiImage | undefined {
  const m = populated(media);
  const url = getCmsMediaUrl(m?.url);
  if (!m || !url) return undefined;
  return {
    url,
    alternativeText: m.alt ?? undefined,
    width: m.width ?? undefined,
    height: m.height ?? undefined,
  };
}

function mapAuthor(author: PayloadPost['author']): StrapiAuthor | undefined {
  const a = populated(author);
  if (!a) return undefined;
  return {
    documentId: String(a.id),
    slug: a.slug ?? undefined,
    name: a.name,
    title: a.title ?? undefined,
    isTeam: a.isTeam ?? false,
    avatar: mapImage(a.avatar),
  };
}

export function mapPostToArticle(post: PayloadPost): StrapiArticle {
  const category = populated(post.category);
  const seo = post.seo ?? undefined;
  const shareImageUrl = getCmsMediaUrl(populated(seo?.shareImage)?.url);

  const article: StrapiArticle = {
    documentId: String(post.id),
    title: post.title,
    slug: post.slug,
    description: post.description ?? undefined,
    originalPublishedAt: post.publishedAt ?? undefined,
    cover: mapImage(post.cover),
    author: mapAuthor(post.author),
    category: category ? { name: category.name, slug: category.slug } : undefined,
    readingTimeMinutes: post.readingTimeMinutes ?? undefined,
  };

  if (typeof post.contentMarkdown === 'string' && post.contentMarkdown.length > 0) {
    article.blocks = [
      { __typename: 'ComponentSharedRichText', id: '0', body: post.contentMarkdown },
    ];
  }

  if (seo) {
    article.seo = {
      metaTitle: seo.metaTitle ?? undefined,
      metaDescription: seo.metaDescription ?? undefined,
      ogTitle: seo.ogTitle ?? undefined,
      ogDescription: seo.ogDescription ?? undefined,
      shareImage: shareImageUrl ? { url: shareImageUrl } : undefined,
    };
  }

  return article;
}
