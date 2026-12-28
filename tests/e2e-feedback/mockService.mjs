// Stands in for the feedback service (milo-os/feedback docs/website.md). Preloaded into
// the dev server by playwright.feedback.config.ts; answers only https://feedback.invalid.
const ORIGIN = 'https://feedback.invalid';
const ORG_LABEL = 'feedback.miloapis.com/org';

const metadata = (number, org = 'datum-cloud') => ({
  name: `${org}.enhancements.${number}`,
  labels: { [ORG_LABEL]: org },
});

const post = (number, title, status = {}, org = undefined) => ({
  metadata: metadata(number, org),
  status: {
    title,
    summary: '',
    bodyHTML: `<p>Details of ${title}</p>`,
    categories: ['build'],
    state: 'none',
    votes: { total: 0, trendingScore: 0 },
    github: {
      url: `https://github.com/datum-cloud/enhancements/issues/${number}`,
      createdAt: '2026-01-01T00:00:00Z',
    },
    ...status,
  },
});

// One post leads each sort, and the roadmap posts are listed out of issue-number order.
const posts = [
  post(103, 'Private peering', {
    state: 'planning',
    categories: ['connect'],
    votes: { total: 50, trendingScore: 1 },
  }),
  post(101, 'Bare metal servers', {
    state: 'planning',
    categories: ['infrastructure'],
    votes: { total: 9, trendingScore: 90 },
  }),
  post(102, 'Audit log export', {
    state: 'backlog',
    categories: ['platform'],
    votes: { total: 3, trendingScore: 80 },
    github: {
      url: 'https://github.com/datum-cloud/enhancements/issues/102',
      createdAt: '2026-06-01T00:00:00Z',
    },
  }),
  post(104, 'Already shipped feature', { state: 'shipped' }),
  post(105, 'Sandbox only post', {}, 'datum-feedback-sandbox'),
  // Enough to need a second page.
  ...Array.from({ length: 20 }, (_, i) => post(200 + i, `Filler request ${i + 1}`)),
];

// Release artwork is keyed by milestone number (src/assets/roadmap); 9999 has none.
const release = (number, codename, dueOn, shipped) => ({
  metadata: metadata(number),
  status: {
    title: `${codename} milestone`,
    codename,
    dueOn,
    shipped,
    descriptionHTML: `<p>About ${codename}</p>`,
    posts: ['datum-cloud.enhancements.101'],
    github: { url: `https://github.com/datum-cloud/enhancements/milestone/${number}` },
  },
});

const releases = [
  release(11, 'Kwolek', '2026-07-31', true),
  release(14, 'Hedy', '2026-10-31', false),
  release(9999, 'Nocover', '2026-11-30', false),
];

const answers = {
  '/token': { access_token: 'e2e', expires_in: 3600 },
  '/apis/feedback.miloapis.com/v1alpha1/posts': { items: posts, metadata: {} },
  '/apis/feedback.miloapis.com/v1alpha1/releases': { items: releases, metadata: {} },
};

const realFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  if (url.origin !== ORIGIN) return realFetch(input, init);
  const answer = answers[url.pathname];
  return answer ? Response.json(answer) : new Response('not mocked', { status: 404 });
};
