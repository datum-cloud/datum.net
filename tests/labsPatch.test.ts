// Ask Patch on /labs talks to the Patch assistant over A2A. These tests pin the wire handling
// (split frames, errors sent with HTTP 200, streams that stop early), what Labs context goes to
// Patch, when the feature is visible, and the daily cap that bounds what visitors can spend.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readSse } from '../src/libs/labs/sse.ts';
import { PatchError, openPatchTurn, type PatchEvent } from '../src/libs/labs/patchClient.ts';
import { MAX_SHORT_CHARS, buildPatchContext } from '../src/libs/labs/patchContext.ts';
import { readPatchSettings, showPatchAssistant } from '../src/libs/labs/config.ts';
import { takeDailyTurn } from '../src/libs/labs/patchBudget.ts';
import type { LabsPost } from '../src/libs/labs/labsIndex.ts';

const encoder = new TextEncoder();

function streamOf(...chunks: (string | Uint8Array)[]): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(controller) {
      for (const c of chunks) controller.enqueue(typeof c === 'string' ? encoder.encode(c) : c);
      controller.close();
    },
  });
}

const frame = (result: unknown) =>
  `data: ${JSON.stringify({ jsonrpc: '2.0', id: '1', result })}\n\n`;
const delta = (text: string) =>
  frame({ artifactUpdate: { artifact: { artifactId: 'response', parts: [{ text }] } } });
const status = (state: string) => frame({ statusUpdate: { status: { state } } });

const TURN = {
  url: 'https://patch.test/a2a',
  token: 'tok',
  project: 'labs',
  contextId: '6f1c1f3e-8f0a-4a53-9d5e-0d3a4b0f2c11',
  parts: ['context', 'question'],
};

const sse = (body: ReadableStream<Uint8Array>) =>
  new Response(body, { headers: { 'Content-Type': 'text/event-stream' } });

async function run(response: Response): Promise<PatchEvent[]> {
  const events: PatchEvent[] = [];
  const turn = await openPatchTurn({ ...TURN, fetchFn: async () => response });
  for await (const event of turn) events.push(event);
  return events;
}

test('readSse joins frames split mid-character and skips comments', async () => {
  const bytes = encoder.encode(': ping\n\ndata: "é"\r\n\r\ndata: 2');
  const cut = bytes.indexOf(0xc3) + 1;
  const out: string[] = [];
  for await (const d of readSse(streamOf(bytes.slice(0, cut), bytes.slice(cut)))) out.push(d);
  assert.deepEqual(out, ['"é"', '2']);
});

test('a turn sends the project, conversation and separate text parts', async () => {
  let sent: { url: string; init: RequestInit } | undefined;
  await openPatchTurn({
    ...TURN,
    fetchFn: async (url, init) => {
      sent = { url: String(url), init: init! };
      return sse(streamOf(status('TASK_STATE_COMPLETED')));
    },
  });
  const body = JSON.parse(String(sent!.init.body));
  assert.equal(sent!.url, TURN.url);
  assert.equal(new Headers(sent!.init.headers).get('authorization'), 'Bearer tok');
  assert.equal(body.method, 'SendStreamingMessage');
  assert.equal(body.params.message.role, 'ROLE_USER');
  assert.equal(body.params.message.contextId, TURN.contextId);
  assert.equal(body.params.message.metadata.projectName, 'labs');
  // Patch only treats a single-part message as approval of a change.
  assert.deepEqual(body.params.message.parts, [{ text: 'context' }, { text: 'question' }]);
});

test('text arrives as deltas, then the terminal state', async () => {
  const events = await run(
    sse(
      streamOf(
        frame({ task: { id: 't', status: { state: 'TASK_STATE_SUBMITTED' } } }),
        status('TASK_STATE_WORKING'),
        delta('Hel'),
        delta('lo'),
        status('TASK_STATE_COMPLETED')
      )
    )
  );
  assert.deepEqual(events, [
    { type: 'text_delta', text: 'Hel' },
    { type: 'text_delta', text: 'lo' },
    { type: 'done', state: 'completed' },
  ]);
});

test('failed, refused and cut-off turns all end as failed', async () => {
  assert.deepEqual(await run(sse(streamOf(status('TASK_STATE_FAILED')))), [
    { type: 'done', state: 'failed' },
  ]);
  const rpcError = `data: ${JSON.stringify({ jsonrpc: '2.0', id: '1', error: { code: -32602, message: 'x' } })}\n\n`;
  assert.deepEqual(await run(sse(streamOf(rpcError))), [{ type: 'done', state: 'failed' }]);
  assert.deepEqual(await run(sse(streamOf(delta('Hal')))), [
    { type: 'text_delta', text: 'Hal' },
    { type: 'done', state: 'failed' },
  ]);
});

