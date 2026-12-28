// The Roadmap, Releases, Changelog and Feedback pages are built from one cached read of
// the feedback service. These tests pin down what a visitor would notice if it broke:
// lists cut short after the first page, sandbox test posts on the public site, one bad
// record taking a page down, the wrong post at the top of a sort, and a page that hangs
// or goes blank when the service has a bad minute.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildFeedbackData,
  createFeedbackSource,
  EMPTY_FEEDBACK_DATA,
  listAll,
  sortPosts,
  toPost,
  toRelease,
  type ApiPost,
  type ApiRelease,
  type FeedbackData,
  type FeedbackPost,
} from '../src/libs/feedbackService.ts';

const ORG_LABEL = 'feedback.miloapis.com/org';
const quiet = () => {};

function apiPost(name: string, org = 'datum-cloud', status: ApiPost['status'] = {}): ApiPost {
  return {
    metadata: { name, labels: { [ORG_LABEL]: org } },
    status: { title: `Title of ${name}`, ...status },
  };
}

function post(name: string, overrides: Partial<FeedbackPost> = {}): FeedbackPost {
  return {
    name,
    title: name,
    summary: '',
    bodyHTML: '',
    categories: [],
    state: 'planning',
    votes: 0,
    trendingScore: 0,
    githubUrl: '',
    createdAt: '2026-01-01T00:00:00Z',
    ...overrides,
  };
}

// ---- listAll ----

test('listAll follows continue until the last page, so lists past 500 are complete', async () => {
  const pages: Record<string, { items: number[]; metadata?: { continue?: string } }> = {
    first: { items: [1, 2], metadata: { continue: 'a' } },
    a: { items: [3], metadata: { continue: 'b' } },
    b: { items: [4], metadata: { continue: '' } },
  };
  const asked: (string | undefined)[] = [];
  const items = await listAll<number>(async (token) => {
    asked.push(token);
    return pages[token ?? 'first'];
  });
  assert.deepEqual(items, [1, 2, 3, 4]);
  assert.deepEqual(asked, [undefined, 'a', 'b']);
});

test('listAll gives up on a list that never ends instead of hanging the page', async () => {
  await assert.rejects(
    listAll<number>(async () => ({ items: [1], metadata: { continue: 'again' } })),
    /did not end/
  );
});

test('listAll rejects an answer with no items list, so a bad answer is not read as "no posts"', async () => {
  await assert.rejects(
    listAll<number>(async () => ({}) as never),
    /no items/
  );
});

// ---- mapping ----

test('posts from the sandbox org never reach the public pages', () => {
  const data = buildFeedbackData({
    posts: [
      apiPost('datum-cloud.enhancements.1'),
      apiPost('sandbox.repo.2', 'datum-feedback-sandbox'),
    ],
    releases: [],
    changelog: [],
  });
  assert.deepEqual(
    data.posts.map((p) => p.name),
    ['datum-cloud.enhancements.1']
  );
});

test('a post without a title is dropped rather than rendered blank or breaking the page', () => {
  const broken: ApiPost = {
    metadata: { name: 'x', labels: { [ORG_LABEL]: 'datum-cloud' } },
    status: {},
  };
  const data = buildFeedbackData({
    posts: [broken, apiPost('datum-cloud.enhancements.1')],
    releases: [],
    changelog: [],
  });
  assert.equal(data.posts.length, 1);
  assert.equal(data.source, 'api');
});

test('an unknown state becomes "none", so it lands on no roadmap column', () => {
  assert.equal(toPost(apiPost('p', 'datum-cloud', { state: 'someday' }))?.state, 'none');
  assert.equal(toPost(apiPost('p', 'datum-cloud', { state: 'on-deck' }))?.state, 'on-deck');
});

test('a post reads its vote count, link and categories from status', () => {
  const mapped = toPost(
    apiPost('datum-cloud.enhancements.912', 'datum-cloud', {
      title: 'Bare Metal Infrastructure service',
      categories: ['build', 7 as unknown as string],
      votes: { total: 9, trendingScore: 2.5 },
      github: {
        url: 'https://github.com/datum-cloud/enhancements/issues/912',
        createdAt: '2026-10-01T19:44:52Z',
      },
      mergedInto: 'datum-cloud.enhancements.1',
    })
  );
  assert.equal(mapped?.votes, 9);
  assert.equal(mapped?.trendingScore, 2.5);
  assert.deepEqual(mapped?.categories, ['build'], 'non-string categories are ignored');
  assert.equal(mapped?.githubUrl, 'https://github.com/datum-cloud/enhancements/issues/912');
  assert.equal(mapped?.mergedInto, 'datum-cloud.enhancements.1');
});

