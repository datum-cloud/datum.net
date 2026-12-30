/**
 * Datum Labs (issue #1958): turns a "short" markdown file into a post and owns the index rules
 * (filters, search, sort, shareable URLs). Pure functions so pages and tests share one source of
 * truth; fetching lives in `shortsSource.ts` (datum-labs/shorts) and `patchworkFeed.ts`
 * (datum-labs/patchwork).
 */
import { parse as parseYaml } from 'yaml';
import { paginate, type Page } from '../blogIndex.ts';

export { paginate, type Page };

export const SHORTS_REPO = 'datum-labs/shorts';
export const SHORTS_BRANCH = 'main';
const RAW_BASE = `https://raw.githubusercontent.com/${SHORTS_REPO}/${SHORTS_BRANCH}/shorts`;
const BLOB_BASE = `https://github.com/${SHORTS_REPO}/blob/${SHORTS_BRANCH}/shorts`;

export const LABS_PER_PAGE_OPTIONS = [10, 20, 40] as const;
export const DEFAULT_LABS_PER_PAGE = LABS_PER_PAGE_OPTIONS[0];
export const LABS_SORTS = ['newest', 'oldest'] as const;
export type LabsSort = (typeof LABS_SORTS)[number];

export interface LabsTerm {
  name: string;
  slug: string;
}

export interface LabsPost {
  slug: string;
  title: string;
  summary: string;
  /** ISO date (YYYY-MM-DD), '' when the short has none. */
  date: string;
  /** The date as written in front matter (e.g. `Draft, Nov 2026`), for display. */
  dateLabel?: string;
  author?: { name: string; assistedByPatch: boolean; avatarUrl?: string };
  /** Primary product first; empty when the short names none. */
  products: LabsTerm[];
  ecosystem: LabsTerm[];
  tags: string[];
  captured?: string;
  runNote?: string;
  featured: boolean;
  /** Absolute URL of the card image. */
  preview?: string;
  referenceUrl?: string;
  /** Where the technical reference's markdown is read from, for /labs/<slug>/reference. */
  reference?: { url: string; bases: AssetBases };
  sourceUrl: string;
  /** Front matter `related_docs: [{ title, url }]`. */
  relatedDocs: { title: string; url: string }[];
  /** Slugs the publisher picked as related, shown before the computed ones. */
  related?: string[];
  /** Body without front matter, hero logo and meta line; asset URLs already absolute. */
  markdown: string;
}

export interface LabsQuery {
  page: number;
  perPage: number;
  sort: LabsSort;
  product?: string;
  ecosystem?: string;
  q?: string;
}

/** Folders a short's relative URLs resolve against, without trailing slashes. */
export interface AssetBases {
  raw: string;
  blob: string;
}

const shortsBases = (topic: string): AssetBases => ({
  raw: `${RAW_BASE}/${topic}`,
  blob: `${BLOB_BASE}/${topic}`,
});

export const rawUrl = (topic: string, path: string) => `${RAW_BASE}/${topic}/${path}`;
export const shortFileName = (topic: string) => `short-${topic}.md`;

