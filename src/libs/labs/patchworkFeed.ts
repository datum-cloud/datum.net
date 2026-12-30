/**
 * Datum Labs posts published by datum-labs/patchwork. `labs.json` carries the metadata; each
 * item's markdown is read from `markdownUrl` for the body.
 *
 * The feed is outside input: the server only fetches from datum-labs on raw.githubusercontent.com,
 * other URLs must be http(s) or mailto, and an item that fails these checks is skipped.
 */
import { normalizeDate, safeUrl, toLabsPost } from './labsIndex.ts';
import type { AssetBases, LabsPost, LabsTerm } from './labsIndex.ts';

export const PATCHWORK_FEED_URL = 'https://datum-labs.github.io/patchwork/labs.json';
const RAW_ORG = 'https://raw.githubusercontent.com/datum-labs/';
const FETCH_TIMEOUT_MS = 8000;
const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;

export type FetchText = (url: string) => Promise<string>;

const fetchText: FetchText = async (url) => {
  const res = await fetch(url, {
    headers: { 'User-Agent': 'datum-net-labs' },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`${url} ${res.status}`);
  return res.text();
};

type Json = Record<string, unknown>;

const obj = (v: unknown): Json => (v && typeof v === 'object' ? (v as Json) : {});
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown): string | undefined =>
  typeof v === 'string' && v.trim() ? v.trim() : undefined;

/** `url` normalised (so `..` cannot escape), or undefined unless it is in the datum-labs org. */
function orgRawUrl(value: unknown): string | undefined {
  const url = str(value);
  if (!url || !URL.canParse(url)) return undefined;
  const { href } = new URL(url);
  return href.startsWith(RAW_ORG) ? href : undefined;
}

/** raw.githubusercontent.com/org/repo/ref/dir/ → the raw folder and its GitHub file view. */
function basesOf(assetBase: string): AssetBases | undefined {
  const m = assetBase.replace(/\/+$/, '').match(/^(.*\/datum-labs\/([^/]+))\/([^/]+)\/(.+)$/);
  if (!m) return undefined;
  const [, repoRaw, repo, ref, dir] = m;
  return {
    raw: `${repoRaw}/${ref}/${dir}`,
    blob: `https://github.com/datum-labs/${repo}/blob/${ref}/${dir}`,
  };
}

const terms = (value: unknown): LabsTerm[] =>
  list(value).flatMap((entry) => {
    const slug = str(obj(entry).slug);
    const name = str(obj(entry).label);
    return slug && SLUG.test(slug) && name ? [{ slug, name }] : [];
  });

/** `2026-12` (the feed's month precision) or a full date → `YYYY-MM-DD`; '' if unknown. */
function sortDate(value: unknown): string {
  const text = str(value) ?? '';
  return normalizeDate(/^\d{4}-\d{2}$/.test(text) ? `${text}-01` : text);
}

/** One feed item plus its markdown → post. Feed fields win over the file's front matter. */
export function toPatchworkPost(item: Json, markdown: string, bases: AssetBases): LabsPost {
  const slug = String(item.slug);
  const post = toLabsPost(slug, markdown, bases);
  const url = (value: unknown, asImage = false) => {
    const text = str(value);
    return text ? safeUrl(bases, text, asImage) : undefined;
  };

  const byline = obj(item.byline);
  const author = str(byline.name);
  const avatarUrl = url(byline.avatar, true);
  const category = terms([item.category]);
  const products = [...category, ...terms(item.products)];
  const ecosystem = terms(item.ecosystem);
  const tags = list(item.tags).flatMap((tag) => str(tag) ?? []);
  const date = sortDate(item.sortDate);
  const preview = url(obj(item.thumbnail).src, true);
  const referenceUrl = url(item.referenceUrl);
  const referenceMarkdownUrl = orgRawUrl(item.referenceMarkdownUrl);
  const relatedDocs = list(item.relatedDocs).flatMap((doc) => {
    const title = str(obj(doc).title);
    const href = url(obj(doc).url);
    return title && href ? [{ title, url: href }] : [];
  });

  return {
    ...post,
    title: str(item.title) ?? post.title,
    summary: str(item.summary) ?? post.summary,
    ...(date ? { date } : {}),
    ...(str(item.date) ? { dateLabel: str(item.date) } : {}),
    ...(author
      ? {
          author: {
            name: author,
            assistedByPatch: str(byline.assistedBy) === 'Patch',
            ...(avatarUrl ? { avatarUrl } : {}),
          },
        }
      : {}),
    products: products.length
      ? [...new Map(products.map((t) => [t.slug, t])).values()]
      : post.products,
    ecosystem: ecosystem.length ? ecosystem : post.ecosystem,
    tags: tags.length ? tags : post.tags,
    featured: item.featured === true,
    ...(preview ? { preview } : {}),
    ...(referenceUrl ? { referenceUrl } : {}),
    ...(referenceMarkdownUrl ? { reference: { url: referenceMarkdownUrl, bases } } : {}),
    sourceUrl: url(item.editUrl) ?? post.sourceUrl,
    ...(relatedDocs.length ? { relatedDocs } : {}),
    related: list(item.related).flatMap((s) => str(s) ?? []),
  };
}

export async function loadPatchworkPosts(read: FetchText = fetchText): Promise<LabsPost[]> {
  const feed = obj(JSON.parse(await read(PATCHWORK_FEED_URL)));
  if (!Array.isArray(feed.items)) throw new Error('labs.json has no items');

  const posts = await Promise.all(
    feed.items.map(async (entry) => {
      const item = obj(entry);
      const slug = str(item.slug);
      const markdownUrl = orgRawUrl(item.markdownUrl);
      const assetBase = orgRawUrl(item.assetBase);
      const bases = assetBase ? basesOf(assetBase) : undefined;
      if (!slug || !SLUG.test(slug) || !markdownUrl || !bases) {
        console.warn('[labs] Skipped a patchwork item with a bad slug or URL:', slug);
        return [];
      }
      return [toPatchworkPost(item, await read(markdownUrl), bases)];
    })
  );
  return posts.flat();
}
