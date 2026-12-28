// Reads posts, releases and changelog entries from the feedback service
// (feedback.miloapis.com) and shapes them for the Roadmap, Releases, Changelog and
// Feedback pages. See milo-os/feedback docs/website.md for the API contract.
// No I/O and no local imports here, so node --test can load this file directly;
// the API calls live in feedbackServiceApi.ts.

export type PostState =
  'none' | 'backlog' | 'planning' | 'on-deck' | 'in-progress' | 'shipped' | 'closed';

const POST_STATES: readonly PostState[] = [
  'none',
  'backlog',
  'planning',
  'on-deck',
  'in-progress',
  'shipped',
  'closed',
];

/** The org whose posts the website shows. Staging also syncs a sandbox org used for tests. */
export const FEEDBACK_ORG = 'datum-cloud';
const ORG_LABEL = 'feedback.miloapis.com/org';

// ---- API shapes (only the fields the website reads) ----

interface ApiMetadata {
  name?: string;
  labels?: Record<string, string>;
}

interface ApiGithub {
  url?: string;
  createdAt?: string;
}

export interface ApiPost {
  metadata?: ApiMetadata;
  status?: {
    title?: string;
    summary?: string;
    bodyHTML?: string;
    categories?: string[];
    state?: string;
    votes?: { total?: number; trendingScore?: number };
    github?: ApiGithub;
    mergedInto?: string;
  };
}

export interface ApiRelease {
  metadata?: ApiMetadata;
  status?: {
    title?: string;
    codename?: string;
    version?: string;
    descriptionHTML?: string;
    dueOn?: string;
    shipped?: boolean;
    posts?: string[];
    github?: ApiGithub;
  };
}

export interface ApiChangelogEntry {
  metadata?: ApiMetadata;
  status?: {
    title?: string;
    bodyHTML?: string;
    publishedAt?: string;
    posts?: string[];
    github?: ApiGithub;
  };
}

export interface ListPage<T> {
  items?: T[];
  metadata?: { continue?: string };
}

// ---- What the pages use ----

export interface FeedbackPost {
  /** `<org>.<repo>.<issue number>`; stable, used in vote URLs. */
  name: string;
  title: string;
  /** Plain text, for the line under the title in lists. */
  summary: string;
  /** Sanitised by the service against an allow-list. */
  bodyHTML: string;
  categories: string[];
  state: PostState;
  votes: number;
  trendingScore: number;
  githubUrl: string;
  createdAt: string;
  mergedInto?: string;
}

export interface FeedbackRelease {
  name: string;
  /** Codename, or the milestone title when there is none. */
  displayName: string;
  codename?: string;
  title: string;
  version?: string;
  /** YYYY-MM-DD */
  dueOn: string;
  shipped: boolean;
  posts: string[];
  descriptionHTML: string;
  githubUrl: string;
}

export interface FeedbackChangelogEntry {
  name: string;
  title: string;
  publishedAt: string;
  bodyHTML: string;
  githubUrl: string;
  posts: string[];
}

export interface FeedbackData {
  posts: FeedbackPost[];
  releases: FeedbackRelease[];
  changelog: FeedbackChangelogEntry[];
  /** 'empty' when the service has never been read successfully. */
  source: 'api' | 'empty';
}

export const EMPTY_FEEDBACK_DATA: FeedbackData = Object.freeze({
  posts: [],
  releases: [],
  changelog: [],
  source: 'empty',
}) as FeedbackData;

// ---- Listing ----

/** A list that keeps answering with `continue` is cut off here rather than looping forever. */
const MAX_PAGES = 50;

/**
 * Read every page of a list: ask again with `continue` while the answer carries one.
 * `fetchPage` gets undefined for the first page.
 */
export async function listAll<T>(
  fetchPage: (continueToken: string | undefined) => Promise<ListPage<T>>
): Promise<T[]> {
  const items: T[] = [];
  let continueToken: string | undefined;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const body = await fetchPage(continueToken);
    if (!Array.isArray(body.items)) throw new Error('the list answer has no items');
    items.push(...body.items);
    continueToken = body.metadata?.continue || undefined;
    if (!continueToken) return items;
  }
  throw new Error(`the list did not end after ${MAX_PAGES} pages`);
}

// ---- Mapping ----

const inOrg = (metadata: ApiMetadata | undefined, org: string): boolean =>
  metadata?.labels?.[ORG_LABEL] === org;

const toPostState = (value: string | undefined): PostState =>
  POST_STATES.includes(value as PostState) ? (value as PostState) : 'none';

const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];

