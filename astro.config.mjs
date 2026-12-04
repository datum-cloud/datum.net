import { defineConfig, svgoOptimizer } from 'astro/config';
import { createReadStream, existsSync } from 'fs';
import { join } from 'path';
import tailwindcss from '@tailwindcss/vite';
import alpinejs from '@astrojs/alpinejs';
import mdx from '@astrojs/mdx';
import { unified } from '@astrojs/markdown-remark';
import mermaid from 'astro-mermaid';

import { loadEnv } from 'vite';
import node from '@astrojs/node';

import compressor from 'astro-compressor';
import compress from 'astro-compress';

import announcement from './src/plugins/announcement.ts';
import { mermaidBrandConfig } from './src/plugins/mermaidBrandTheme.mjs';
import { remarkModifiedTime } from './src/plugins/remarkModifiedTime.mjs';
import rehypeExpressiveCode from 'rehype-expressive-code';
import { expressiveCodeRehypeOptions } from './src/utils/expressiveCodeOptions.ts';

const env = loadEnv(process.env.NODE_ENV || 'development', process.cwd(), '');

// Content-type overrides for extension-less .well-known files in the dev server.
// Vite falls back to application/octet-stream for unknown extensions; this plugin
// intercepts those paths before Vite's static-file middleware and sets correct types.
const WELL_KNOWN_TYPES = {
  '/.well-known/api-catalog': 'application/linkset+json',
  '/.well-known/oauth-protected-resource': 'application/json',
  '/.well-known/openid-configuration': 'application/json',
  '/.well-known/oauth-authorization-server': 'application/json',
};

// Mirror of wantsMarkdownRepresentation in server.mjs (production runs standalone
// with no build step, so neither file can import the other).
const AGENT_FETCH_UA = /\b(Claude-User|ChatGPT-User|Perplexity-User)\b/i;
function wantsMarkdownRepresentation(headers) {
  const accept = headers['accept'] || '';
  if (!accept.trim()) return AGENT_FETCH_UA.test(headers['user-agent'] || '');
  const markdownQ = acceptQuality(accept, 'text/markdown');
  // An explicit text/markdown range decides on its own (q=0 means "not markdown").
  if (markdownQ.specificity === 2) return markdownQ.q > 0;
  const htmlQ = acceptQuality(accept, 'text/html');
  if (htmlQ.specificity === 2 && htmlQ.q > 0) return false;
  // UA fallback: only when the most specific matching range (text/*, then */*)
  // permits markdown, so `text/*;q=0, */*;q=1` and JSON-only requests get HTML.
  return AGENT_FETCH_UA.test(headers['user-agent'] || '') && markdownQ.q > 0;
}

// q-value of the most specific Accept range matching `type` (RFC 9110 12.5.1).
// specificity: 2 exact, 1 type/*, 0 */*, -1 no match (q 0).
function acceptQuality(accept, type) {
  const [major] = type.split('/');
  let best = { q: 0, specificity: -1 };
  for (const part of accept.toLowerCase().split(',')) {
    const [rawRange, ...params] = part.trim().split(';');
    const range = rawRange.trim();
    const specificity = range === type ? 2 : range === major + '/*' ? 1 : range === '*/*' ? 0 : -1;
    if (specificity <= best.specificity) continue;
    const qParam = params.map((p) => p.trim()).find((p) => p.startsWith('q='));
    const q = qParam ? parseFloat(qParam.slice(2)) : 1;
    best = { q: Number.isNaN(q) ? 0 : q, specificity };
  }
  return best;
}

// Merge one or more tokens into an existing Vary header value without
// duplicating anything already present. Kept in sync with the identical
// helper in server.mjs (that one runs standalone in production with no
// build step, so it can't import this file).
function mergeVary(existing, tokens) {
  const existingValue = Array.isArray(existing) ? existing.join(', ') : existing || '';
  const set = new Set(
    existingValue
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean)
  );
  for (const token of tokens) set.add(token);
  return [...set].join(', ');
}

// Short markdown body for a 404 response — kept in sync with
// buildAgentNotFoundMarkdown in server.mjs.
function buildAgentNotFoundMarkdown(pathname) {
  return `# 404 — Page not found

\`${pathname}\` does not exist on this site.

## Where to look next

- [Sitemap](/sitemap.xml) — every URL on this site
- [llms.txt](/llms.txt) — curated page index for agents
- [Docs](/docs) — product documentation
- [Home](/) — start over from the homepage
`;
}

