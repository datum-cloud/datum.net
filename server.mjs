// server.mjs
import { createServer, request as httpRequest } from 'http';
import { request as httpsRequest } from 'https';
import { handler } from './dist/server/entry.mjs';
import sirv from 'sirv';
import { fileURLToPath } from 'url';
import { dirname, join, sep } from 'path';
import { createReadStream, existsSync, statSync } from 'fs';
import { createGzip, createBrotliCompress, constants as zlibConstants } from 'zlib';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const PORT = process.env.PORT || 4321;
const HOST = process.env.HOST || '0.0.0.0';
const CLIENT_DIR = join(__dirname, 'dist', 'client');

/**
 * Resolve a raw request path inside CLIENT_DIR. Node does not normalize
 * req.url, so a literal `../` would otherwise let path.join climb out of the
 * static root. Returns null when the resolved path escapes CLIENT_DIR.
 * @param {string} urlPath
 * @returns {string | null}
 */
function resolveInClientDir(urlPath) {
  const filePath = join(CLIENT_DIR, urlPath);
  return filePath === CLIENT_DIR || filePath.startsWith(CLIENT_DIR + sep) ? filePath : null;
}

/**
 * Pipe a file to the response, ending with 500 instead of crashing the
 * process if the read fails (e.g. the path turns out to be a directory).
 * @param {string} filePath
 * @param {import('http').ServerResponse} res
 */
function pipeFile(filePath, res) {
  createReadStream(filePath)
    .on('error', (err) => {
      console.error(`Failed to read ${filePath}:`, err);
      if (!res.headersSent) res.writeHead(500);
      res.end();
    })
    .pipe(res);
}

// sirv passes Range start/end straight to fs.createReadStream, which throws
// synchronously when start > end (e.g. `Range: bytes=2-1`) and kills the
// process. Only a single, well-formed range with start <= end is passed on;
// anything else is dropped so the file is served whole (RFC 9110 lets a
// server ignore Range).
const SINGLE_BYTE_RANGE = /^bytes=(\d*)-(\d*)$/;

/**
 * @param {string | undefined} range
 * @returns {boolean}
 */
function isSafeRange(range) {
  const match = SINGLE_BYTE_RANGE.exec(range ?? '');
  if (!match) return false;
  const [, start, end] = match;
  if (start === '' && end === '') return false;
  if (start !== '' && end !== '' && Number(start) > Number(end)) return false;
  return true;
}

const CONTENT_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.avif': 'image/avif',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.eot': 'application/vnd.ms-fontobject',
  '.otf': 'font/otf',
  '.pdf': 'application/pdf',
  '.zip': 'application/zip',
  '.doc': 'application/msword',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xls': 'application/vnd.ms-excel',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.ppt': 'application/vnd.ms-powerpoint',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.webmanifest': 'application/manifest+json',
  '.map': 'application/json',
  '.pf_fragment': 'application/octet-stream',
  '.pf_index': 'application/octet-stream',
  '.pf_meta': 'application/octet-stream',
};

const COMPRESSIBLE_EXTENSIONS = /\.(html|css|js|mjs|json|xml|svg|txt|map)$/;

// RFC 8288 Link headers for agent discovery on all HTML responses
const AGENT_LINK_HEADERS = [
  '</.well-known/api-catalog>; rel="api-catalog"',
  '</docs/>; rel="service-doc"',
  '</openapi.json>; rel="service-desc"',
  '</.well-known/openid-configuration>; rel="openid-configuration"',
  '</.well-known/oauth-authorization-server>; rel="oauth-authorization-server"',
  '</.well-known/mcp/server-card.json>; rel="describedby"',
  '</.well-known/ai-catalog.json>; rel="ai-catalog"',
  '</.well-known/ard.json>; rel="ard"',
  '</auth.md>; rel="auth.md"',
].join(', ');

// AI agents that fetch a page on behalf of a person. When one of them accepts
// any format (Accept: */* or no Accept) it gets the markdown version; an
// explicit Accept: text/html still gets HTML. Responses chosen this way carry
// Vary: User-Agent so a cache cannot hand the markdown body to a browser.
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

// Merge one or more tokens into an existing Vary header value without duplicating
// anything already present (headers passed to writeHead may already carry one).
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

