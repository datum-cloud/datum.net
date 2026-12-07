// NLWeb Schema Map (Schema Feeds): lists the site's machine-readable feeds so an
// agent can discover them from robots.txt (`Schemamap:`). Every entry must be a
// feed that really exists; add to FEEDS when a new one ships.
import type { APIRoute } from 'astro';

const SITE_URL = 'https://www.datum.net';

interface SchemaFeed {
  path: string;
  contentType: 'structuredData/rss' | 'structuredData/schema.org';
}

const FEEDS: SchemaFeed[] = [{ path: '/changelog.xml', contentType: 'structuredData/rss' }];

export const GET: APIRoute = () => {
  const entries = FEEDS.map(
    ({ path, contentType }) =>
      `  <url>\n    <loc>${SITE_URL}${path}</loc>\n    <sf:contentType>${contentType}</sf:contentType>\n  </url>`
  ).join('\n');

  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:sf="http://schema.org/schemas/schemafeed/0.1">\n${entries}\n</urlset>\n`;

  return new Response(xml, {
    headers: {
      'Content-Type': 'application/xml; charset=utf-8',
      'Cache-Control': 'public, max-age=3600',
    },
  });
};
