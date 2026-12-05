// src/libs/cms/webhook.ts
/**
 * Signature check for the Payload -> datum.net webhook.
 *
 * `X-Datum-Signature` is `sha256=` + hex HMAC-SHA256 of `"<X-Datum-Timestamp>.<raw body>"`
 * keyed with the shared secret. Timestamps older (or newer) than 5 minutes are rejected.
 */

import { createHmac, timingSafeEqual } from 'node:crypto';

export const WEBHOOK_MAX_SKEW_SECONDS = 300;

export interface CmsWebhookPayload {
  event: 'document.created' | 'document.updated' | 'document.deleted' | 'document.unpublished';
  collection: 'posts' | 'authors' | 'categories' | 'twins-posts';
  id: number | string;
  slug: string | null;
  timestamp?: string;
}

export function verifyCmsWebhook(
  rawBody: string,
  headers: Pick<Headers, 'get'>,
  secret: string,
  nowMs: number = Date.now()
): boolean {
  const timestamp = headers.get('x-datum-timestamp');
  const signature = headers.get('x-datum-signature');
  if (!timestamp || !signature) return false;

  const seconds = Number(timestamp);
  if (!Number.isFinite(seconds)) return false;
  if (Math.abs(nowMs / 1000 - seconds) > WEBHOOK_MAX_SKEW_SECONDS) return false;

  const expected = `sha256=${createHmac('sha256', secret)
    .update(`${timestamp}.${rawBody}`)
    .digest('hex')}`;
  const a = Buffer.from(signature);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

const EVENTS = new Set([
  'document.created',
  'document.updated',
  'document.deleted',
  'document.unpublished',
]);
const COLLECTIONS = new Set(['posts', 'authors', 'categories', 'twins-posts']);

/** Parse and validate the JSON body; returns `null` when it is not a valid event. */
export function parseCmsWebhookPayload(rawBody: string): CmsWebhookPayload | null {
  try {
    const value = JSON.parse(rawBody) as Partial<CmsWebhookPayload> | null;
    if (!value || typeof value !== 'object') return null;
    if (typeof value.event !== 'string' || !EVENTS.has(value.event)) return null;
    if (typeof value.collection !== 'string' || !COLLECTIONS.has(value.collection)) return null;
    if (value.slug != null && typeof value.slug !== 'string') return null;
    return {
      event: value.event,
      collection: value.collection,
      id: value.id as number | string,
      slug: value.slug ?? null,
      timestamp: value.timestamp,
    };
  } catch {
    return null;
  }
}
