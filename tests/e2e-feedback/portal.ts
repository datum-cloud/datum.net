import type { Page } from '@playwright/test';

export const postName = (number: number) => `datum-cloud.enhancements.${number}`;

interface PortalOptions {
  signedIn?: boolean;
  /** Posts the visitor voted for before this visit. */
  votes?: string[];
  /** Answer votes with this failure instead of storing them. */
  voteFailure?: { status: number; body: Record<string, unknown> };
  /** Answer submissions with this failure instead of taking them. */
  submitFailure?: { status: number; body: Record<string, unknown> };
}

/**
 * Stands in for the cloud portal's /api/website routes and its login page, which signs
 * the visitor in at once and sends them back. Returns what the pages asked of it.
 */
export async function mockPortal(page: Page, options: PortalOptions = {}) {
  let signedIn = options.signedIn ?? false;
  const votes = new Set(options.votes ?? []);
  const seen = {
    logins: [] as string[],
    votes: [] as string[],
    submissions: [] as Record<string, unknown>[],
  };

  // Nothing but the dev server and this stand-in: no analytics, no real portal.
  await page.route(
    (url) => url.hostname !== 'localhost',
    async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin !== 'https://portal.invalid') return route.abort();
      const path = url.pathname.replace('/api/website/', '');

      if (path === 'session-status') {
        return route.fulfill({
          json: signedIn
            ? {
                signedIn: true,
                user: { displayName: 'Ada Lovelace', email: 'ada@example.com' },
                dashboardUrl: 'https://portal.invalid/',
              }
            : { signedIn: false },
        });
      }
      if (path === 'login') {
        const returnTo = url.searchParams.get('returnTo') ?? '';
        seen.logins.push(returnTo);
        signedIn = true;
        return route.fulfill({
          contentType: 'text/html',
          body: `<script>location.replace(${JSON.stringify(returnTo)})</script>`,
        });
      }
      if (path === 'feedback/me') {
        return route.fulfill({ json: { votes: [...votes], submissions: [] } });
      }
      if (path.startsWith('feedback/votes/')) {
        const name = decodeURIComponent(path.slice('feedback/votes/'.length));
        seen.votes.push(`${request.method()} ${name}`);
        if (options.voteFailure) {
          return route.fulfill({
            status: options.voteFailure.status,
            json: options.voteFailure.body,
          });
        }
        const voted = request.method() === 'POST';
        if (voted) votes.add(name);
        else votes.delete(name);
        return route.fulfill({ json: { post: name, voted } });
      }
      if (path === 'feedback' && request.method() === 'POST') {
        seen.submissions.push(request.postDataJSON());
        if (options.submitFailure) {
          return route.fulfill({
            status: options.submitFailure.status,
            json: options.submitFailure.body,
          });
        }
        return route.fulfill({ status: 201, json: { id: 'e2e' } });
      }
      return route.abort();
    }
  );
  return seen;
}
