// Filtering, sorting, search and paging for the Feedback page's post list. Every view is
// a plain URL (?status=&category=&sort=&q=&page=), so it is shareable and works without
// JS. No alias imports, so node --test can load this file directly.
import { sortPosts, type FeedbackPost, type PostSort, type PostState } from './feedbackService.ts';

/** The status filter offers these; shipped and closed posts can't be voted for. */
export const FEEDBACK_STATUSES: readonly { value: PostState; label: string }[] = [
  { value: 'none', label: 'None' },
  { value: 'backlog', label: 'Backlog' },
  { value: 'planning', label: 'Planning' },
  { value: 'on-deck', label: 'On deck' },
  { value: 'in-progress', label: 'In progress' },
];

/** The service's categories (docs/website.md), in the design's order. */
export const FEEDBACK_CATEGORIES: readonly { value: string; label: string }[] = [
  { value: 'deliver', label: 'Deliver' },
  { value: 'build', label: 'Build' },
  { value: 'connect', label: 'Connect' },
  { value: 'platform', label: 'Platform' },
  { value: 'infrastructure', label: 'Infrastructure' },
  { value: 'experience', label: 'Experience' },
];

export const FEEDBACK_SORTS: readonly { value: PostSort; label: string }[] = [
  { value: 'trending', label: 'Trending' },
  { value: 'top', label: 'Most upvotes' },
  { value: 'newest', label: 'Newest' },
];

export const DEFAULT_SORT: PostSort = 'trending';
export const FEEDBACK_PAGE_SIZE = 20;
const MAX_QUERY_LENGTH = 100;

export interface FeedbackQuery {
  sort: PostSort;
  status?: PostState;
  category?: string;
  q?: string;
  /** How many pages of results are shown; "Show more" adds one. */
  page: number;
}

const VOTABLE = new Set<PostState>(FEEDBACK_STATUSES.map((s) => s.value));

/** Unknown values fall back to the defaults, so a bad URL shows the normal list. */
export function parseFeedbackQuery(params: URLSearchParams): FeedbackQuery {
  const sort = FEEDBACK_SORTS.find((s) => s.value === params.get('sort'))?.value ?? DEFAULT_SORT;
  const status = FEEDBACK_STATUSES.find((s) => s.value === params.get('status'))?.value;
  const category = FEEDBACK_CATEGORIES.find((c) => c.value === params.get('category'))?.value;
  const q = params.get('q')?.trim().slice(0, MAX_QUERY_LENGTH) || undefined;
  const page = Number(params.get('page'));
  return {
    sort,
    page: Number.isInteger(page) && page > 1 ? page : 1,
    ...(status ? { status } : {}),
    ...(category ? { category } : {}),
    ...(q ? { q } : {}),
  };
}

/** Only non-default params, so the plain list stays at the bare path. */
export function buildFeedbackUrl(base: string, query: FeedbackQuery): string {
  const params = new URLSearchParams();
  if (query.status) params.set('status', query.status);
  if (query.category) params.set('category', query.category);
  if (query.sort !== DEFAULT_SORT) params.set('sort', query.sort);
  if (query.q) params.set('q', query.q);
  if (query.page > 1) params.set('page', String(query.page));
  const qs = params.toString();
  return qs ? `${base}?${qs}` : base;
}

/** Case-insensitive match on title, summary and categories (the service has no search yet). */
export function matchesQuery(post: FeedbackPost, q: string): boolean {
  const needle = q.trim().toLowerCase();
  if (!needle) return true;
  return [post.title, post.summary, ...post.categories].join(' ').toLowerCase().includes(needle);
}

export interface FeedbackListPage {
  posts: FeedbackPost[];
  /** Posts that match, before paging. */
  total: number;
  hasMore: boolean;
}

/** The posts a query shows: votable ones only, filtered, sorted, first `page` pages. */
export function selectFeedbackPosts(
  posts: readonly FeedbackPost[],
  query: FeedbackQuery
): FeedbackListPage {
  const matching = posts.filter(
    (post) =>
      VOTABLE.has(post.state) &&
      (!query.status || post.state === query.status) &&
      (!query.category || post.categories.includes(query.category)) &&
      (!query.q || matchesQuery(post, query.q))
  );
  const shown = query.page * FEEDBACK_PAGE_SIZE;
  return {
    posts: sortPosts(matching, query.sort).slice(0, shown),
    total: matching.length,
    hasMore: matching.length > shown,
  };
}

// Words too common to say two posts are about the same thing.
const STOP_WORDS = new Set(
  'the and for with that this have from when what not but can are was you our its into your would could should there about just like need want also make some more than then them they been will does only very'.split(
    ' '
  )
);

export const SIMILAR_LIMIT = 10;

/** Distinct words of three or more letters, without common ones. */
export function keywordsOf(text: string): string[] {
  const words = text.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? [];
  return [...new Set(words)].filter((word) => !STOP_WORDS.has(word));
}

/**
 * Votable posts that share words with what the visitor is typing, so they can upvote one
 * instead of sending a duplicate. A word in the title counts double; ties go to the post
 * with more votes. Word matching only: the service's search isn't open to the website yet.
 */
export function similarPosts(
  posts: readonly FeedbackPost[],
  text: string,
  limit: number = SIMILAR_LIMIT
): FeedbackPost[] {
  const words = keywordsOf(text);
  if (words.length === 0) return [];
  return posts
    .flatMap((post) => {
      if (!VOTABLE.has(post.state)) return [];
      const title = post.title.toLowerCase();
      const rest = [post.summary, ...post.categories].join(' ').toLowerCase();
      const score = words.reduce(
        (sum, word) => sum + (title.includes(word) ? 2 : rest.includes(word) ? 1 : 0),
        0
      );
      return score > 0 ? [{ post, score }] : [];
    })
    .sort((a, b) => b.score - a.score || b.post.votes - a.post.votes)
    .slice(0, limit)
    .map(({ post }) => post);
}
