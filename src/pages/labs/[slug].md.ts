// Serves a Datum Labs short as markdown at /labs/<slug>.md (for agents and "Copy as markdown").
// SSR: shorts live in github.com/datum-labs/shorts and change between deploys.
export const prerender = false;

import type { APIRoute } from 'astro';
import { getShort } from '@libs/labs/shortsSource';
import { STRAPI_SSR_CACHE_CONTROL } from '@libs/strapi/httpCache';
import { markdownSeoHeaders } from '@utils/pageMarkdown';

export const GET: APIRoute = async ({ params }) => {
  const slug = params.slug;
  if (!slug) return new Response('Not found', { status: 404 });

  const post = await getShort(slug);
  if (!post) return new Response('Not found', { status: 404 });

  const summary = post.summary ? `> ${post.summary}\n\n` : '';
  const source = `Source: ${post.sourceUrl}${post.referenceUrl ? `\nReference: https://www.datum.net/labs/${post.slug}/reference.md` : ''}\n\n`;
  return new Response(`# ${post.title}\n\n${summary}${source}${post.markdown}`, {
    headers: {
      'Content-Type': 'text/markdown; charset=utf-8',
      'Cache-Control': STRAPI_SSR_CACHE_CONTROL,
      ...markdownSeoHeaders(`https://www.datum.net/labs/${post.slug}`),
    },
  });
};
