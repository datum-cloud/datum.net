/**
 * POST /api/labs/patch: one Ask Patch turn for an anonymous /labs visitor.
 *
 * Same idea as the cloud portal's assistant-chat route (forward the turn, stream the answer
 * back), except that visitors have no session: the site signs in to Patch as its own service
 * account, on one project that exists only for Labs. Datum pays for each turn, hence the
 * reCAPTCHA and the two limits.
 *
 * Answers with SSE events: `context` (slug of the short sent along), `text_delta`, and `done`
 * (with the whole answer as sanitized HTML).
 */
export const prerender = false;

import type { APIRoute } from 'astro';
import { z } from 'zod';
import { createTokenSource, parseCredentials } from '@libs/datumServiceAccount';
import { renderIssueMarkdown } from '@libs/githubMarkdown';
import { problemResponse } from '@libs/httpProblem';
import { isPatchEnabled, readPatchSettings } from '@libs/labs/config';
import { takeDailyTurn } from '@libs/labs/patchBudget';
import { PatchError, openPatchTurn, type PatchEvent } from '@libs/labs/patchClient';
import { buildPatchContext } from '@libs/labs/patchContext';
import { patchEnv } from '@libs/labs/patchEnv';
import { loadShorts } from '@libs/labs/shortsSource';
import { checkRateLimit } from '@libs/rateLimit';
import { readBodyWithLimit } from '@libs/readBodyWithLimit';
import { verifyRecaptcha } from '@libs/recaptcha';
import { redisClient, redisKeyPrefix } from '@libs/strapi/_runtime';

const BODY_LIMIT_BYTES = 16 * 1024;
const VISITOR_LIMIT = { limit: 10, windowMs: 60_000 };
// Patch bounds a turn at 120 s; allow a little more so its own answer arrives first.
const TURN_TIMEOUT_MS = 150_000;
// Patch can be silent for a while when it thinks; proxies drop connections that look idle.
const KEEP_ALIVE_MS = 15_000;
/** Must match the action PatchAssistant.astro requests. */
const RECAPTCHA_ACTION = 'patch_chat';

const bodySchema = z.object({
  contextId: z.uuid(),
  text: z.string().trim().min(1).max(2000),
  start: z.boolean(),
  seen: z.array(z.string().max(100)).max(50),
  recaptchaToken: z.string().max(4096).optional(),
});

let tokenSource: { credentials: string; getToken: () => Promise<string> } | undefined;

function getToken(credentials: string): Promise<string> {
  if (tokenSource?.credentials !== credentials) {
    const apiEndpoint = process.env.API_URL || import.meta.env.API_URL || 'https://api.datum.net';
    const parsed = parseCredentials(credentials, { apiEndpoint });
    tokenSource = { credentials, getToken: createTokenSource(parsed) };
  }
  return tokenSource.getToken();
}

async function isHuman(token: string | undefined): Promise<boolean> {
  const secret = process.env.RECAPTCHA_SECRET_KEY || import.meta.env.RECAPTCHA_SECRET_KEY;
  if (import.meta.env.DEV && !secret) return true;
  if (!token) return false;
  try {
    return await verifyRecaptcha(token, RECAPTCHA_ACTION);
  } catch (error) {
    console.error('[labs-patch] reCAPTCHA check failed:', error);
    return false;
  }
}

const unavailable = () => problemResponse({ status: 503, title: 'Patch is not available' });

const tooMany = (retryAfter: string) =>
  problemResponse(
    { status: 429, title: 'Too Many Requests' },
    { headers: { 'Retry-After': retryAfter } }
  );

function secondsToMidnightUtc(): string {
  const day = 86_400_000;
  return String(Math.ceil((day - (Date.now() % day)) / 1000));
}

function streamAnswer(
  turn: AsyncGenerator<PatchEvent>,
  short: string | undefined,
  abort: AbortController
): Response {
  const encoder = new TextEncoder();
  let keepAlive: ReturnType<typeof setInterval> | undefined;

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const write = (chunk: string) => {
        if (!abort.signal.aborted) controller.enqueue(encoder.encode(chunk));
      };
      const send = (event: object) => write(`data: ${JSON.stringify(event)}\n\n`);
      keepAlive = setInterval(() => write(': ping\n\n'), KEEP_ALIVE_MS);

      let answer = '';
      let state = 'failed';
      try {
        if (short) send({ type: 'context', short });
        for await (const event of turn) {
          if (event.type === 'text_delta') {
            answer += event.text;
            send(event);
          } else {
            state = event.state;
          }
        }
      } catch (error) {
        if (!abort.signal.aborted) console.error('[labs-patch] stream failed:', error);
      }

      try {
        send({ type: 'done', state, html: await renderIssueMarkdown(answer) });
      } catch (error) {
        console.error('[labs-patch] could not finish the answer:', error);
      } finally {
        clearInterval(keepAlive);
        if (!abort.signal.aborted) controller.close();
      }
    },
    cancel() {
      clearInterval(keepAlive);
      abort.abort();
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-store',
      'X-Accel-Buffering': 'no',
    },
  });
}

export const POST: APIRoute = async ({ request, clientAddress }) => {
  const env = patchEnv();
  const settings = readPatchSettings(env);
  if (!settings || !(isPatchEnabled(env) || import.meta.env.DEV)) return unavailable();

  const rate = checkRateLimit(`labs-patch:${clientAddress}`, VISITOR_LIMIT);
  if (rate.limited) return tooMany(String(rate.resetSeconds));

  const read = await readBodyWithLimit(request, BODY_LIMIT_BYTES);
  if (!read.ok) return problemResponse({ status: 413, title: 'Message too long' });
  let json: unknown;
  try {
    json = JSON.parse(read.body);
  } catch {
    json = undefined;
  }
  const parsed = bodySchema.safeParse(json);
  if (!parsed.success) return problemResponse({ status: 400, title: 'Invalid request' });
  const input = parsed.data;

  if (!(await isHuman(input.recaptchaToken))) {
    return problemResponse({ status: 403, title: 'reCAPTCHA verification failed' });
  }
  const withinBudget = await takeDailyTurn(settings.dailyLimit, {
    redis: redisClient,
    keyPrefix: redisKeyPrefix,
  });
  if (!withinBudget) {
    console.warn('[labs-patch] daily turn limit reached');
    return tooMany(secondsToMidnightUtc());
  }

  const abort = new AbortController();
  request.signal.addEventListener('abort', () => abort.abort());

  try {
    const context = buildPatchContext(await loadShorts(), input.text, input);
    const turn = await openPatchTurn({
      url: settings.url,
      token: await getToken(settings.credentials),
      project: settings.project,
      contextId: input.contextId,
      parts: [context.text, input.text],
      signal: AbortSignal.any([abort.signal, AbortSignal.timeout(TURN_TIMEOUT_MS)]),
    });
    return streamAnswer(turn, context.short, abort);
  } catch (error) {
    if (error instanceof PatchError && error.status === 429) {
      return tooMany(error.retryAfter ?? '60');
    }
    // A 401 or 403 from Patch is the site's credentials, not the visitor's: report it as ours.
    console.error('[labs-patch] could not start a turn:', error);
    return problemResponse({ status: 502, title: 'Could not reach Patch' });
  }
};