/** Null when the post lacks a name or title, so one bad record doesn't break a page. */
export function toPost(api: ApiPost): FeedbackPost | null {
  const name = api.metadata?.name;
  const status = api.status;
  if (!name || !status?.title) return null;
  return {
    name,
    title: status.title,
    summary: status.summary ?? '',
    bodyHTML: status.bodyHTML ?? '',
    categories: strings(status.categories),
    state: toPostState(status.state),
    votes: status.votes?.total ?? 0,
    trendingScore: status.votes?.trendingScore ?? 0,
    githubUrl: status.github?.url ?? '',
    createdAt: status.github?.createdAt ?? '',
    ...(status.mergedInto ? { mergedInto: status.mergedInto } : {}),
  };
}

export function toRelease(api: ApiRelease): FeedbackRelease | null {
  const name = api.metadata?.name;
  const status = api.status;
  if (!name || !status?.title || !status.dueOn) return null;
  return {
    name,
    displayName: status.codename || status.title,
    ...(status.codename ? { codename: status.codename } : {}),
    title: status.title,
    ...(status.version ? { version: status.version } : {}),
    dueOn: status.dueOn,
    shipped: status.shipped === true,
    posts: strings(status.posts),
    descriptionHTML: status.descriptionHTML ?? '',
    githubUrl: status.github?.url ?? '',
  };
}

export function toChangelogEntry(api: ApiChangelogEntry): FeedbackChangelogEntry | null {
  const name = api.metadata?.name;
  const status = api.status;
  if (!name || !status?.title || !status.publishedAt) return null;
  return {
    name,
    title: status.title,
    publishedAt: status.publishedAt,
    bodyHTML: status.bodyHTML ?? '',
    githubUrl: status.github?.url ?? '',
    posts: strings(status.posts),
  };
}

const present = <T>(value: T | null): value is T => value !== null;

export interface ApiLists {
  posts: ApiPost[];
  releases: ApiRelease[];
  changelog: ApiChangelogEntry[];
}

/** Keep only `org`'s records and map them; records missing required fields are dropped. */
export function buildFeedbackData(lists: ApiLists, org: string = FEEDBACK_ORG): FeedbackData {
  return {
    posts: lists.posts
      .filter((p) => inOrg(p.metadata, org))
      .map(toPost)
      .filter(present),
    releases: lists.releases
      .filter((r) => inOrg(r.metadata, org))
      .map(toRelease)
      .filter(present),
    changelog: lists.changelog
      .filter((c) => inOrg(c.metadata, org))
      .map(toChangelogEntry)
      .filter(present),
    source: 'api',
  };
}

// ---- Sorting ----

export type PostSort = 'top' | 'newest' | 'trending';

const byNewest = (a: FeedbackPost, b: FeedbackPost): number =>
  b.createdAt.localeCompare(a.createdAt);

const POST_COMPARATORS: Record<PostSort, (a: FeedbackPost, b: FeedbackPost) => number> = {
  top: (a, b) => b.votes - a.votes || byNewest(a, b),
  newest: byNewest,
  trending: (a, b) => b.trendingScore - a.trendingScore || byNewest(a, b),
};

/** A sorted copy; the input is left as is. Ties go to the newer post. */
export function sortPosts(posts: readonly FeedbackPost[], sort: PostSort): FeedbackPost[] {
  return [...posts].sort(POST_COMPARATORS[sort]);
}

// ---- Cache ----

interface SourceOptions {
  /** Reads the service. Throws when it cannot. */
  load: () => Promise<FeedbackData>;
  ttlMs: number;
  /** How long a failed read is reused before the service is tried again. */
  retryMs: number;
  /** A load that has not finished by then counts as failed, so no page view hangs. */
  timeoutMs: number;
  now?: () => number;
  log?: (message: string) => void;
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`no answer within ${ms} ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/**
 * Return a function that resolves to the feedback data, reusing a read for ttlMs.
 * When the service fails, the last good read is served (or empty data when there is
 * none) and the service is tried again after retryMs. Concurrent callers share one load.
 */
export function createFeedbackSource({
  load,
  ttlMs,
  retryMs,
  timeoutMs,
  now = Date.now,
  log = console.warn,
}: SourceOptions): () => Promise<FeedbackData> {
  let cached: { data: FeedbackData; expiresAt: number } | undefined;
  let lastGood: FeedbackData | undefined;
  let pending: Promise<FeedbackData> | undefined;

  const refresh = async (): Promise<FeedbackData> => {
    try {
      const data = await withTimeout(load(), timeoutMs);
      lastGood = data;
      cached = { data, expiresAt: now() + ttlMs };
      return data;
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      const data = lastGood ?? EMPTY_FEEDBACK_DATA;
      const using = lastGood ? 'the last good read' : 'empty data';
      log(`[feedbackService] Using ${using}, the service could not be read: ${reason}`);
      cached = { data, expiresAt: now() + retryMs };
      return data;
    }
  };

  return () => {
    if (cached && now() < cached.expiresAt) return Promise.resolve(cached.data);
    pending ??= refresh().finally(() => {
      pending = undefined;
    });
    return pending;
  };
}