// Short markdown body for a 404 response, so an agent that asked for
// `Accept: text/markdown` gets something it can parse to recover (sitemap,
// llms.txt, docs, home) instead of an HTML error page it can't read without a
// browser. See is-agentic's "Agent-friendly 404s" check.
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

// Content-type overrides for .well-known files that have no file extension
const WELL_KNOWN_CONTENT_TYPES = {
  '/.well-known/api-catalog': 'application/linkset+json',
  '/.well-known/oauth-protected-resource': 'application/json',
  '/.well-known/openid-configuration': 'application/json',
  '/.well-known/oauth-authorization-server': 'application/json',
};

// Redirect configuration with Cache-Control: no-cache
const AUTH_TARGET = 'https://auth.datum.net';
const REDIRECTS = {
  '/product': { destination: '/platform', status: 302 },
  '/feature/': { destination: '/platform', status: 302 },
  '/product/overview/overview': { destination: '/platform', status: 302 },
  '/team': { destination: '/about', status: 301 },
  '/jobs/': { destination: '/careers', status: 301 },
  '/community-huddle/': { destination: '/events', status: 301 },
  '/handbook/engineering/rfc/': { destination: '/handbook/build', status: 301 },
  '/handbook/company/what-we-believe/': { destination: '/handbook/about/purpose', status: 301 },
  '/handbook/culture/anti-harassment-and-discrimination-policy/': {
    destination: '/handbook/policy/anti-harassment',
    status: 301,
  },
  '/handbook/company/who-are-we-building-for/': {
    destination: '/handbook/product/customers',
    status: 301,
  },
  '/handbook/people/travel-policy/': { destination: '/handbook/operate/traveling', status: 301 },
  '/handbook/company/where-are-we-now/': { destination: '/handbook/about/strategy', status: 301 },
  '/handbook/go-to-market/keep-momentum/': {
    destination: '/handbook/about/strategy',
    status: 301,
  },
  '/handbook/go-to-market/approach-gtm/': { destination: '/handbook/about/model', status: 301 },
  '/netzero/overview/overview': { destination: '/', status: 301 },
  // The generated API reference this used to point at was retired (see the
  // "Currently disabled" note in README.md's API Documentation section) —
  // '/docs/api/reference' itself now just redirects to the generic docs
  // home, so send legacy crawls straight there instead of through that
  // extra hop.
  '/api-reference/invite/deletes-a-invite-by-id': {
    destination: '/docs',
    status: 301,
  },
  '/blog/internet-superpowers-for-every-builder/)_/': {
    destination: '/blog/internet-superpowers-for-every-builder',
    status: 301,
  },
  '/legal': { destination: '/legal/terms', status: 301 },
  '/legal/': { destination: '/legal/terms', status: 301 },
  '/privacy-policy/': { destination: '/legal/privacy', status: 301 },
  '/privacy/': { destination: '/legal/privacy', status: 301 },
  '/terms-of-service/': { destination: '/legal/terms', status: 301 },
  '/index.asp': { destination: '/', status: 301 },
  '/logon.html': { destination: `${AUTH_TARGET}/ui/v2/login/loginname`, status: 301 },
  '/public-slack/': { destination: 'https://link.datum.net/discord', status: 301 },
  '/handbook/company/': { destination: '/handbook/about', status: 301 },
  '/handbook/engineering/': { destination: '/handbook/build', status: 301 },
  '/handbook/go-to-market/': { destination: '/handbook/about', status: 301 },
  '/downloads/': { destination: '/download', status: 301 },
  '/downloads/mac-os/': { destination: '/download/mac-os', status: 301 },
  '/downloads/windows/': { destination: '/download/windows', status: 301 },
  '/downloads/linux/': { destination: '/download/linux', status: 301 },
  '/downloads/datumctl/': { destination: '/download/datumctl', status: 301 },
  '/downloads/datum-mcp/': { destination: '/download/datum-mcp', status: 301 },
  '/release': { destination: '/releases', status: 301 },
  '/release/': { destination: '/releases', status: 301 },
  '/release.md': { destination: '/releases.md', status: 301 },
  '/resources/changelog/': { destination: '/changelog', status: 301 },
  '/resources/roadmap/': { destination: '/roadmap', status: 301 },
  '/resources/open-source/': { destination: '/open-source', status: 301 },

  // Site page aliases
  '/about-us': { destination: '/about', status: 301 },
  '/about-us/': { destination: '/about', status: 301 },
  '/team/': { destination: '/about', status: 301 },
  '/leadership': { destination: '/about', status: 301 },
  '/leadership/': { destination: '/about', status: 301 },
  '/jobs': { destination: '/careers', status: 301 },
  '/feature': { destination: '/platform', status: 302 },
  '/products': { destination: '/platform', status: 302 },
  '/products/': { destination: '/platform', status: 302 },
  '/product/vpc': { destination: '/platform', status: 302 },
  '/features.md': { destination: '/platform.md', status: 301 },
  '/platform/deliver': { destination: '/platform', status: 302 },
  '/platform/deliver/': { destination: '/platform', status: 302 },
  '/platform/build': { destination: '/platform', status: 302 },
  '/platform/build/': { destination: '/platform', status: 302 },
  '/platform/connect': { destination: '/platform', status: 302 },
  '/platform/connect/': { destination: '/platform', status: 302 },
  '/platform/dns': { destination: '/platform', status: 302 },
  '/platform/dns/': { destination: '/platform', status: 302 },
  '/platform/compute': { destination: '/platform', status: 302 },
  '/platform/compute/': { destination: '/platform', status: 302 },
  '/platform/deliver.md': { destination: '/platform.md', status: 301 },
  '/platform/build.md': { destination: '/platform.md', status: 301 },
  '/platform/connect.md': { destination: '/platform.md', status: 301 },
  '/platform/dns.md': { destination: '/platform.md', status: 301 },
  '/platform/compute.md': { destination: '/platform.md', status: 301 },
  '/essentials': { destination: '/platform', status: 302 },
  '/essentials/': { destination: '/platform', status: 302 },
  '/essentials.md': { destination: '/platform.md', status: 301 },
  '/features': { destination: '/platform', status: 302 },
  '/features/': { destination: '/platform', status: 302 },
  '/features/deliver': { destination: '/platform', status: 302 },
  '/features/deliver/': { destination: '/platform', status: 302 },
  '/features/build': { destination: '/platform', status: 302 },
  '/features/build/': { destination: '/platform', status: 302 },
  '/features/connect': { destination: '/platform', status: 302 },
  '/features/connect/': { destination: '/platform', status: 302 },
  '/design': { destination: '/brand', status: 301 },
  '/design/': { destination: '/brand', status: 301 },
  '/support': { destination: '/contact', status: 301 },
  '/support/': { destination: '/contact', status: 301 },
  '/overview/datum': { destination: '/docs/overview/why-datum', status: 301 },
  '/overview/datum/': { destination: '/docs/overview/why-datum', status: 301 },

  // Legal aliases and typos
  '/privacy-policy': { destination: '/legal/privacy', status: 301 },
  '/privacy': { destination: '/legal/privacy', status: 301 },
  '/terms-of-service': { destination: '/legal/terms', status: 301 },
  '/legal/privacy-policy': { destination: '/legal/privacy', status: 301 },
  '/legal/privacy-policy/': { destination: '/legal/privacy', status: 301 },
  '/legal/pricavy': { destination: '/legal/privacy', status: 301 },
  '/legal/pricavy/': { destination: '/legal/privacy', status: 301 },
  '/legal/term': { destination: '/legal/terms', status: 301 },
  '/legal/term/': { destination: '/legal/terms', status: 301 },
  '/legal/trust': { destination: '/legal/privacy', status: 301 },
  '/legal/trust/': { destination: '/legal/privacy', status: 301 },
  '/legal/security': { destination: '/docs/overview/support', status: 301 },
  '/legal/security/': { destination: '/docs/overview/support', status: 301 },
};

