// Markdown listing of /labs: every Datum Labs short, newest first. Each short is also served
// as markdown at /labs/<slug>.md (src/pages/labs/[slug].md.ts).
export const prerender = false;

import type { APIRoute } from 'astro';
import { sortLabsPosts } from '@libs/labs/labsIndex';
import { loadShorts } from '@libs/labs/shortsSource';
import { STRAPI_SSR_CACHE_CONTROL } from '@libs/strapi/httpCache';
import { markdownSeoHeaders } from '@utils/pageMarkdown';

const SITE = 'https://www.datum.net';

export const GET: APIRoute = async () => {
  const posts = sortLabsPosts(await loadShorts(), 'newest');
  const lines = [
    '# Datum Labs',
    '',
    'Hands-on, lab-tested patterns running on Datum Cloud. Each short shows a real setup end to end, with a reference you can copy. Sources: https://github.com/datum-labs/shorts and https://github.com/datum-labs/patchwork',
    '',
    '## Shorts',
    '',
    ...posts.map((p) => {
      const meta = [p.products[0]?.name, p.date].filter(Boolean).join(', ');
      return `- [${p.title}](${SITE}/labs/${p.slug})${meta ? ` (${meta})` : ''}${p.summary ? ` - ${p.summary}` : ''} Markdown: ${SITE}/labs/${p.slug}.md`;
    }),
    '',
  ];
  return new Response(lines.join('\n'), {
    headers: {
      'Content-Type': 'text/markdown; charset=utf-8',
      'Cache-Control': STRAPI_SSR_CACHE_CONTROL,
      ...markdownSeoHeaders(`${SITE}/labs`),
    },
  });
};
