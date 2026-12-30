// A short's technical reference as markdown at /labs/<slug>/reference.md, for agents.
export const prerender = false;

import type { APIRoute } from 'astro';
import { getShort } from '@libs/labs/shortsSource';
import { loadReference } from '@libs/labs/labsReference';
import { STRAPI_SSR_CACHE_CONTROL } from '@libs/strapi/httpCache';
import { markdownSeoHeaders } from '@utils/pageMarkdown';

export const GET: APIRoute = async ({ params }) => {
  const post = await getShort(params.slug ?? '');
  if (!post) return new Response('Not found', { status: 404 });

  let reference;
  try {
    reference = await loadReference(post);
  } catch (error) {
    console.error('[labs] Could not load a reference:', error);
    return new Response('Reference unavailable, try again shortly', { status: 503 });
  }
  if (!reference) return new Response('Not found', { status: 404 });

  const source = post.referenceUrl ? `Source: ${post.referenceUrl}\n\n` : '';
  return new Response(`# ${reference.title}\n\n${source}${reference.markdown}`, {
    headers: {
      'Content-Type': 'text/markdown; charset=utf-8',
      'Cache-Control': STRAPI_SSR_CACHE_CONTROL,
      'X-Robots-Tag': 'noindex',
      ...markdownSeoHeaders(`https://www.datum.net/labs/${post.slug}/reference`),
    },
  });
};
