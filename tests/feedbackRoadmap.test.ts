// The Roadmap shows what is being worked on. Read from the feedback service, it must show
// only posts in the three roadmap states, in the right column, with the most wanted on
// top, and each card must open its own post, even when two repos share an issue number.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isPostName, issueNumberOf, toRoadmapItems } from '../src/libs/feedbackRoadmap.ts';
import type { FeedbackPost, PostState } from '../src/libs/feedbackService.ts';

function post(name: string, state: PostState, overrides: Partial<FeedbackPost> = {}): FeedbackPost {
  return {
    name,
    title: `Title of ${name}`,
    summary: `Summary of ${name}`,
    bodyHTML: '<p>body</p>',
    categories: [],
    state,
    votes: 0,
    trendingScore: 0,
    githubUrl: `https://github.com/${name}`,
    createdAt: '2026-01-01T00:00:00Z',
    ...overrides,
  };
}

test('only planning, on-deck and in-progress posts reach the roadmap, each in its column', () => {
  const items = toRoadmapItems([
    post('datum-cloud.enhancements.1', 'planning'),
    post('datum-cloud.enhancements.2', 'on-deck'),
    post('datum-cloud.enhancements.3', 'in-progress'),
    post('datum-cloud.enhancements.4', 'backlog'),
    post('datum-cloud.enhancements.5', 'shipped'),
    post('datum-cloud.enhancements.6', 'closed'),
    post('datum-cloud.enhancements.7', 'none'),
  ]);
  assert.deepEqual(
    items.map((item) => [item.number, item.status]),
    [
      [1, 'Planning'],
      [2, 'On Deck'],
      [3, 'In progress'],
    ]
  );
});

test('cards keep the order the GitHub roadmap has, by issue number, however many votes', () => {
  const items = toRoadmapItems([
    post('datum-cloud.enhancements.10', 'planning', { votes: 12 }),
    post('datum-cloud.enhancements.9', 'planning', { votes: 1 }),
    post('datum-cloud.enhancements.100', 'planning', { votes: 5 }),
  ]);
  assert.deepEqual(
    items.map((item) => item.number),
    [9, 10, 100]
  );
});

test('each card opens its own post, even when two repos share an issue number', () => {
  const items = toRoadmapItems([
    post('datum-cloud.enhancements.42', 'planning'),
    post('datum-cloud.datum.42', 'planning'),
  ]);
  assert.deepEqual(items.map((item) => item.detailKey).sort(), [
    'datum-cloud.datum.42',
    'datum-cloud.enhancements.42',
  ]);
});

test('a card carries the summary, link, votes and categories as the design shows them', () => {
  const [item] = toRoadmapItems([
    post('datum-cloud.enhancements.912', 'in-progress', {
      categories: ['build', 'infrastructure'],
      votes: 9,
    }),
  ]);
  assert.equal(item.excerpt, 'Summary of datum-cloud.enhancements.912');
  assert.equal(item.url, 'https://github.com/datum-cloud.enhancements.912');
  assert.equal(item.votes, 9);
  assert.deepEqual(item.labels, ['Build', 'Infrastructure']);
});

test('post names are accepted as drawer keys, anything that could bend a URL is not', () => {
  assert.equal(isPostName('datum-cloud.enhancements.912'), true);
  assert.equal(isPostName('912'), true, 'old #issue-912 links still parse');
  assert.equal(isPostName('../secrets'), false);
  assert.equal(isPostName('a/b'), false);
  assert.equal(isPostName('a?b=c'), false);
  assert.equal(isPostName(''), false);
});

test('the issue number is read from the end of the post name', () => {
  assert.equal(issueNumberOf('datum-cloud.enhancements.912'), 912);
  assert.equal(issueNumberOf('no-number'), 0);
});