export function slugifyTerm(text: string): string {
  return text
    .toLowerCase()
    .replace(/['’"]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

const toTerm = (name: string): LabsTerm => ({ name, slug: slugifyTerm(name) });

const isRelative = (url: string) => !/^([a-z][a-z0-9+.-]*:|\/|#)/i.test(url);

const SAFE_SCHEME = /^(https?:|mailto:)/i;

/** Front-matter URL → absolute URL, or undefined when its scheme could run script. */
export function safeUrl(bases: AssetBases, raw: string, asImage: boolean): string | undefined {
  const url = raw.trim();
  if (isRelative(url) || url.startsWith('/') || url.startsWith('#')) {
    return resolveUrl(bases, url, asImage);
  }
  return SAFE_SCHEME.test(url) ? url : undefined;
}

function resolveUrl(bases: AssetBases, url: string, asImage: boolean): string {
  if (!isRelative(url)) return url;
  const path = url.replace(/^\.\//, '');
  return `${asImage || path.startsWith('assets/') ? bases.raw : bases.blob}/${path}`;
}

const RELATIVE_SHORT =
  /^(?:\.{1,2}\/)*(?:[a-z0-9-]+\/)?short-([a-z0-9-]+?)(-reference)?\.md(#.*)?$/;
const GITHUB_SHORT =
  /^https:\/\/github\.com\/datum-labs\/(?:shorts|patchwork)\/blob\/[^/]+\/(?:shorts|tech-bites)\/([a-z0-9-]+)\/short-\1(-reference)?\.md(#.*)?$/;

/** The page on this site for a link to a short or its reference, else undefined. */
function sitePath(url: string): string | undefined {
  const m = url.match(RELATIVE_SHORT) ?? url.match(GITHUB_SHORT);
  if (!m) return undefined;
  const [, slug, reference, anchor = ''] = m;
  return `/labs/${slug}${reference ? '/reference' : ''}${anchor}`;
}

/**
 * Point links between shorts and references at this site, other relative links at the GitHub
 * file view, and relative images at raw GitHub.
 */
export function absolutizeAssets(markdown: string, from: string | AssetBases): string {
  const bases = typeof from === 'string' ? shortsBases(from) : from;
  return markdown
    .replace(
      /(!?)\[([^\]]*)\]\(([^)\s]+)((?:\s+"[^"]*")?)\)/g,
      (_m, bang: string, text: string, url: string, title: string) =>
        `${bang}[${text}](${(!bang && sitePath(url)) || resolveUrl(bases, url, bang === '!')}${title})`
    )
    .replace(
      /(<img\b[^>]*\bsrc=")([^"]+)(")/gi,
      (_m, pre: string, url: string, post: string) => `${pre}${resolveUrl(bases, url, true)}${post}`
    );
}

const IMAGE = /!\[[^\]]*\]\(([^)\s]+)[^)]*\)/g;

/** Card image: the front matter override, else the first non-SVG image (the SVG is a logo). */
export function pickPreview(markdown: string, frontmatterPreview?: string): string | undefined {
  if (frontmatterPreview) return frontmatterPreview;
  for (const [, url] of markdown.matchAll(IMAGE)) {
    if (!/\.svg(\?|#|$)/i.test(url)) return url;
  }
  return undefined;
}

const MONTHS = [
  'jan',
  'feb',
  'mar',
  'apr',
  'may',
  'jun',
  'jul',
  'aug',
  'sep',
  'oct',
  'nov',
  'dec',
] as const;

/** `Nov 2026`, `9 Nov 2026`, `Draft, Nov 2026`, `2026-11-09` or a YAML Date → `YYYY-MM-DD`; '' if unknown. */
export function normalizeDate(value: unknown): string {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value.toISOString().slice(0, 10);
  }
  if (typeof value !== 'string' && typeof value !== 'number') return '';
  const text = String(value).trim();
  const iso = text.match(/\b(\d{4})-(\d{2})-(\d{2})\b/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const named = text.match(/(?:\b(\d{1,2})\s+)?\b([a-z]{3})[a-z]*\.?\s+(\d{4})\b/i);
  if (named) {
    const month = MONTHS.indexOf(named[2].toLowerCase() as (typeof MONTHS)[number]);
    if (month >= 0) {
      const day = String(Number(named[1] ?? 1)).padStart(2, '0');
      return `${named[3]}-${String(month + 1).padStart(2, '0')}-${day}`;
    }
  }
  return '';
}

const str = (v: unknown): string | undefined =>
  typeof v === 'string' && v.trim() ? v.trim() : typeof v === 'number' ? String(v) : undefined;

const strList = (v: unknown): string[] =>
  (Array.isArray(v) ? v : typeof v === 'string' ? v.split(',') : [])
    .map((x) => str(x))
    .filter((x): x is string => !!x);

function splitFrontmatter(raw: string): { data: Record<string, unknown>; body: string } {
  const m = raw.replace(/^\uFEFF/, '').match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
  if (!m) return { data: {}, body: raw };
  let data: unknown;
  try {
    data = parseYaml(m[1]);
  } catch {
    data = {};
  }
  return {
    data: data && typeof data === 'object' ? (data as Record<string, unknown>) : {},
    body: raw.slice(m[0].length),
  };
}

/** `*Datum Compute · Istio 1.31.3 · captured 9–10 Nov 2026 · NLB run 10 Nov*` */
type MetaLine = { captured?: string; runNote?: string; product?: string; tags?: string[] };

/** `*Datum Compute · Istio 1.31.3 · captured 9–10 Nov 2026 · NLB run 10 Nov*`: product first,
 *  then tags, with the capture date and run note picked out by keyword. */
function parseMetaLine(line: string): MetaLine {
  const parts = line
    .split('·')
    .map((p) => p.trim())
    .filter(Boolean);
  const capturedPart = parts.find((p) => /^captured\b/i.test(p));
  const runPart = parts.find((p) => /\brun\b/i.test(p) && p !== capturedPart);
  const [product, ...tags] = parts.filter((p) => p !== capturedPart && p !== runPart);
  return {
    captured: capturedPart?.replace(/^captured\s+/i, '') || undefined,
    runNote: runPart || undefined,
    ...(product ? { product } : {}),
    ...(tags.length ? { tags } : {}),
  };
}

/** Drop the leading logo image and "captured …" meta line; the page header shows both. */
function stripLead(body: string): { body: string; meta: MetaLine } {
  let rest = body.replace(/^\s+/, '');
  const logo = rest.match(/^!\[[^\]]*\]\([^)]*\.svg[^)]*\)\s*\n/i);
  if (logo) rest = rest.slice(logo[0].length).replace(/^\s+/, '');
  const metaMatch = rest.match(/^\*([^*\n]*\bcaptured\b[^*\n]*)\*\s*\n/i);
  if (!metaMatch) return { body: logo ? rest : body, meta: {} };
  return {
    body: rest.slice(metaMatch[0].length).replace(/^\s+/, ''),
    meta: parseMetaLine(metaMatch[1]),
  };
}

function firstParagraph(body: string): string {
  for (const block of body.split(/\n\s*\n/)) {
    const text = block.trim();
    if (!text || /^(!\[|#|\*|_|>|<|```|\||-\s|\d+\.\s)/.test(text)) continue;
    return text
      .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
      .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/`([^`]*)`/g, '$1')
      .replace(/(\*\*|__|\*|_)(\S[^*_]*?)\1/g, '$2')
      .replace(/\s+/g, ' ')
      .trim();
  }
  return '';
}

export function toLabsPost(
  topic: string,
  raw: string,
  bases: AssetBases = shortsBases(topic)
): LabsPost {
  const { data, body: rawBody } = splitFrontmatter(raw);
  const absolute = absolutizeAssets(rawBody, bases);
  const { body, meta } = stripLead(absolute);

  // Only a heading that opens the body is the title (a `#` line in a code block is not), and it
  // is removed so the page header is the only h1.
  const trimmed = body.replace(/^\s+/, '');
  const lead = trimmed.match(/^#[ \t]+(.+?)[ \t#]*(?:\n|$)/);
  const heading = lead?.[1]?.trim();
  const content = lead ? trimmed.slice(lead[0].length).replace(/^\s+/, '') : body;
  const dateLabel =
    typeof data.date === 'string' ? data.date.trim() : normalizeDate(data.date) || undefined;
  const authorName = str(data.author);
  const product = str(data.product) ?? meta.product;
  const reference = str(data['reference file']) ?? str(data.reference);
  const preview = str(data.preview);

  return {
    slug: topic,
    title: str(data.title) ?? heading ?? topic,
    summary: str(data.summary) ?? str(data.description) ?? firstParagraph(body),
    date: normalizeDate(data.date),
    ...(dateLabel ? { dateLabel } : {}),
    ...(authorName
      ? { author: { name: authorName, assistedByPatch: data.assisted_by_patch === true } }
      : {}),
    products: product ? [toTerm(product)] : [],
    ecosystem: strList(data.ecosystem).map(toTerm),
    tags: strList(data.tags).length ? strList(data.tags) : (meta.tags ?? []),
    ...((str(data.captured) ?? meta.captured)
      ? { captured: str(data.captured) ?? meta.captured }
      : {}),
    ...((str(data.run_note) ?? meta.runNote)
      ? { runNote: str(data.run_note) ?? meta.runNote }
      : {}),
    featured: data.featured === true,
    preview: pickPreview(absolute, preview ? safeUrl(bases, preview, true) : undefined),
    ...(reference && safeUrl(bases, reference, false)
      ? { referenceUrl: safeUrl(bases, reference, false) }
      : {}),
    reference: { url: `${bases.raw}/short-${topic}-reference.md`, bases },
    sourceUrl: `${bases.blob}/${shortFileName(topic)}`,
    relatedDocs: (Array.isArray(data.related_docs) ? data.related_docs : []).flatMap((doc) => {
      const title = str(doc?.title);
      const url = str(doc?.url);
      const safe = url ? safeUrl(bases, url, false) : undefined;
      return title && safe ? [{ title, url: safe }] : [];
    }),
    markdown: content,
  };
}

export function filterLabsPosts(
  posts: readonly LabsPost[],
  filters: Pick<LabsQuery, 'product' | 'ecosystem' | 'q'>
): LabsPost[] {
  const q = filters.q?.trim().toLowerCase();
  return posts.filter((p) => {
    if (filters.product && !p.products.some((t) => t.slug === filters.product)) return false;
    if (filters.ecosystem && !p.ecosystem.some((e) => e.slug === filters.ecosystem)) return false;
    if (!q) return true;
    const haystack = [
      p.title,
      p.summary,
      p.author?.name ?? '',
      ...p.products.map((t) => t.name),
      ...p.ecosystem.map((e) => e.name),
      ...p.tags,
    ]
      .join(' ')
      .toLowerCase();
    return haystack.includes(q);
  });
}

/** Undated shorts sort last either way. */
export function sortLabsPosts(posts: readonly LabsPost[], sort: LabsSort): LabsPost[] {
  const dir = sort === 'oldest' ? 1 : -1;
  return [...posts].sort((a, b) => {
    if (!a.date || !b.date) return a.date ? -1 : b.date ? 1 : a.title.localeCompare(b.title);
    return a.date === b.date ? a.title.localeCompare(b.title) : a.date < b.date ? -dir : dir;
  });
}

function uniqueTerms(terms: LabsTerm[]): LabsTerm[] {
  const bySlug = new Map(terms.map((t) => [t.slug, t]));
  return [...bySlug.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export const productsOf = (posts: readonly LabsPost[]) =>
  uniqueTerms(posts.flatMap((p) => p.products));

export const ecosystemsOf = (posts: readonly LabsPost[]) =>
  uniqueTerms(posts.flatMap((p) => p.ecosystem));

const param = (params: URLSearchParams, key: string) =>
  params.get(key)?.trim().slice(0, 100) || undefined;

export function parseLabsQuery(params: URLSearchParams): LabsQuery {
  const per = Number(params.get('per'));
  const page = Number(params.get('page'));
  const sort = params.get('sort');
  const product = param(params, 'product');
  const ecosystem = param(params, 'ecosystem');
  const q = param(params, 'q');
  return {
    page: Number.isInteger(page) && page > 0 ? page : 1,
    perPage: (LABS_PER_PAGE_OPTIONS as readonly number[]).includes(per)
      ? per
      : DEFAULT_LABS_PER_PAGE,
    sort: (LABS_SORTS as readonly string[]).includes(sort ?? '') ? (sort as LabsSort) : 'newest',
    ...(product ? { product } : {}),
    ...(ecosystem ? { ecosystem } : {}),
    ...(q ? { q } : {}),
  };
}

/**
 * Path of the listing: the product, else the ecosystem, else plain `/labs`. When both are picked
 * the product owns the path and the ecosystem stays a parameter, so each view has one URL.
 */
export function labsBasePath(query: Pick<LabsQuery, 'product' | 'ecosystem'>): string {
  if (query.product) return `/labs/product/${encodeURIComponent(query.product)}`;
  if (query.ecosystem) return `/labs/ecosystem/${encodeURIComponent(query.ecosystem)}`;
  return '/labs';
}

/** Parameters that differ from the defaults and are not already in `labsBasePath`; no page. */
export function labsUrlParams(query: LabsQuery): Record<string, string> {
  return {
    ...(query.product && query.ecosystem ? { ecosystem: query.ecosystem } : {}),
    ...(query.q ? { q: query.q } : {}),
    ...(query.sort !== 'newest' ? { sort: query.sort } : {}),
    ...(query.perPage !== DEFAULT_LABS_PER_PAGE ? { per: String(query.perPage) } : {}),
  };
}

export function buildLabsUrl(query: LabsQuery): string {
  const params = new URLSearchParams(labsUrlParams(query));
  if (query.page > 1) params.set('page', String(query.page));
  const qs = params.toString();
  return qs ? `${labsBasePath(query)}?${qs}` : labsBasePath(query);
}

export interface LabsIndex {
  page: Page<LabsPost>;
  total: number;
  /** Slug of the post pinned first with the "Featured" band, if any. */
  featuredSlug?: string;
  products: LabsTerm[];
  ecosystems: LabsTerm[];
}

/**
 * The index a reader sees for `query`. The newest editor-flagged short is pinned first only in
 * the default view (no filter, no search, newest first); filtered views stay in plain order.
 */
export function buildLabsIndex(posts: readonly LabsPost[], query: LabsQuery): LabsIndex {
  const sorted = sortLabsPosts(filterLabsPosts(posts, query), query.sort);
  const isDefaultView = !query.product && !query.ecosystem && !query.q && query.sort === 'newest';
  const featured = isDefaultView ? sorted.find((p) => p.featured) : undefined;
  const ordered = featured ? [featured, ...sorted.filter((p) => p !== featured)] : sorted;
  return {
    page: paginate(ordered, query.page, query.perPage),
    total: ordered.length,
    ...(featured ? { featuredSlug: featured.slug } : {}),
    products: productsOf(posts),
    ecosystems: ecosystemsOf(posts),
  };
}

const shareTerm = (a: LabsTerm[], b: LabsTerm[]) => a.some((x) => b.some((y) => x.slug === y.slug));

/**
 * Up to `limit` other shorts: the publisher's picks first, then a shared product, then a shared
 * ecosystem, then newest.
 */
export function relatedLabsPosts(
  posts: readonly LabsPost[],
  current: LabsPost,
  limit = 3
): LabsPost[] {
  const picks = current.related ?? [];
  const score = (p: LabsPost) =>
    (picks.includes(p.slug) ? 4 + picks.length - picks.indexOf(p.slug) : 0) +
    (shareTerm(p.products, current.products) ? 2 : 0) +
    (shareTerm(p.ecosystem, current.ecosystem) ? 1 : 0);
  return sortLabsPosts(
    posts.filter((p) => p.slug !== current.slug),
    'newest'
  )
    .map((p, i) => ({ p, i, s: score(p) }))
    .sort((a, b) => b.s - a.s || a.i - b.i)
    .slice(0, limit)
    .map(({ p }) => p);
}

/** The post header status line: product, then the capture line, or the front-matter date. */
export function labsStatusParts(post: LabsPost): string[] {
  return [
    post.products[0]?.name,
    post.captured ? `captured ${post.captured}` : post.dateLabel,
    post.runNote,
  ].filter((part): part is string => !!part);
}

/** Whether the query narrows the list (product, ecosystem or search), not just sorts or pages it. */
export function hasLabsFilters(query: LabsQuery): boolean {
  return !!(query.product || query.ecosystem || query.q);
}