const MINTLIFY_TARGET = 'https://datum-4926dda5.mintlify.dev';

// Reverse proxy routes: requests matching prefix are forwarded to the target host.
// Per Mintlify reverse-proxy docs: https://mintlify.com/docs/deploy/reverse-proxy
const PROXY_ROUTES = [
  // Mintlify static assets — long-lived cache allowed
  { prefix: '/mintlify-assets/_next/static', target: MINTLIFY_TARGET, cache: true },
  // Core docs path
  { prefix: '/docs', target: MINTLIFY_TARGET, cache: false },
  { prefix: '/docs/*', target: MINTLIFY_TARGET, cache: false },
  // Mintlify internal routes
  { prefix: '/_mintlify', target: MINTLIFY_TARGET, cache: false },
  // AI / agent discovery files
  { prefix: '/.well-known/vercel/*', target: MINTLIFY_TARGET, cache: false },
  { prefix: '/.well-known/skills/*', target: MINTLIFY_TARGET, cache: false },
  { prefix: '/.well-known/agent-skills/*', target: MINTLIFY_TARGET, cache: false },
  // LLM context files
  // { prefix: '/llms.txt', target: MINTLIFY_TARGET, cache: false },
  // { prefix: '/llms-full.txt', target: MINTLIFY_TARGET, cache: false },
  { prefix: '/skill.md', target: MINTLIFY_TARGET, cache: false },
];

