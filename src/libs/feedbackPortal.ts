// What the browser does with the cloud portal's /api/website/feedback* routes
// (milo-os/feedback docs/website.md, "What visitors do as themselves"): request shapes,
// the login URL, and what each error means for the visitor. No DOM and no imports, so
// node --test can load it; feedbackClient.ts does the fetching and drawing.

/** Writes are refused without it (the portal's CSRF guard for website calls). */
export const WEBSITE_HEADER = { 'X-Datum-Website': '1' } as const;

/** Fired after a script draws a vote button, so its voted state is painted. */
export const VOTES_SYNC_EVENT = 'feedback-votes:sync';

export const FEEDBACK_MIN_LENGTH = 10;
export const FEEDBACK_MAX_LENGTH = 4000;

export type VoteMethod = 'POST' | 'DELETE';

export function votePath(post: string): string {
  return `/api/website/feedback/votes/${encodeURIComponent(post)}`;
}

/** Voting twice, or taking back a vote that isn't there, both succeed; send what's wanted. */
export function voteMethod(wantVoted: boolean): VoteMethod {
  return wantVoted ? 'POST' : 'DELETE';
}

/**
 * The portal's sign-in route. It only takes `returnTo` today; provider buttons in the
 * login modal all land here until the portal can start a given provider (then add the
 * hint here, in one place).
 */
export function loginUrl(portal: string, returnTo: string): string {
  const url = new URL('/api/website/login', portal);
  url.searchParams.set('returnTo', returnTo);
  return url.href;
}

/** Whether the text can be sent; the portal answers 400 invalid_input otherwise. */
export function isSendable(body: string): boolean {
  const length = body.trim().length;
  return length >= FEEDBACK_MIN_LENGTH && length <= FEEDBACK_MAX_LENGTH;
}

export interface PortalOutcome {
  /** Ask the visitor to sign in instead of showing a message. */
  login: boolean;
  message: string;
}

const MESSAGES: Record<string, string> = {
  email_unverified: 'Verify your email address in the Datum portal first, then try again.',
  post_not_found: 'This post is gone or has been hidden.',
  post_merged: 'This was closed as a duplicate, so your vote moves to the post it was merged into.',
  invalid_input: `Feedback needs between ${FEEDBACK_MIN_LENGTH} and ${FEEDBACK_MAX_LENGTH} characters.`,
  upstream_unavailable: 'Feedback is unavailable right now. Please try again later.',
  feedback_unavailable: 'Feedback is unavailable right now. Please try again later.',
};

/** What to tell the visitor for a failed portal call (status plus `{ error }` code). */
export function describeFailure(
  status: number,
  code: string | undefined,
  retryAfterSeconds?: number
): PortalOutcome {
  if (status === 401 || code === 'unauthenticated') return { login: true, message: '' };
  if (status === 429 || code === 'rate_limited') {
    const wait =
      retryAfterSeconds && retryAfterSeconds > 0 ? ` Try again in ${retryAfterSeconds}s.` : '';
    return { login: false, message: `That's a lot at once.${wait || ' Try again shortly.'}` };
  }
  const known = code ? MESSAGES[code] : undefined;
  if (known) return { login: false, message: known };
  if (status >= 500) return { login: false, message: MESSAGES.feedback_unavailable };
  return { login: false, message: 'Something went wrong. Please try again.' };
}