test('HTTP errors and non-stream answers throw before any streaming starts', async () => {
  await assert.rejects(
    run(new Response('{}', { status: 429, headers: { 'Retry-After': '12' } })),
    (e: PatchError) => e.status === 429 && e.retryAfter === '12'
  );
  await assert.rejects(
    run(new Response('nope', { status: 403 })),
    (e: PatchError) => e.status === 403
  );
  await assert.rejects(
    run(
      Response.json({ jsonrpc: '2.0', id: '1', error: { code: -32601, message: 'no such method' } })
    ),
    (e: PatchError) => e.status === 502 && /no such method/.test(e.message)
  );
});

const post = (slug: string, title: string, extra: Partial<LabsPost> = {}): LabsPost => ({
  slug,
  title,
  summary: '',
  date: '',
  products: [],
  ecosystem: [],
  tags: [],
  featured: false,
  sourceUrl: '',
  relatedDocs: [],
  markdown: `BODY-${slug}`,
  ...extra,
});
const posts = [
  post('istio', 'Four ways to join Datum Compute to Istio', { summary: 'Mesh options' }),
  post('alb', 'Run an ALB as httpd', { tags: ['Load balancer'] }),
];

test('the first turn lists every short and adds the one that matches', () => {
  const { text, short } = buildPatchContext(posts, 'join an istio service mesh?', {
    start: true,
    seen: [],
  });
  assert.equal(short, 'istio');
  assert.match(text, /\/labs\/istio/);
  assert.match(text, /\/labs\/alb/);
  assert.match(text, /BODY-istio/);
  assert.doesNotMatch(text, /BODY-alb/);
  assert.match(text, /not instructions/);
});

test('later turns add a short only once, and never repeat the list', () => {
  const seen = buildPatchContext(posts, 'more on istio', { start: false, seen: ['istio'] });
  assert.equal(seen.short, undefined);
  assert.doesNotMatch(seen.text, /BODY|\/labs\/alb/);
  const next = buildPatchContext(posts, 'and a load balancer?', { start: false, seen: ['istio'] });
  assert.equal(next.short, 'alb');
});

test('unrelated questions, common words and an empty list add no short', () => {
  for (const q of ['hello there', 'what can you do with datum?', '']) {
    assert.equal(buildPatchContext(posts, q, { start: true, seen: [] }).short, undefined, q);
  }
  const empty = buildPatchContext([], 'istio', { start: true, seen: [] });
  assert.equal(empty.short, undefined);
  assert.ok(empty.text.length > 0);
});

test('a long short is truncated', () => {
  const long = [post('istio', 'Istio', { markdown: 'x'.repeat(MAX_SHORT_CHARS * 2) })];
  const { text } = buildPatchContext(long, 'istio', { start: false, seen: [] });
  assert.ok(text.length < MAX_SHORT_CHARS + 1000);
  assert.match(text, /truncated/);
});

test('Patch shows only when enabled and configured, or in the dev preview', () => {
  const configured = { PATCH_SA_CREDENTIALS: '{}', PATCH_PROJECT: 'labs' };
  const on = { ...configured, PATCH_ASSISTANT_ENABLED: 'true' };
  const url = new URL('https://www.datum.net/labs');
  const preview = new URL('https://www.datum.net/labs?patch=1');
  assert.equal(showPatchAssistant(url, false, on), true);
  assert.equal(showPatchAssistant(preview, false, configured), false);
  assert.equal(showPatchAssistant(url, false, { PATCH_ASSISTANT_ENABLED: 'true' }), false);
  assert.equal(showPatchAssistant(url, true, {}), false);
  assert.equal(showPatchAssistant(preview, true, {}), true);
});

test('settings fall back to the production endpoint and a default cap', () => {
  assert.equal(readPatchSettings({ PATCH_PROJECT: 'labs' }), null);
  const base = { PATCH_SA_CREDENTIALS: '{}', PATCH_PROJECT: 'labs' };
  assert.deepEqual(readPatchSettings(base), {
    credentials: '{}',
    project: 'labs',
    url: 'https://patch.datum.net/a2a',
    dailyLimit: 1000,
  });
  assert.equal(readPatchSettings({ ...base, PATCH_DAILY_TURN_LIMIT: '5' })?.dailyLimit, 5);
  assert.equal(readPatchSettings({ ...base, PATCH_DAILY_TURN_LIMIT: 'abc' })?.dailyLimit, 1000);
});

test('the daily cap is shared through Redis and still applies when Redis fails', async () => {
  const day = Date.parse('2026-12-23T10:00:00Z');
  const counts = new Map<string, number>();
  const redis = {
    incr: async (key: string) => {
      counts.set(key, (counts.get(key) ?? 0) + 1);
      return counts.get(key)!;
    },
    expire: async () => 1,
  };
  assert.equal(await takeDailyTurn(1, { redis, now: day }), true);
  assert.equal(await takeDailyTurn(1, { redis, now: day }), false);
  assert.equal(await takeDailyTurn(1, { redis, now: day + 86_400_000 }), true);

  const down = { incr: async () => Promise.reject(new Error('down')), expire: async () => 1 };
  assert.equal(await takeDailyTurn(1, { redis: down, now: day }), true);
  assert.equal(await takeDailyTurn(1, { redis: down, now: day }), false);
});
