// Section-level llms.txt for /blog: a focused index of posts so an agent working
// on blog content doesn't have to fetch the whole-site index. Linked from the
// root /llms.txt.
export const prerender = false;

import type { APIRoute } from 'astro';
import { fetchStrapiArticles } from '@libs/strapi';
import type { StrapiArticle } from '@libs/strapi';
import { STRAPI_SSR_CACHE_CONTROL } from '@libs/strapi/httpCache';
import { stripHtml } from '@utils/llmsUtils';
import { toAsciiMarkdown } from '@utils/markdownExport';

const SITE_URL = 'https://www.datum.net';

const toTime = (iso?: string): number => (iso ? new Date(iso).getTime() || 0 : 0);

const formatDate = (iso?: string): string => {
  const time = toTime(iso);
  return time ? new Date(time).toISOString().slice(0, 10) : '';
};

export const GET: APIRoute = async () => {
  try {
    const articles = (await fetchStrapiArticles()) as StrapiArticle[];
    const sorted = [...articles].sort(
      (a, b) => toTime(b.originalPublishedAt) - toTime(a.originalPublishedAt)
    );

    const lines: string[] = [
      '# Datum Blog',
      '',
      "> Company vision, product direction, and engineering learnings from Datum's team. Every post is also available as Markdown at `/blog/{slug}.md`.",
      '',
      '## Posts',
      '',
    ];

    for (const article of sorted) {
      const date = formatDate(article.originalPublishedAt);
      const description = article.description ? ` - ${stripHtml(article.description)}` : '';
      lines.push(
        `- [${stripHtml(article.title)}](${SITE_URL}/blog/${article.slug})${date ? ` (${date})` : ''}${description}`
      );
    }

    lines.push('', '## Optional', '', `- [Whole-site index](${SITE_URL}/llms.txt)`, '');

    return new Response(toAsciiMarkdown(lines.join('\n')), {
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': STRAPI_SSR_CACHE_CONTROL,
      },
    });
  } catch (error) {
    console.error('Failed to generate /blog/llms.txt:', error);
    return new Response('Error generating blog llms.txt', { status: 500 });
  }
};