// Prefix-based redirects: source prefix → destination prefix (preserves the rest of the path)
const PREFIX_REDIRECTS = [
  { from: '/handbook/technical/', to: '/handbook/build/', status: 301 },
  { from: '/handbook/culture/', to: '/handbook/operate/', status: 301 },
  // Trailing slash keeps /releases from matching this prefix.
  { from: '/release/', to: '/releases/', status: 301 },
];

// File extensions that should trigger download instead of display
const DOWNLOAD_EXTENSIONS = /\.(docx?|xlsx?|pptx?|zip)$/i;

// Static file server for pre-rendered pages and assets
const staticServer = sirv(CLIENT_DIR, {
  maxAge: 31536000,
  immutable: true,
  gzip: true,
  brotli: true,
  etag: true,
  dotfiles: false,
  extensions: ['html'], // Auto-append .html for clean URLs
  single: false, // Don't serve index.html for all routes (SPA mode)
  setHeaders: (res, pathname) => {
    // sirv passes the request pathname here, e.g. "/locations" — clean-URL
    // pages never carry a literal ".html" suffix, so matching on that suffix
    // never fires and pages fall through to the immutable 1-year default
    // meant for hashed /_astro/ assets. Treat any extensionless path as a
    // page instead.
    // .txt files (llms.txt, llms-full.txt, robots.txt) keep a stable URL and
    // change per release, so they revalidate like pages — matching what the
    // pre-compressed .br/.gz handler above already sends for them.
    const isPage = pathname.match(/\.(html|txt)$/) || !/\.[^/]+$/.test(pathname);
    if (pathname.includes('/_astro/')) {
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    } else if (isPage) {
      res.setHeader('Cache-Control', 'public, max-age=0, must-revalidate');
    } else if (pathname.startsWith('/download/brand-assets/')) {
      res.setHeader('Cache-Control', 'no-store, must-revalidate');
    }
    // Force download for Office documents and archives
    if (DOWNLOAD_EXTENSIONS.test(pathname)) {
      const filename = pathname.split('/').pop();
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    }
  },
});

function getContentType(url) {
  const ext = url.match(/\.[^.]+$/)?.[0]?.toLowerCase() || '';
  return CONTENT_TYPES[ext] || 'application/octet-stream';
}

function isCompressible(url) {
  return COMPRESSIBLE_EXTENSIONS.test(url);
}

// Generate a stable ETag from a file's mtime and size
function generateETag(stat) {
  return `"${stat.mtime.getTime().toString(16)}-${stat.size.toString(16)}"`;
}

// Check conditional request headers; returns true if a 304 was sent
function handleConditional(req, res, etag, lastModified, cacheControl, varyHeader) {
  const ifNoneMatch = req.headers['if-none-match'];
  const ifModifiedSince = req.headers['if-modified-since'];

  const etagMatch = ifNoneMatch && ifNoneMatch === etag;
  const modifiedMatch =
    !ifNoneMatch && ifModifiedSince && new Date(ifModifiedSince) >= lastModified;

  if (etagMatch || modifiedMatch) {
    res.writeHead(304, {
      ETag: etag,
      'Last-Modified': lastModified.toUTCString(),
      'Cache-Control': cacheControl,
      Vary: varyHeader,
      'X-Cache': 'HIT',
    });
    res.end();
    return true;
  }
  return false;
}

