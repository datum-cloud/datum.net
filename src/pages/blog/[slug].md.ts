// Serves a Strapi-backed blog article as raw markdown at /blog/<slug>.md.
//
// The route is SSR (prerender = false) because article content lives in
// Strapi and changes between deploys — webhook invalidates the article
// cache, but no rebuild is required.
export const prerender = false;

import type { APIRoute } from 'astro';
import { ensureArticleDetail } from '@libs/cms/articles';
import { resolveMarkdownStrapiUrls } from '@libs/strapi';
import { STRAPI_SSR_CACHE_CONTROL } from '@libs/strapi/httpCache';
import { markdownSeoHeaders } from '@utils/pageMarkdown';

export const GET: APIRoute = async ({ params }) => {
  const slug = params.slug;
  if (!slug || typeof slug !== 'string') {
    return new Response('Not found', { status: 404 });
  }

  try {
    const article = await ensureArticleDetail(slug);
    if (!article) {
      return new Response('Not found', { status: 404 });
    }

    // Absolute media URLs: relative CMS paths would 404 on datum.net.
    const body = resolveMarkdownStrapiUrls(
      (article.blocks ?? [])
        .map((block) => block.body ?? '')
        .filter(Boolean)
        .join('\n\n')
    );

    const title = article.title ? `# ${article.title}\n\n` : '';
    const description = article.description ? `> ${article.description}\n\n` : '';

    const canonicalUrl = `https://www.datum.net/blog/${slug}`;
    return new Response(`${title}${description}${body}`, {
      headers: {
        'Content-Type': 'text/markdown; charset=utf-8',
        'Cache-Control': STRAPI_SSR_CACHE_CONTROL,
        ...markdownSeoHeaders(canonicalUrl),
      },
    });
  } catch (error) {
    console.error(`Failed to serve /blog/${slug}.md:`, error);
    return new Response('Error generating markdown', { status: 500 });
  }
};
