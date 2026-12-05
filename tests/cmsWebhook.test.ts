// tests/cmsWebhook.test.ts
//
// Signature + payload checks for the Payload -> datum.net webhook.
//   node --test tests/cmsWebhook.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { parseCmsWebhookPayload, verifyCmsWebhook } from '../src/libs/cms/webhook.ts';

const SECRET = 'test-secret-not-real';
const NOW_MS = 1_764_583_200_000;
const NOW_S = NOW_MS / 1000;

const BODY = JSON.stringify({
  event: 'document.updated',
  collection: 'posts',
  id: 12,
  slug: 'service-catalog',
  timestamp: '2026-12-01T09:00:00.000Z',
});

function sign(body: string, timestamp: number | string, secret = SECRET): string {
  return `sha256=${createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex')}`;
}

function headers(timestamp: string | null, signature: string | null): Headers {
  const h = new Headers();
  if (timestamp !== null) h.set('x-datum-timestamp', timestamp);
  if (signature !== null) h.set('x-datum-signature', signature);
  return h;
}

test('accepts a correctly signed, fresh request', () => {
  assert.equal(
    verifyCmsWebhook(BODY, headers(String(NOW_S), sign(BODY, NOW_S)), SECRET, NOW_MS),
    true
  );
});

test('rejects a tampered body', () => {
  const tampered = BODY.replace('service-catalog', 'other');
  assert.equal(
    verifyCmsWebhook(tampered, headers(String(NOW_S), sign(BODY, NOW_S)), SECRET, NOW_MS),
    false
  );
});

test('rejects a signature made with another secret', () => {
  assert.equal(
    verifyCmsWebhook(
      BODY,
      headers(String(NOW_S), sign(BODY, NOW_S, 'other-secret')),
      SECRET,
      NOW_MS
    ),
    false
  );
});

test('rejects a stale timestamp (older than 5 minutes) even when the signature matches', () => {
  const old = NOW_S - 301;
  assert.equal(
    verifyCmsWebhook(BODY, headers(String(old), sign(BODY, old)), SECRET, NOW_MS),
    false
  );
});

test('rejects a timestamp too far in the future', () => {
  const future = NOW_S + 301;
  assert.equal(
    verifyCmsWebhook(BODY, headers(String(future), sign(BODY, future)), SECRET, NOW_MS),
    false
  );
});

test('accepts a timestamp at the edge of the window', () => {
  const edge = NOW_S - 300;
  assert.equal(
    verifyCmsWebhook(BODY, headers(String(edge), sign(BODY, edge)), SECRET, NOW_MS),
    true
  );
});

test('rejects missing headers and a non-numeric timestamp', () => {
  assert.equal(verifyCmsWebhook(BODY, headers(null, sign(BODY, NOW_S)), SECRET, NOW_MS), false);
  assert.equal(verifyCmsWebhook(BODY, headers(String(NOW_S), null), SECRET, NOW_MS), false);
  assert.equal(verifyCmsWebhook(BODY, headers('abc', sign(BODY, 'abc')), SECRET, NOW_MS), false);
});

test('rejects a signature of the wrong length without throwing', () => {
  assert.equal(
    verifyCmsWebhook(BODY, headers(String(NOW_S), 'sha256=abcd'), SECRET, NOW_MS),
    false
  );
});

test('parses a valid payload', () => {
  assert.deepEqual(parseCmsWebhookPayload(BODY), {
    event: 'document.updated',
    collection: 'posts',
    id: 12,
    slug: 'service-catalog',
    timestamp: '2026-12-01T09:00:00.000Z',
  });
});

test('accepts a null slug (authors may have none)', () => {
  const payload = parseCmsWebhookPayload(
    JSON.stringify({ event: 'document.deleted', collection: 'authors', id: 3, slug: null })
  );
  assert.equal(payload?.slug, null);
});

test('rejects unknown events, collections, bad slugs and non-JSON', () => {
  assert.equal(
    parseCmsWebhookPayload(JSON.stringify({ event: 'x', collection: 'posts', id: 1 })),
    null
  );
  assert.equal(
    parseCmsWebhookPayload(
      JSON.stringify({ event: 'document.updated', collection: 'users', id: 1 })
    ),
    null
  );
  assert.equal(
    parseCmsWebhookPayload(
      JSON.stringify({ event: 'document.updated', collection: 'posts', id: 1, slug: 5 })
    ),
    null
  );
  assert.equal(parseCmsWebhookPayload('not json'), null);
  assert.equal(parseCmsWebhookPayload('null'), null);
});

test('accepts twins-posts events', () => {
  const parsed = parseCmsWebhookPayload(
    JSON.stringify({
      event: 'document.unpublished',
      collection: 'twins-posts',
      id: 9,
      slug: 'a-post',
    })
  );
  assert.equal(parsed?.collection, 'twins-posts');
});