// Serve pre-compressed files (.gz, .br) for text-based content
function serveCompressed(req, res, next) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return next();
  }

  let url = req.url.split('?')[0];

  if (url.endsWith('/')) {
    url += 'index.html';
  }

  if (!isCompressible(url)) {
    return next();
  }

  const acceptEncoding = req.headers['accept-encoding'] || '';
  const filePath = resolveInClientDir(url);
  if (!filePath) {
    return next();
  }

  // Use the original file's stat for a consistent ETag across encodings
  const originalStat = existsSync(filePath) ? statSync(filePath) : null;
  const cacheControl = url.includes('/_astro/')
    ? 'public, max-age=31536000, immutable'
    : 'public, max-age=0, must-revalidate';

  // Try brotli first (better compression ratio)
  if (acceptEncoding.includes('br')) {
    const brPath = filePath + '.br';
    if (existsSync(brPath)) {
      const stat = originalStat ?? statSync(brPath);
      const etag = generateETag(stat);
      const lastModified = stat.mtime;

      const brContentType = getContentType(url);
      // HTML pages also have a markdown representation reachable via Accept
      // negotiation (see the markdown branch below) — Vary must include
      // Accept too, or a CDN can serve the cached HTML variant to an agent
      // asking for markdown (or vice versa) depending on cache order.
      const brVary = brContentType.includes('text/html')
        ? mergeVary(null, ['Accept', 'Accept-Encoding', 'User-Agent'])
        : 'Accept-Encoding';

      if (handleConditional(req, res, etag, lastModified, cacheControl, brVary)) return;

      res.writeHead(200, {
        'Content-Type': brContentType,
        'Content-Encoding': 'br',
        'Content-Length': statSync(brPath).size,
        ETag: etag,
        'Last-Modified': lastModified.toUTCString(),
        Vary: brVary,
        'Cache-Control': cacheControl,
        'X-Cache': 'MISS',
        ...(brContentType.includes('text/html') && { Link: AGENT_LINK_HEADERS }),
      });
      if (req.method === 'HEAD') {
        res.end();
      } else {
        pipeFile(brPath, res);
      }
      return;
    }
  }

  // Fallback to gzip (widely supported)
  if (acceptEncoding.includes('gzip')) {
    const gzPath = filePath + '.gz';
    if (existsSync(gzPath)) {
      const stat = originalStat ?? statSync(gzPath);
      const etag = generateETag(stat);
      const lastModified = stat.mtime;

      const gzContentType = getContentType(url);
      const gzVary = gzContentType.includes('text/html')
        ? mergeVary(null, ['Accept', 'Accept-Encoding', 'User-Agent'])
        : 'Accept-Encoding';

      if (handleConditional(req, res, etag, lastModified, cacheControl, gzVary)) return;

      res.writeHead(200, {
        'Content-Type': gzContentType,
        'Content-Encoding': 'gzip',
        'Content-Length': statSync(gzPath).size,
        ETag: etag,
        'Last-Modified': lastModified.toUTCString(),
        Vary: gzVary,
        'Cache-Control': cacheControl,
        'X-Cache': 'MISS',
        ...(gzContentType.includes('text/html') && { Link: AGENT_LINK_HEADERS }),
      });
      if (req.method === 'HEAD') {
        res.end();
      } else {
        pipeFile(gzPath, res);
      }
      return;
    }
  }

  next();
}

