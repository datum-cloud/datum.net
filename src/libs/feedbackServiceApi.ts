// Server-only: reads the feedback service (feedback.miloapis.com) from the Datum API,
// signed in as the website's service account, which needs the
// `feedback.miloapis.com-public-reader` role. Staging has it; production does not
// yet (datum-cloud/infra#12034), so the pages only use this when
// FEEDBACK_SERVICE_ENABLED is "true" and otherwise keep reading GitHub.
import { createTokenSource, parseCredentials } from '@libs/datumServiceAccount';
import {
  buildFeedbackData,
  createFeedbackSource,
  listAll,
  type ApiChangelogEntry,
  type ApiPost,
  type ApiRelease,
  type FeedbackData,
  type ListPage,
} from '@libs/feedbackService';

// The service's own guidance: hold the lists for 60 seconds.
const CACHE_TTL_MS = 60 * 1000;
// After a failed read, try the service again this much later.
const RETRY_MS = 60 * 1000;
// The pages render per request; the full post list is about 3 MB, so allow a little
// longer than the locations read, but never let a page hang on it.
const LOAD_TIMEOUT_MS = 8000;
const PAGE_LIMIT = 500;

const BASE_PATH = '/apis/feedback.miloapis.com/v1alpha1';
const POSTS_PATH = `${BASE_PATH}/posts`;
const RELEASES_PATH = `${BASE_PATH}/releases`;
const CHANGELOG_PATH = `${BASE_PATH}/changelogentries`;

const readEnv = (name: string): string | undefined => process.env[name] || import.meta.env[name];

/** Whether the pages read the feedback service instead of GitHub. */
export function isFeedbackServiceEnabled(): boolean {
  return readEnv('FEEDBACK_SERVICE_ENABLED') === 'true';
}

let tokenSource: { apiEndpoint: string; getToken: () => Promise<string> } | undefined;

// The same service account the newsletter form signs in with (datum-net-miloapis-sa).
function getTokenSource(): { apiEndpoint: string; getToken: () => Promise<string> } {
  if (tokenSource) return tokenSource;
  const raw = readEnv('NEWSLETTER_SA_CREDENTIALS');
  if (!raw) throw new Error('NEWSLETTER_SA_CREDENTIALS is not set');
  const creds = parseCredentials(raw, { apiEndpoint: readEnv('API_URL') });
  tokenSource = {
    apiEndpoint: creds.api_endpoint.replace(/\/$/, ''),
    getToken: createTokenSource(creds),
  };
  return tokenSource;
}

function list<T>(apiEndpoint: string, token: string, path: string): Promise<T[]> {
  return listAll<T>(async (continueToken) => {
    const url = new URL(`${apiEndpoint}${path}`);
    url.searchParams.set('limit', String(PAGE_LIMIT));
    if (continueToken) url.searchParams.set('continue', continueToken);
    const response = await fetch(url, {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
      signal: AbortSignal.timeout(LOAD_TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`GET ${path} answered ${response.status}`);
    return (await response.json()) as ListPage<T>;
  });
}

async function loadFromApi(): Promise<FeedbackData> {
  const { apiEndpoint, getToken } = getTokenSource();
  // One token for the three lists; on a cold cache each would otherwise mint its own.
  const token = await getToken();
  const [posts, releases, changelog] = await Promise.all([
    list<ApiPost>(apiEndpoint, token, POSTS_PATH),
    list<ApiRelease>(apiEndpoint, token, RELEASES_PATH),
    list<ApiChangelogEntry>(apiEndpoint, token, CHANGELOG_PATH),
  ]);
  return buildFeedbackData({ posts, releases, changelog });
}

export const getFeedbackData = createFeedbackSource({
  load: loadFromApi,
  ttlMs: CACHE_TTL_MS,
  retryMs: RETRY_MS,
  timeoutMs: LOAD_TIMEOUT_MS,
});
