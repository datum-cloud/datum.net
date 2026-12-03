// src/pages/.well-known/ai-catalog.json.ts
//
// Legacy ARD catalog path, kept for consumers of the ai-catalog spec. Same content as /.well-known/ard.json.
// prerender = false: see the same note in
// src/pages/.well-known/mcp/server-card.json.ts.
export const prerender = false;

import type { APIRoute } from 'astro';
import { aiCatalog } from '../../data/aiCatalog';

export const GET: APIRoute = () => {
  return new Response(JSON.stringify(aiCatalog, null, 2), {
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'public, max-age=3600',
      'Access-Control-Allow-Origin': '*',
    },
  });
};