function handleProxy(req, res, target, cache = false) {
  const targetUrl = new URL(target);
  const isHttps = targetUrl.protocol === 'https:';
  const requestFn = isHttps ? httpsRequest : httpRequest;

  const options = {
    hostname: targetUrl.hostname,
    port: targetUrl.port || (isHttps ? 443 : 80),
    path: req.url,
    method: req.method,
    headers: {
      ...req.headers,
      host: targetUrl.hostname,
      'x-forwarded-host': req.headers.host,
      'x-forwarded-proto': 'https',
    },
  };

  const proxyReq = requestFn(options, (proxyRes) => {
    const headers = { ...proxyRes.headers };
    if (!cache) {
      headers['cache-control'] = 'no-cache, no-store, must-revalidate';
    }

    // Allow cloud-portal to embed proxied Mintlify content as an iframe.
    // Mintlify hard-codes `frame-ancestors 'self' https://dashboard.mintlify.com`
    // and `X-Frame-Options: DENY`, with no docs.json knob to customize either.
    delete headers['x-frame-options'];
    const csp = headers['content-security-policy'];
    if (typeof csp === 'string') {
      headers['content-security-policy'] = csp.replace(
        /frame-ancestors[^;]*/i,
        "frame-ancestors 'self' https://dashboard.mintlify.com https://cloud.datum.net https://cloud.staging.env.datum.net"
      );
    }

    res.writeHead(proxyRes.statusCode, headers);
    proxyRes.pipe(res);
  });

  proxyReq.on('error', (err) => {
    console.error('Proxy error:', err);
    if (res.headersSent) {
      res.destroy(err);
      return;
    }
    res.writeHead(502);
    res.end('Bad Gateway');
  });

  req.pipe(proxyReq);
}

const SSR_COMPRESSIBLE = /^(text\/|application\/(javascript|json|xml|manifest\+json)|image\/svg)/;

// Wrap the Astro SSR handler with streaming compression and cache headers
function handleSSR(req, res) {
  const acceptEncoding = req.headers['accept-encoding'] ?? '';
  const wantsMarkdown =
    (req.method === 'GET' || req.method === 'HEAD') && wantsMarkdownRepresentation(req.headers);

  let compressor = null;
  let encoding = null;

  if (req.method === 'GET' || req.method === 'HEAD') {
    if (acceptEncoding.includes('br')) {
      compressor = createBrotliCompress({
        params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 4 },
      });
      encoding = 'br';
    } else if (acceptEncoding.includes('gzip')) {
      compressor = createGzip({ level: 6 });
      encoding = 'gzip';
    }
  }

  const origWriteHead = res.writeHead.bind(res);
  const origWrite = res.write.bind(res);
  const origEnd = res.end.bind(res);

  let compressionActive = false;
  // Set when Astro is about to render its (HTML) 404 page but the request
  // asked for text/markdown — substitutes a short markdown 404 body instead,
  // so an agent gets something it can parse. See is-agentic's "Agent-friendly
  // 404s" check and buildAgentNotFoundMarkdown above.
  let substituteMarkdown404 = false;
  let markdown404Buffer = null;

  res.writeHead = (statusCode, headers) => {
    const h = headers && typeof headers === 'object' ? { ...headers } : {};

    const ct = String(
      h['content-type'] ?? h['Content-Type'] ?? res.getHeader('content-type') ?? ''
    );

    if (statusCode === 404 && wantsMarkdown) {
      substituteMarkdown404 = true;
      markdown404Buffer = Buffer.from(buildAgentNotFoundMarkdown(req.url.split('?')[0]), 'utf-8');
      return origWriteHead(404, {
        'Content-Type': 'text/markdown; charset=utf-8',
        'Content-Length': markdown404Buffer.length,
        'Cache-Control': 'no-cache',
        Vary: mergeVary(null, ['Accept', 'Accept-Encoding', 'User-Agent']),
        Link: AGENT_LINK_HEADERS,
      });
    }

    compressionActive = !!compressor && SSR_COMPRESSIBLE.test(ct);

    if (compressionActive) {
      delete h['content-length'];
      delete h['Content-Length'];
      h['Content-Encoding'] = encoding;
    }

    // Any HTML (or markdown) response here also has the other representation
    // reachable via Accept negotiation — Vary must include Accept, or a CDN
    // can serve the wrong cached variant depending on which landed in cache
    // first. Harmless to set on other content types too.
    if (ct.includes('text/html') || ct.includes('text/markdown')) {
      h['Vary'] = mergeVary(h['Vary'] ?? h['vary'], ['Accept', 'Accept-Encoding', 'User-Agent']);
    } else if (compressionActive) {
      h['Vary'] = mergeVary(h['Vary'] ?? h['vary'], ['Accept-Encoding']);
    }

    if (!h['Cache-Control'] && !h['cache-control']) {
      h['Cache-Control'] = 'no-cache';
    }

    if (ct.includes('text/html') && !h['Link']) {
      h['Link'] = AGENT_LINK_HEADERS;
    }

    return origWriteHead(statusCode, h);
  };

  res.write = (chunk, enc, cb) => {
    if (substituteMarkdown404) {
      if (cb) cb();
      return true;
    }
    if (!compressionActive) return origWrite(chunk, enc, cb);
    return compressor.write(chunk, enc, cb);
  };

  res.end = (chunk, enc, cb) => {
    if (substituteMarkdown404) {
      if (req.method === 'HEAD') return origEnd();
      return origEnd(markdown404Buffer);
    }
    if (!compressionActive) return origEnd(chunk, enc, cb);
    if (chunk) compressor.write(chunk);
    compressor.end();
  };

  if (compressor) {
    compressor.on('data', (chunk) => origWrite(chunk));
    compressor.on('end', () => origEnd());
    compressor.on('error', () => origEnd());
  }

  handler(req, res);
}

