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
 * The portal's sign-in route: it opens the same sign-in page as cloud.datum.net (every
 * method, plus "Create account") and brings the visitor back to `returnTo`.
 */
export function loginUrl(portal: string, returnTo: string): string {
  const url = new URL('/api/website/login', portal);
  url.searchParams.set('returnTo', returnTo);
  return url.href;
}

/** How long a vote waits for its visitor to sign in. */
export const PENDING_VOTE_TTL_MS = 10 * 60 * 1000;

export function packPendingVote(name: string, now: number): string {
  return JSON.stringify({ name, at: now });
}

/** The post to vote for after signing in, or null if there is none or it's too old. */
export function unpackPendingVote(stored: string | null, now: number): string | null {
  if (!stored) return null;
  try {
    const pending = JSON.parse(stored) as { name?: unknown; at?: unknown } | null;
    if (typeof pending?.name !== 'string' || typeof pending.at !== 'number') return null;
    return now - pending.at <= PENDING_VOTE_TTL_MS ? pending.name : null;
  } catch {
    return null;
  }
}

/** The drawer's voters box. Avatars aren't in the service yet, so it is the count alone. */
export function votersLabel(count: number): string {
  const voters = Math.max(0, count);
  return `${voters} ${voters === 1 ? 'voter' : 'voters'}`;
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
  /** The post to vote for instead, when this one was closed as a duplicate. */
  mergedInto?: string;
}

const MESSAGES: Record<string, string> = {
  email_unverified: 'Verify your email address in the Datum portal first, then try again.',
  post_not_found: 'This post is gone or has been hidden.',
  post_merged: 'This was closed as a duplicate. Vote for the post it was merged into instead.',
  invalid_input: `Feedback needs between ${FEEDBACK_MIN_LENGTH} and ${FEEDBACK_MAX_LENGTH} characters.`,
  upstream_unavailable: 'Feedback is unavailable right now. Please try again later.',
  feedback_unavailable: 'Feedback is unavailable right now. Please try again later.',
};

/** What to tell the visitor for a failed portal call (status plus `{ error }` code). */
export function describeFailure(
  status: number,
  code: string | undefined,
  retryAfterSeconds?: number,
  mergedInto?: string
): PortalOutcome {
  if (status === 401 || code === 'unauthenticated') return { login: true, message: '' };
  if (status === 429 || code === 'rate_limited') {
    const wait =
      retryAfterSeconds && retryAfterSeconds > 0 ? ` Try again in ${retryAfterSeconds}s.` : '';
    return { login: false, message: `That's a lot at once.${wait || ' Try again shortly.'}` };
  }
  if (code === 'post_merged' && mergedInto) {
    return { login: false, message: MESSAGES.post_merged, mergedInto };
  }
  const known = code ? MESSAGES[code] : undefined;
  if (known) return { login: false, message: known };
  if (status >= 500) return { login: false, message: MESSAGES.feedback_unavailable };
  return { login: false, message: 'Something went wrong. Please try again.' };
}
