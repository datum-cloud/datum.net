// The Releases pages show each monthly milestone with its artwork, at a URL people have
// already shared. Read from the feedback service, a release must keep the same number
// (the artwork key) and slug as on GitHub, list only what it still contains, and never
// let a post's link break out of the list's markup.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toRoadmapMilestones, type IncludedIssue } from '../src/libs/feedbackReleases.ts';
import type { FeedbackPost, FeedbackRelease } from '../src/libs/feedbackService.ts';

const helpers = {
  slugOf: ({ title }: { title: string }) => title.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
  issuesListOf: (issues: IncludedIssue[]) =>
    issues.length ? issues.map((i) => `#${i.number} ${i.title} ${i.url}`).join(' | ') : '',
};

function release(name: string, overrides: Partial<FeedbackRelease> = {}): FeedbackRelease {
  return {
    name,
    displayName: 'Kwolek',
    codename: 'Kwolek',
    title: 'July 2026 - Kwolek',
    dueOn: '2026-07-31',
    shipped: true,
    posts: [],
    descriptionHTML: '',
    githubUrl: 'https://github.com/datum-cloud/enhancements/milestone/11',
    ...overrides,
  };
}

function post(
  name: string,
  githubUrl = `https://github.com/datum-cloud/enhancements/issues/${name.split('.').pop()}`
): FeedbackPost {
  return {
    name,
    title: `Title ${name}`,
    summary: '',
    bodyHTML: '',
    categories: [],
    state: 'shipped',
    votes: 0,
    trendingScore: 0,
    githubUrl,
    createdAt: '',
  };
}

test('a release keeps its milestone number and slug, so artwork and shared URLs still work', () => {
  const [milestone] = toRoadmapMilestones([release('datum-cloud.enhancements.11')], [], helpers);
  assert.equal(milestone.number, 11);
  assert.equal(milestone.slug, 'july-2026-kwolek');
  assert.equal(milestone.shipped, true);
  assert.equal(milestone.releaseDate, '2026-07-31');
});

test('milestones of other repos are left out, since their numbers would clash with the artwork', () => {
  const milestones = toRoadmapMilestones(
    [release('datum-cloud.enhancements.11'), release('datum-cloud.datum.11')],
    [],
    helpers
  );
  assert.equal(milestones.length, 1);
});

test('releases come oldest first, as the GitHub source gave them', () => {
  const milestones = toRoadmapMilestones(
    [
      release('datum-cloud.enhancements.12', { dueOn: '2026-08-31', title: 'Aug' }),
      release('datum-cloud.enhancements.11', { dueOn: '2026-07-31', title: 'Jul' }),
    ],
    [],
    helpers
  );
  assert.deepEqual(
    milestones.map((m) => m.number),
    [11, 12]
  );
});

test('the summary lists the posts the service still has, after the description', () => {
  const [milestone] = toRoadmapMilestones(
    [
      release('datum-cloud.enhancements.11', {
        descriptionHTML: '<p>About Kwolek</p>',
        posts: ['datum-cloud.enhancements.816', 'datum-cloud.enhancements.999'],
      }),
    ],
    [post('datum-cloud.enhancements.816')],
    helpers
  );
  assert.equal(
    milestone.summary,
    '<p>About Kwolek</p>\n\n#816 Title datum-cloud.enhancements.816 https://github.com/datum-cloud/enhancements/issues/816'
  );
});

test('a post whose link is not a plain GitHub URL is not listed, so it cannot inject markup', () => {
  const [milestone] = toRoadmapMilestones(
    [release('datum-cloud.enhancements.11', { posts: ['datum-cloud.enhancements.1'] })],
    [post('datum-cloud.enhancements.1', 'https://github.com/x" onmouseover="alert(1)')],
    helpers
  );
  assert.equal(milestone.summary, undefined, 'nothing to show: no description and no safe post');
});