const ALLOWED_METHODS = new Set(['GET', 'HEAD', 'POST', 'OPTIONS']);

const server = createServer((req, res) => {
  if (process.env.NODE_ENV !== 'production') {
    console.log(`[${new Date().toISOString()}] ${req.method} ${req.url}`);
  }

  // Reject TRACE and other unsupported methods (prevents Cross-Site Tracing / XST)
  if (!ALLOWED_METHODS.has(req.method)) {
    res.writeHead(405, { Allow: [...ALLOWED_METHODS].join(', ') });
    res.end();
    return;
  }

  const url = req.url.split('?')[0];

  // Inject Link headers on every successful HTML response regardless of which handler
  // serves it (sirv, serveCompressed, or Astro SSR). Patching writeHead here ensures
  // the header is present even when sirv builds its own headers object internally.
  if (req.method === 'GET' || req.method === 'HEAD') {
    const _origWriteHead = res.writeHead.bind(res);
    res.writeHead = function (statusCode, headersOrMessage, headersArg) {
      let h;
      let msg;
      if (typeof headersOrMessage === 'string') {
        msg = headersOrMessage;
        h = headersArg ? { ...headersArg } : {};
      } else {
        h = headersOrMessage ? { ...headersOrMessage } : {};
      }
      const ct = String(h['content-type'] || h['Content-Type'] || '');
      if (statusCode === 200 && ct.includes('text/html') && !h['link'] && !h['Link']) {
        h['Link'] = AGENT_LINK_HEADERS;
      }
      // sirv sets its own Vary (Accept-Encoding only); HTML pages are negotiated on
      // Accept and User-Agent too, so every HTML path must carry all three.
      // sirv's 304 carries no Content-Type, so classify those by path.
      const isHtmlPath = url.endsWith('/') || url.endsWith('.html') || !/\.[^/]+$/.test(url);
      if ((statusCode === 200 && ct.includes('text/html')) || (statusCode === 304 && isHtmlPath)) {
        h['Vary'] = mergeVary(h['Vary'] ?? h['vary'], ['Accept', 'Accept-Encoding', 'User-Agent']);
        delete h['vary'];
      }
      return msg !== undefined ? _origWriteHead(statusCode, msg, h) : _origWriteHead(statusCode, h);
    };
  }

  // Health check endpoints for Kubernetes probes
  if (url === '/healthz' || url === '/livez' || url === '/readyz') {
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    res.end('OK');
    return;
  }

  // Markdown content negotiation (RFC-style: return text/markdown when Accept: text/markdown)
  if ((req.method === 'GET' || req.method === 'HEAD') && wantsMarkdownRepresentation(req.headers)) {
    const mdUrl = url.endsWith('/') ? url + 'index.md' : url + '.md';
    const mdPath = resolveInClientDir(mdUrl);
    if (mdPath && existsSync(mdPath)) {
      const stat = statSync(mdPath);
      res.writeHead(200, {
        'Content-Type': 'text/markdown; charset=utf-8',
        'Cache-Control': 'public, max-age=0, must-revalidate',
        'Content-Length': stat.size,
        // This URL also has an HTML representation — Vary: Accept tells any
        // CDN in front to key its cache on Accept, not just Accept-Encoding,
        // so it doesn't serve this markdown body to a browser (or vice versa).
        Vary: mergeVary(null, ['Accept', 'Accept-Encoding', 'User-Agent']),
        Link: AGENT_LINK_HEADERS,
      });
      if (req.method === 'HEAD') {
        res.end();
      } else {
        pipeFile(mdPath, res);
      }
      return;
    }
  }

  // Serve .well-known files without extensions with correct content-type
  if (WELL_KNOWN_CONTENT_TYPES[url]) {
    const filePath = join(CLIENT_DIR, url);
    if (existsSync(filePath)) {
      res.writeHead(200, {
        'Content-Type': WELL_KNOWN_CONTENT_TYPES[url],
        'Cache-Control': 'public, max-age=3600',
        'Access-Control-Allow-Origin': '*',
      });
      createReadStream(filePath).pipe(res);
      return;
    }
  }

  // Handle exact redirects with Cache-Control: no-cache
  const redirect = REDIRECTS[url];
  if (redirect) {
    res.writeHead(redirect.status, {
      Location: redirect.destination,
      'Cache-Control': 'no-cache',
    });
    res.end();
    return;
  }

  // Handle prefix-based redirects (wildcard)
  for (const prefixRedirect of PREFIX_REDIRECTS) {
    if (url.startsWith(prefixRedirect.from)) {
      const newPath = prefixRedirect.to + url.slice(prefixRedirect.from.length);
      res.writeHead(prefixRedirect.status, {
        Location: newPath,
        'Cache-Control': 'no-cache',
      });
      res.end();
      return;
    }
  }

  // Handle proxy routes
  for (const route of PROXY_ROUTES) {
    if (url.startsWith(route.prefix)) {
      handleProxy(req, res, route.target, route.cache);
      return;
    }
  }

  // Remove trailing slash (mirrors astro trailingSlash: 'never')
  const hasExt = /\.[^/]+$/.test(url);
  if (!hasExt && url !== '/' && url.endsWith('/')) {
    // Collapse leading slashes/backslashes: `//evil.example/` would otherwise
    // become `Location: //evil.example`, a protocol-relative off-site redirect.
    const trimmed = '/' + url.replace(/\/+$/, '').replace(/^[/\\]+/, '');
    const qs = req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : '';
    res.writeHead(301, {
      Location: trimmed + qs,
      'Cache-Control': 'public, max-age=31536000',
    });
    res.end();
    return;
  }

  // /hello/:slug → serve same SSR page as /hello (popup deep links)
  const helloProfileMatch = url.match(/^\/hello\/([^/]+)$/);
  if (helloProfileMatch) {
    const qs = req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : '';
    req.url = '/hello' + qs;
  }

  // Middleware order: compressed files → static files → Astro SSR handler
  if (req.headers.range !== undefined && !isSafeRange(req.headers.range)) {
    delete req.headers.range;
  }

  serveCompressed(req, res, () => {
    try {
      staticServer(req, res, () => {
        handleSSR(req, res);
      });
    } catch (err) {
      console.error('Static file handler failed:', err);
      if (!res.headersSent) res.writeHead(500);
      res.end();
    }
  });
});

server.on('error', (err) => {
  console.error('Server error:', err);
});

process.on('SIGTERM', () => {
  console.log('SIGTERM received, shutting down gracefully...');
  server.close(() => {
    console.log('Server closed');
    process.exit(0);
  });
});

server.listen(PORT, HOST, () => {
  console.log(`
╔════════════════════════════════════════════════════════════╗
║  Server running at http://${HOST}:${PORT}/
║
║  ✅ Pre-compressed files (.gz, .br) enabled
║  ✅ Static file server (images, fonts, etc.) enabled
║  ✅ Astro SSR handler enabled
║
║  Compression: HTML, CSS, JS, JSON, SVG, XML, TXT
║  Static: WebP, PNG, JPG, WOFF2, WOFF, PDF, ZIP, etc.
╚════════════════════════════════════════════════════════════╝
  `);
});