test('a release is named by its codename, or by the milestone title when it has none', () => {
  const release = (status: ApiRelease['status']): ApiRelease => ({
    metadata: { name: 'datum-cloud.enhancements.11' },
    status: { title: 'July 2026 - "Kwolek"', dueOn: '2026-07-31', ...status },
  });
  assert.equal(toRelease(release({ codename: 'Kwolek' }))?.displayName, 'Kwolek');
  assert.equal(toRelease(release({}))?.displayName, 'July 2026 - "Kwolek"');
  assert.equal(toRelease(release({ shipped: true }))?.shipped, true);
  assert.equal(toRelease(release({}))?.shipped, false, 'a missing flag is upcoming, not shipped');
  assert.equal(toRelease(release({ dueOn: '' })), null, 'without a month it cannot be placed');
});

// ---- sorting ----

test('each sort puts a different post first, so the dropdown choice is honoured', () => {
  const posts = [
    post('most-votes', { votes: 10, trendingScore: 1, createdAt: '2026-01-01T00:00:00Z' }),
    post('trending', { votes: 3, trendingScore: 5, createdAt: '2026-02-01T00:00:00Z' }),
    post('newest', { votes: 0, trendingScore: 0, createdAt: '2026-12-01T00:00:00Z' }),
  ];
  assert.equal(sortPosts(posts, 'top')[0].name, 'most-votes');
  assert.equal(sortPosts(posts, 'trending')[0].name, 'trending');
  assert.equal(sortPosts(posts, 'newest')[0].name, 'newest');
});

test('sortPosts breaks a tie by recency and leaves the cached list untouched', () => {
  const posts = [
    post('older', { votes: 2, createdAt: '2026-01-01T00:00:00Z' }),
    post('newer', { votes: 2, createdAt: '2026-06-01T00:00:00Z' }),
  ];
  assert.deepEqual(
    sortPosts(posts, 'top').map((p) => p.name),
    ['newer', 'older']
  );
  assert.deepEqual(
    posts.map((p) => p.name),
    ['older', 'newer'],
    'the shared cache must not be reordered by one page view'
  );
});

// ---- cache ----

const DATA: FeedbackData = { posts: [post('a')], releases: [], changelog: [], source: 'api' };
const TIMES = { ttlMs: 1000, retryMs: 100, timeoutMs: 50 };

test('reads are reused for the TTL and concurrent page views share one load', async () => {
  let loads = 0;
  let now = 0;
  const get = createFeedbackSource({
    load: async () => {
      loads += 1;
      return DATA;
    },
    ...TIMES,
    now: () => now,
    log: quiet,
  });
  await Promise.all([get(), get()]);
  assert.equal(loads, 1);
  now = 999;
  await get();
  assert.equal(loads, 1);
  now = 1000;
  await get();
  assert.equal(loads, 2);
});

test('when the service fails, the last good read is served instead of an empty page', async () => {
  let fail = false;
  let now = 0;
  const get = createFeedbackSource({
    load: async () => {
      if (fail) throw new Error('503');
      return DATA;
    },
    ...TIMES,
    now: () => now,
    log: quiet,
  });
  assert.equal(await get(), DATA);
  fail = true;
  now = 2000;
  assert.equal(await get(), DATA);
});

test('with no good read yet, a failure serves empty data and retries soon, not every view', async () => {
  let loads = 0;
  let now = 0;
  const logged: string[] = [];
  const get = createFeedbackSource({
    load: async () => {
      loads += 1;
      throw new Error('403');
    },
    ...TIMES,
    now: () => now,
    log: (m) => logged.push(m),
  });
  assert.equal(await get(), EMPTY_FEEDBACK_DATA);
  await get();
  assert.equal(loads, 1, 'a missing permission must not cost a round trip on every view');
  now = 100;
  await get();
  assert.equal(loads, 2);
  assert.match(logged[0], /403/, 'the failure is logged, not swallowed');
});

test('a slow service counts as failed, so no page view hangs on it', async () => {
  const get = createFeedbackSource({
    load: () => new Promise(() => {}),
    ...TIMES,
    log: quiet,
  });
  assert.equal(await get(), EMPTY_FEEDBACK_DATA);
});
