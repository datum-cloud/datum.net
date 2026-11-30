// tests/securityGuards.test.ts
//
// Guards added for the Nov 2026 security findings. Each case encodes the
// attack the guard exists to stop, so loosening the guard fails the test.
//   node --test tests/securityGuards.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readBodyWithLimit } from '../src/libs/readBodyWithLimit.ts';
import { isSafeSlugSegment } from '../src/libs/strapi/slug.ts';

function streamingRequest(chunks: Array<string | Uint8Array>): Request {
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(typeof chunk === 'string' ? encoder.encode(chunk) : chunk);
      }
      controller.close();
    },
  });
  // No Content-Length: models a chunked upload that only the byte counter can stop.
  return new Request('http://localhost/api/webhooks/x', {
    method: 'POST',
    body,
    duplex: 'half',
  } as RequestInit);
}

test('readBodyWithLimit returns the body when it is within the limit', async () => {
  const request = new Request('http://localhost/', { method: 'POST', body: '{"a":1}' });
  assert.deepEqual(await readBodyWithLimit(request, 1024), { ok: true, body: '{"a":1}' });
});

test('readBodyWithLimit refuses an oversized Content-Length before reading the body', async () => {
  const request = new Request('http://localhost/', {
    method: 'POST',
    body: 'x',
    headers: { 'content-length': String(10 * 1024 * 1024) },
  });
  assert.deepEqual(await readBodyWithLimit(request, 1024), { ok: false, status: 413 });
});

test('readBodyWithLimit stops a chunked body without Content-Length once it passes the cap', async () => {
  // An anonymous caller must not be able to make the server buffer more than the cap.
  const request = streamingRequest(['a'.repeat(600), 'b'.repeat(600)]);
  assert.deepEqual(await readBodyWithLimit(request, 1024), { ok: false, status: 413 });
});

test('readBodyWithLimit decodes a multi-byte UTF-8 character split across chunks', async () => {
  // 'é' is two bytes (0xC3 0xA9). Cut between them so a per-chunk decode
  // would produce U+FFFD; the body must only be decoded once all bytes arrive.
  const bytes = new TextEncoder().encode('{"name":"José"}');
  const splitAt = bytes.indexOf(0xc3) + 1;
  assert.equal(bytes[splitAt], 0xa9, 'split must fall inside the é sequence');
  const request = streamingRequest([bytes.slice(0, splitAt), bytes.slice(splitAt)]);
  assert.deepEqual(await readBodyWithLimit(request, 1024), { ok: true, body: '{"name":"José"}' });
});

test('isSafeSlugSegment accepts ordinary article slugs', () => {
  for (const slug of ['hello-world', 'v1.2-release', 'a_b~c']) {
    assert.equal(isSafeSlugSegment(slug), true, slug);
  }
});

test('isSafeSlugSegment rejects slugs that could leave the cache directory', () => {
  // FileCacheDriver does path.join(dir, `strapi-article-${slug}.json`), so each of
  // these would let a webhook or Strapi editor read, write or unlink files elsewhere.
  for (const slug of ['/../../../package', 'x/../y', '..', '.', 'a\\b', 'a\0b', '', 'post*']) {
    assert.equal(isSafeSlugSegment(slug), false, JSON.stringify(slug));
  }
});
