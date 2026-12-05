// src/types/strapi.ts
/**
 * Type definitions for Strapi content types (also the shape blog articles are mapped to
 * from the Payload CMS, see src/libs/cms/mapper.ts).
 */

import { getCmsPublicUrl } from '../libs/cms/config';

export interface StrapiImageFormat {
  url: string;
  width?: number;
  height?: number;
}

export interface StrapiImage {
  url: string;
  alternativeText?: string;
  caption?: string;
  width?: number;
  height?: number;
  formats?: {
    thumbnail?: StrapiImageFormat;
    small?: StrapiImageFormat;
    medium?: StrapiImageFormat;
    large?: StrapiImageFormat;
  };
}

export interface StrapiAuthor {
  documentId?: string;
  slug?: string;
  name: string;
  /** Job title, shown under the name in the article sidebar. */
  title?: string;
  isTeam?: boolean;
  avatar?: StrapiImage;
}

export interface StrapiSocial {
  twitter?: string;
  linkedin?: string;
  github?: string;
  discord?: string;
  email?: string;
}

export type CardCategory = 'partnerships' | 'support' | 'pr_events' | 'fundraising';

/**
 * Strapi `team` enum on an author. `founders` is the only value with special
 * behaviour (sorted first, "Founder" badge); the rest are the department tabs
 * on /about/team, and `team` is the generic, unassigned bucket.
 */
export type StrapiAuthorTeam = 'founders' | 'team' | 'engineering' | 'marketing' | 'operations';

export interface StrapiAuthorFull {
  documentId: string;
  slug?: string;
  name: string;
  title?: string;
  bio?: string;
  /** Short intro for the /hello profile modal only (About page still uses bio). */
  helloBio?: string;
  isTeam?: boolean;
  team?: StrapiAuthorTeam;
  tick?: string;
  surprising?: string;
  weekends?: string;
  avatar?: StrapiImage;
  social?: StrapiSocial;
  isCard?: boolean;
  /** /hello tab keys: Strapi multiselect custom field stores a comma-separated string; normalized in authors fetch. */
  cardCategories?: CardCategory[];
  location?: string;
  timezone?: string;
  calendly?: string;
  cardImages?: StrapiImage[];
  /**
   * The headshot pre-rendered for each /about/team card backdrop (absolute URLs). From the Payload
   * `avatarVariants` group; the team grid picks one per card position, /hello uses pine forge.
   */
  avatarVariants?: Partial<Record<'glacier-mist' | 'canyon-clay' | 'pine-forge', string>>;
}

export interface StrapiCategory {
  name: string;
  slug: string;
}

export interface StrapiSeo {
  metaTitle?: string;
  metaDescription?: string;
  ogTitle?: string;
  ogDescription?: string;
  shareImage?: { url?: string };
}

export interface StrapiBlock {
  __typename?: string;
  id?: string;
  body?: string;
  title?: string;
}

export interface StrapiArticle {
  documentId: string;
  title: string;
  slug: string;
  description?: string;
  originalPublishedAt?: string;
  blocks?: StrapiBlock[];
  cover?: StrapiImage;
  author?: StrapiAuthor;
  category?: StrapiCategory;
  seo?: StrapiSeo;
  readingTimeMinutes?: number;
}

export interface StrapiArticlesResponse {
  articles: StrapiArticle[];
}

/** Entry of the Strapi `twins-post` collection ("Twins in the Loop" blog). */
export interface StrapiTwinsPost {
  documentId: string;
  title: string;
  slug: string;
  description?: string;
  author?: string;
  type?: string;
  /** ISO date (YYYY-MM-DD). */
  published: string;
  canonical?: string | null;
  embedUrl?: string | null;
  cover?: StrapiImage;
}

export interface StrapiArticleResponse {
  articles: StrapiArticle[];
}

/**
 * Normalized article type for components (matches local blog structure)
 */
export interface NormalizedStrapiArticle {
  id: string;
  slug: string;
  data: {
    title: string;
    description?: string;
    date: Date;
    thumbnail?: string;
    author?: string;
    readingTimeMinutes?: number;
  };
  body?: string;
}

const strapiUrl = import.meta.env?.STRAPI_URL || process.env.STRAPI_URL;
const STRAPI_BASE_URL =
  typeof strapiUrl === 'string' && strapiUrl
    ? strapiUrl.replace(/\/$/, '')
    : 'https://grateful-excitement-dfe9d47bad.strapiapp.com';

