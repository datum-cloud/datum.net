// Visitors vote and send feedback through the cloud portal. These tests pin down what
// they see when that goes wrong (a sign-in prompt for 401, a reason they can act on for
// the rest), that the sign-in link brings them back to the page they were on, and that
// "Similar feedback" surfaces the post they were about to duplicate.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  describeFailure,
  isSendable,
  loginUrl,
  voteMethod,
  votePath,
} from '../src/libs/feedbackPortal.ts';
import { keywordsOf, similarPosts } from '../src/libs/feedbackIndex.ts';
import type { FeedbackPost } from '../src/libs/feedbackService.ts';

test('a 401 asks the visitor to sign in instead of showing an error', () => {
  assert.deepEqual(describeFailure(401, 'unauthenticated'), { login: true, message: '' });
});

test('each portal error tells the visitor what they can do', () => {
  assert.match(describeFailure(403, 'email_unverified').message, /verify your email/i);
  assert.match(describeFailure(409, 'post_merged').message, /duplicate/i);
  assert.match(describeFailure(400, 'invalid_input').message, /between 10 and 4000/);
  assert.match(describeFailure(503, 'feedback_unavailable').message, /try again later/i);
  assert.match(describeFailure(502, undefined).message, /try again later/i, 'any 5xx');
  assert.equal(describeFailure(403, 'email_unverified').login, false);
});

test('a rate limit says how long to wait when the portal says so', () => {
  assert.match(describeFailure(429, 'rate_limited', 30).message, /30s/);
  assert.match(describeFailure(429, 'rate_limited').message, /shortly/);
});

test('sign-in returns the visitor to the page they were on', () => {
  const url = new URL(
    loginUrl('https://cloud.datum.net/', 'https://www.datum.net/feedback?sort=newest#issue-x')
  );
  assert.equal(url.origin + url.pathname, 'https://cloud.datum.net/api/website/login');
  assert.equal(
    url.searchParams.get('returnTo'),
    'https://www.datum.net/feedback?sort=newest#issue-x'
  );
});

test('a vote or un-vote goes to the post by name, safely encoded', () => {
  assert.equal(voteMethod(true), 'POST');
  assert.equal(voteMethod(false), 'DELETE');
  assert.equal(
    votePath('datum-cloud.enhancements.912'),
    '/api/website/feedback/votes/datum-cloud.enhancements.912'
  );
  assert.equal(votePath('a/../b'), '/api/website/feedback/votes/a%2F..%2Fb');
});

test('feedback is sendable only between 10 and 4000 characters, ignoring padding', () => {
  assert.equal(isSendable('too short'), false);
  assert.equal(isSendable('          short     '), false);
  assert.equal(isSendable('long enough now'), true);
  assert.equal(isSendable('x'.repeat(4001)), false);
});

function post(name: string, overrides: Partial<FeedbackPost> = {}): FeedbackPost {
  return {
    name,
    title: name,
    summary: '',
    bodyHTML: '',
    categories: [],
    state: 'backlog',
    votes: 0,
    trendingScore: 0,
    githubUrl: '',
    createdAt: '',
    ...overrides,
  };
}

test('similar feedback ranks a title match above a summary match', () => {
  const posts = [
    post('summary', { summary: 'we run bare metal servers' }),
    post('title', { title: 'Bare metal provisioning' }),
    post('unrelated', { title: 'DNS records' }),
  ];
  assert.deepEqual(
    similarPosts(posts, 'I want to provision bare metal').map((p) => p.name),
    ['title', 'summary']
  );
});

test('similar feedback leaves out finished posts and ignores filler words', () => {
  const posts = [post('done', { title: 'Bare metal', state: 'shipped' })];
  assert.deepEqual(similarPosts(posts, 'bare metal'), []);
  assert.deepEqual(keywordsOf('I would like the and for it'), []);
  assert.deepEqual(similarPosts([post('a', { title: 'the thing' })], 'the and for'), []);
});
