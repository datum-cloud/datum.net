/**
 * The technical reference that goes with a short (/labs/<slug>/reference). Read when someone
 * opens it, then kept in memory for an hour; a failed refresh serves the last copy.
 */
import { toLabsPost } from './labsIndex.ts';
import type { LabsPost } from './labsIndex.ts';

const TTL_MS = 60 * 60 * 1000;
const FETCH_TIMEOUT_MS = 8000;

/** The markdown, or null when there is no such file. Throws when it cannot be read. */
export type ReadReference = (url: string) => Promise<string | null>;

const readUrl: ReadReference = async (url) => {
  const res = await fetch(url, {
    headers: { 'User-Agent': 'datum-net-labs' },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`${url} ${res.status}`);
  return res.text();
};

const cache = new Map<string, { at: number; raw: string | null }>();

/** `post`'s reference in the shape of a post (title, markdown with links resolved), or null. */
export async function loadReference(
  post: LabsPost,
  read: ReadReference = readUrl
): Promise<LabsPost | null> {
  if (!post.reference) return null;
  const { url, bases } = post.reference;

  let entry = cache.get(url);
  if (!entry || Date.now() - entry.at > TTL_MS) {
    try {
      entry = { at: Date.now(), raw: await read(url) };
      cache.set(url, entry);
    } catch (error) {
      if (!entry) throw error;
      console.error('[labs] Serving the cached reference:', error);
    }
  }
  return entry.raw === null ? null : toLabsPost(post.slug, entry.raw, bases);
}