function wellKnownDevPlugin() {
  return {
    name: 'well-known-content-types',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = req.url?.split('?')[0];

        // Serve extension-less .well-known files with correct content-types
        const contentType = url && WELL_KNOWN_TYPES[url];
        if (contentType) {
          const filePath = join(process.cwd(), 'public', url);
          if (existsSync(filePath)) {
            res.setHeader('Content-Type', contentType);
            res.setHeader('Cache-Control', 'public, max-age=3600');
            res.setHeader('Access-Control-Allow-Origin', '*');
            createReadStream(filePath).pipe(res);
            return;
          }
        }

        // Markdown content negotiation — serve public/<path>/index.md when
        // the client sends Accept: text/markdown. In production server.mjs handles
        // this; this branch makes it work in the Vite dev server where raw request
        // headers are accessible but Astro middleware cannot read them.
        if (wantsMarkdownRepresentation(req.headers) && url) {
          const mdPath = url.endsWith('/') ? url + 'index.md' : url + '.md';
          const filePath = join(process.cwd(), 'public', mdPath);
          if (existsSync(filePath)) {
            res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
            res.setHeader('Cache-Control', 'public, max-age=0, must-revalidate');
            res.setHeader('Vary', mergeVary(res.getHeader('Vary'), ['Accept', 'User-Agent']));
            createReadStream(filePath).pipe(res);
            return;
          }

          // No static markdown export for this path here in dev (real content
          // pages export markdown via their own [...].md.ts route, prerendered
          // to dist/client/*.md only at build time — server.mjs serves that in
          // production). If Astro's own downstream routing is about to 404,
          // substitute a short agent-recoverable markdown body instead of
          // falling through to the HTML 404 page, mirroring server.mjs's
          // handleSSR so dev/test behavior matches production for genuinely
          // unknown paths. See is-agentic's "Agent-friendly 404s" check.
          const origWriteHead = res.writeHead.bind(res);
          const origWrite = res.write.bind(res);
          const origEnd = res.end.bind(res);
          let substitute404 = false;
          let body404 = null;

          res.writeHead = (statusCode, headers) => {
            if (statusCode === 404) {
              substitute404 = true;
              body404 = Buffer.from(buildAgentNotFoundMarkdown(url), 'utf-8');
              return origWriteHead(404, {
                'Content-Type': 'text/markdown; charset=utf-8',
                'Content-Length': body404.length,
                Vary: mergeVary(null, ['Accept', 'User-Agent']),
              });
            }
            return origWriteHead(statusCode, headers);
          };
          res.write = (chunk, enc, cb) => {
            if (substitute404) {
              if (cb) cb();
              return true;
            }
            return origWrite(chunk, enc, cb);
          };
          res.end = (chunk, enc, cb) => {
            if (substitute404) return origEnd(body404);
            return origEnd(chunk, enc, cb);
          };
        }

        next();
      });
    },
  };
}

// Also check process.env for environment variables
const siteUrl = process.env.SITE_URL || import.meta.env.SITE_URL || 'https://www.datum.net';
const port = parseInt(process.env.PORT || env.PORT || '4321');

export default defineConfig({
  site: siteUrl || `http://localhost:${port}`,
  trailingSlash: 'never',
  output: 'static',
  redirects: {
    '/brand/imagery': '/brand/graphics',
  },
  security: {
    checkOrigin: false,
  },
  adapter: node({
    mode: 'middleware',
  }),
  compressHTML: true,
  markdown: {
    processor: unified({
      gfm: true,
      smartypants: true,
      remarkPlugins: [remarkModifiedTime],
      // Astro runs Shiki before user `rehypePlugins` on MDX; that emits `astro-code` and prevents
      // expressive-code from taking over. Disable built-in highlighting so fenced blocks stay
      // `pre > code` until `rehype-expressive-code` runs (same stack as `renderMarkdownWithExpressiveCode`).
      rehypePlugins: [[rehypeExpressiveCode, expressiveCodeRehypeOptions]],
    }),
    syntaxHighlight: false,
  },
  image: {
    layout: 'constrained',
    domains: ['grateful-excitement-dfe9d47bad.media.strapiapp.com', 'images.lumacdn.com'],
  },
  integrations: [
    mdx(),
    announcement({
      show: true,
      label: 'Free download',
      text: 'Take your localhost global with our alpha http desktop app',
      href: '/download',
      icon: {
        name: 'arrow-right',
        size: 'sm',
      },
    }),
    alpinejs({ entrypoint: '/src/entrypoint' }),
    mermaid({
      // `base` is the only theme that honours themeVariables, and the site is light-only,
      // so no theme switching. See src/plugins/mermaidBrandTheme.mjs.
      theme: 'base',
      autoTheme: false,
      enableLog: false,
      mermaidConfig: mermaidBrandConfig,
    }),
    // csso (astro-compress's alternate CSS minifier) drops MQ Level 4 range
    // syntax `@media (width >= 40rem)`, used by Tailwind v4's responsive
    // variants and by src/static/styles/variables-breakpoints.css. Keep
    // lightningcss, astro-compress's default CSS minifier, instead.
    compress({
      CSS: {
        csso: false,
        // An object is required: `true` is forwarded as the transform options.
        // errorRecovery skips the IE star-hack in the font specimen stylesheet.
        lightningcss: { minify: true, errorRecovery: true },
      },
    }),
    compressor({
      gzip: true,
      brotli: true,
    }),
  ],
  vite: {
    plugins: [tailwindcss(), wellKnownDevPlugin()],
    css: {
      devSourcemap: true,
    },
    ssr: {
      noExternal: ['zod'],
    },
    server: {
      allowedHosts: ['datumproxy.net', '.datumproxy.net'],
    },
  },
  experimental: {
    // Optimizes SVGs imported as components (inlined into the HTML). Overrides keep
    // what the line-draw animation and inline rendering rely on:
    // - cleanupIds: minified ids (a, b, …) collide across SVGs inlined on one page
    // - convertShapeToPath: `rect[data-line-draw]` is selected by tag name
    // - mergePaths: each `path[data-line-draw]` animates on its own
    // - collapseGroups: keeps `[data-line-draw-panel]` on its group
    // - removeEmptyAttrs: would drop `data-line-draw=""` markers
    // - inlineStyles: keeps class hooks inside SVGs that carry a <style> block
    svgOptimizer: svgoOptimizer({
      plugins: [
        {
          name: 'preset-default',
          params: {
            overrides: {
              cleanupIds: false,
              convertShapeToPath: false,
              mergePaths: false,
              collapseGroups: false,
              removeEmptyAttrs: false,
              inlineStyles: false,
            },
          },
        },
      ],
    }),
  },
  prefetch: true,
});
