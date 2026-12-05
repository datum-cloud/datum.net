// src/libs/cms/mapper.ts
/**
 * Pure mapping from Payload documents (`posts`, `authors`, `twins-posts`) to the `Strapi*` shapes
 * the pages and components already consume. No I/O, no env access except the
 * media-URL helper, so it is trivial to unit test.
 */

import type {
  CardCategory,
  StrapiArticle,
  StrapiAuthor,
  StrapiAuthorFull,
  StrapiAuthorTeam,
  StrapiImage,
  StrapiTwinsPost,
} from '../../types/strapi';
import { getCmsMediaUrl } from './config.ts';

export interface PayloadMedia {
  url?: string | null;
  alt?: string | null;
  caption?: string | null;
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
    ...(m.caption ? { caption: m.caption } : {}),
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

type MediaRef = PayloadMedia | number | string | null | undefined;

/** A Payload `authors` document with the full team/hello profile (depth >= 1). */
export interface PayloadAuthorFull extends PayloadAuthor {
  bio?: string | null;
  helloBio?: string | null;
  location?: string | null;
  timezone?: string | null;
  team?: StrapiAuthorTeam | null;
  tick?: string | null;
  surprising?: string | null;
  weekends?: string | null;
  avatarVariants?: {
    glacierMist?: MediaRef;
    canyonClay?: MediaRef;
    pineForge?: MediaRef;
  } | null;
  isCard?: boolean | null;
  cardCategories?: CardCategory[] | null;
  calendly?: string | null;
  cardImages?: MediaRef[] | null;
  social?: {
    twitter?: string | null;
    github?: string | null;
    linkedin?: string | null;
    discord?: string | null;
    email?: string | null;
  } | null;
}

const str = (v: string | null | undefined) => (v ? v : undefined);

export function mapAuthorFull(a: PayloadAuthorFull): StrapiAuthorFull {
  const variants: StrapiAuthorFull['avatarVariants'] = {};
  const glacier = mapImage(a.avatarVariants?.glacierMist)?.url;
  const canyon = mapImage(a.avatarVariants?.canyonClay)?.url;
  const pine = mapImage(a.avatarVariants?.pineForge)?.url;
  if (glacier) variants['glacier-mist'] = glacier;
  if (canyon) variants['canyon-clay'] = canyon;
  if (pine) variants['pine-forge'] = pine;

  const social = a.social
    ? {
        twitter: str(a.social.twitter),
        github: str(a.social.github),
        linkedin: str(a.social.linkedin),
        discord: str(a.social.discord),
        email: str(a.social.email),
      }
    : undefined;

  return {
    documentId: String(a.id),
    slug: str(a.slug),
    name: a.name,
    title: str(a.title),
    bio: str(a.bio),
    helloBio: str(a.helloBio),
    isTeam: a.isTeam ?? false,
    team: a.team ?? undefined,
    tick: str(a.tick),
    surprising: str(a.surprising),
    weekends: str(a.weekends),
    avatar: mapImage(a.avatar),
    social,
    isCard: a.isCard ?? false,
    cardCategories: a.cardCategories ?? [],
    location: str(a.location),
    timezone: str(a.timezone),
    calendly: str(a.calendly),
    cardImages: (a.cardImages ?? [])
      .map((img) => mapImage(img))
      .filter((img): img is StrapiImage => Boolean(img)),
    avatarVariants: variants,
  };
}

/** A Payload `twins-posts` document (depth >= 1 for the cover). */
export interface PayloadTwinsPost {
  id: number | string;
  title: string;
  slug: string;
  description?: string | null;
  author?: string | null;
  type?: string | null;
  /** Payload date: full ISO timestamp. */
  published: string;
  canonical?: string | null;
  embedUrl?: string | null;
  cover?: MediaRef;
}

export function mapTwinsPost(p: PayloadTwinsPost): StrapiTwinsPost {
  return {
    documentId: String(p.id),
    title: p.title,
    slug: p.slug,
    description: str(p.description),
    author: str(p.author),
    type: str(p.type),
    // Strapi served a plain date (YYYY-MM-DD); keep that shape.
    published: p.published.slice(0, 10),
    canonical: p.canonical ?? null,
    embedUrl: p.embedUrl ?? null,
    cover: mapImage(p.cover),
  };
}
