// The Feedback page lists what people asked for so they can vote instead of filing a
// duplicate. These tests pin down that a filter or search shows only matching posts,
// that finished posts (which can't be voted for) never appear, that a tampered URL falls
// back to the normal list, and that a shared URL rebuilds the same view.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildFeedbackUrl,
  FEEDBACK_PAGE_SIZE,
  parseFeedbackQuery,
  selectFeedbackPosts,
  type FeedbackQuery,
} from '../src/libs/feedbackIndex.ts';
import type { FeedbackPost } from '../src/libs/feedbackService.ts';

function post(name: string, overrides: Partial<FeedbackPost> = {}): FeedbackPost {
  return {
    name,
    title: `Title ${name}`,
    summary: '',
    bodyHTML: '',
    categories: [],
    state: 'backlog',
    votes: 0,
    trendingScore: 0,
    githubUrl: '',
    createdAt: '2026-01-01T00:00:00Z',
    ...overrides,
  };
}

const q = (overrides: Partial<FeedbackQuery> = {}): FeedbackQuery => ({
  sort: 'trending',
  page: 1,
  ...overrides,
});

test('shipped and closed posts are not listed, since they can no longer be voted for', () => {
  const { posts } = selectFeedbackPosts(
    [post('a'), post('b', { state: 'shipped' }), post('c', { state: 'closed' })],
    q()
  );
  assert.deepEqual(
    posts.map((p) => p.name),
    ['a']
  );
});

test('status and category filters combine', () => {
  const all = [
    post('build-planning', { state: 'planning', categories: ['build'] }),
    post('build-backlog', { state: 'backlog', categories: ['build'] }),
    post('connect-planning', { state: 'planning', categories: ['connect'] }),
  ];
  const { posts } = selectFeedbackPosts(all, q({ status: 'planning', category: 'build' }));
  assert.deepEqual(
    posts.map((p) => p.name),
    ['build-planning']
  );
});

test('search matches title, summary or category, ignoring case', () => {
  const all = [
    post('t', { title: 'Bare Metal service' }),
    post('s', { summary: 'needs bare metal too' }),
    post('c', { categories: ['infrastructure'] }),
    post('none', { title: 'DNS' }),
  ];
  assert.deepEqual(
    selectFeedbackPosts(all, q({ q: 'BARE METAL' }))
      .posts.map((p) => p.name)
      .sort(),
    ['s', 't']
  );
  assert.deepEqual(
    selectFeedbackPosts(all, q({ q: 'infra' })).posts.map((p) => p.name),
    ['c']
  );
});

test('"Show more" grows the list a page at a time and says when there is nothing left', () => {
  const all = Array.from({ length: FEEDBACK_PAGE_SIZE + 5 }, (_, i) => post(`p${i}`));
  const first = selectFeedbackPosts(all, q());
  assert.equal(first.posts.length, FEEDBACK_PAGE_SIZE);
  assert.equal(first.total, FEEDBACK_PAGE_SIZE + 5);
  assert.equal(first.hasMore, true);
  const second = selectFeedbackPosts(all, q({ page: 2 }));
  assert.equal(second.posts.length, FEEDBACK_PAGE_SIZE + 5);
  assert.equal(second.hasMore, false);
});

test('a tampered URL falls back to the default list instead of an error or empty page', () => {
  const parsed = parseFeedbackQuery(
    new URLSearchParams('sort=evil&status=shipped&category=<script>&page=-3&q=%20%20')
  );
  assert.deepEqual(parsed, { sort: 'trending', page: 1 });
});

test('a shared URL rebuilds the same view, and the default view has a bare URL', () => {
  const query: FeedbackQuery = {
    sort: 'newest',
    status: 'on-deck',
    category: 'build',
    q: 'metal',
    page: 2,
  };
  const url = buildFeedbackUrl('/feedback', query);
  assert.deepEqual(parseFeedbackQuery(new URL(url, 'https://x.test').searchParams), query);
  assert.equal(buildFeedbackUrl('/feedback', q()), '/feedback');
});

test('a long search is cut to 100 characters', () => {
  const parsed = parseFeedbackQuery(new URLSearchParams(`q=${'a'.repeat(500)}`));
  assert.equal(parsed.q?.length, 100);
});