const strapiAssetsUrl = import.meta.env?.STRAPI_ASSETS_URL || process.env.STRAPI_ASSETS_URL;

/** Map Docker-internal hostnames to browser-reachable URLs in local dev. */
function resolveBrowserAccessibleStrapiBase(base: string): string {
  try {
    const url = new URL(base);
    if (url.hostname === 'host.docker.internal') {
      url.hostname = 'localhost';
      return url.toString().replace(/\/$/, '');
    }
  } catch {
    // ignore invalid URL values
  }
  return base.replace(/\/$/, '');
}

/** Base URL for relative upload paths; CDN/asset host when set, otherwise API origin */
const STRAPI_MEDIA_BASE_URL = resolveBrowserAccessibleStrapiBase(
  typeof strapiAssetsUrl === 'string' && strapiAssetsUrl.trim() ? strapiAssetsUrl : STRAPI_BASE_URL
);

/**
 * Helper to get full image URL from Strapi
 */
export function getStrapiMediaUrl(url: string | undefined): string | undefined {
  if (!url) return undefined;
  // If URL is already absolute, return as-is (rewriting Docker-internal hosts for the browser)
  if (url.startsWith('http://') || url.startsWith('https://')) {
    return resolveBrowserAccessibleStrapiBase(url);
  }
  // Relative paths: STRAPI_ASSETS_URL when set, else STRAPI_URL
  return `${STRAPI_MEDIA_BASE_URL}${url}`;
}

/**
 * Resolve relative /uploads/ (Strapi) and /api/media/file/ (Payload) URLs in markdown to absolute URLs.
 * Transforms both links [text](/uploads/...) and images ![alt](/uploads/...) so
 * assets served by Strapi load correctly.
 */
export function resolveMarkdownStrapiUrls(markdown: string): string {
  if (!markdown) return markdown;
  // Replace ](/uploads/ with ](STRAPI_URL/uploads/ (covers both [link](url) and ![img](url))
  let resolved = markdown.replace(/\]\(\/uploads\//g, `](${STRAPI_MEDIA_BASE_URL}/uploads/`);
  // Payload CMS media (blog articles): ](/api/media/file/<name>) -> ](PAYLOAD_URL/api/media/file/...)
  const cmsBase = getCmsPublicUrl();
  if (cmsBase) {
    resolved = resolved.replace(/\]\(\/api\/media\/file\//g, `](${cmsBase}/api/media/file/`);
  }
  return resolved;
}

/**
 * Extract body content from blocks
 */
function extractBodyFromBlocks(blocks?: StrapiBlock[]): string {
  if (!blocks || blocks.length === 0) return '';
  return blocks
    .map((block) => block.body || '')
    .filter(Boolean)
    .join('\n\n');
}

/**
 * Normalize Strapi article to match local blog structure
 */
export function normalizeArticle(article: StrapiArticle): NormalizedStrapiArticle {
  // Use originalPublishedAt, fallback to current date if not available
  const publishedDate = article.originalPublishedAt || new Date().toISOString();

  // Calculate reading time from blocks if available, otherwise use pre-calculated value
  let readingTimeMinutes = article.readingTimeMinutes;
  if (!readingTimeMinutes && article.blocks) {
    const bodyContent = extractBodyFromBlocks(article.blocks);
    const wordCount = bodyContent
      .replace(/```[\s\S]*?```/g, '')
      .replace(/`[^`]*`/g, '')
      .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/[#*_~`]/g, '')
      .replace(/<[^>]*>/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .split(/\s+/)
      .filter((word) => word.length > 0).length;
    readingTimeMinutes = Math.max(1, Math.round(wordCount / 200));
  }

  return {
    id: article.slug,
    slug: article.slug,
    data: {
      title: article.title,
      description: article.description,
      date: new Date(publishedDate),
      thumbnail:
        getStrapiMediaUrl(article.cover?.formats?.large?.url) ||
        getStrapiMediaUrl(article.cover?.formats?.medium?.url) ||
        getStrapiMediaUrl(article.cover?.formats?.small?.url) ||
        getStrapiMediaUrl(article.cover?.formats?.thumbnail?.url) ||
        getStrapiMediaUrl(article.cover?.url),
      author: article.author?.name,
      readingTimeMinutes,
    },
    body: extractBodyFromBlocks(article.blocks),
  };
}
