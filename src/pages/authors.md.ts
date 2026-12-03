// Dynamic markdown export of /authors. Reads the same Strapi sources as
// authors.astro so the two can't drift.
export const prerender = false;

import type { APIRoute } from 'astro';
import { fetchStrapiAuthors, fetchStrapiArticles } from '@libs/strapi';
import { toAsciiMarkdown } from '@utils/markdownExport';
import { markdownSeoHeaders } from '@utils/pageMarkdown';

const CANONICAL_URL = 'https://www.datum.net/authors';

export const GET: APIRoute = async () => {
  try {
    const [authors, articles] = await Promise.all([fetchStrapiAuthors(), fetchStrapiArticles()]);

    const namesWithPosts = new Set(
      articles.map((a) => a.author?.name).filter((n): n is string => Boolean(n))
    );
    const listed = authors.filter((a) => a.isTeam === true && namesWithPosts.has(a.name));

    const sections: string[] = ['# Authors', '', 'Blog authors', ''];
    for (const author of listed) {
      const slug = author.slug ?? author.documentId;
      const role = author.title ? `, ${author.title}` : '';
      sections.push(`- [${author.name}](https://www.datum.net/authors/${slug})${role}`);
    }
    sections.push('', '---', '', `Source: <${CANONICAL_URL}>`, '');

    return new Response(toAsciiMarkdown(sections.join('\n')), {
      headers: {
        'Content-Type': 'text/markdown; charset=utf-8',
        'Cache-Control': 'public, max-age=300, s-maxage=300',
        ...markdownSeoHeaders(CANONICAL_URL),
      },
    });
  } catch (error) {
    console.error('Failed to serve /authors.md:', error);
    return new Response('Error generating markdown', { status: 500 });
  }
};
