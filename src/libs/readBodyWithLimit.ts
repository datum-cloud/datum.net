// src/libs/readBodyWithLimit.ts

/** Webhook payloads from Strapi and GitHub are a few KB; 1 MiB leaves ample headroom. */
export const WEBHOOK_BODY_LIMIT_BYTES = 1024 * 1024;

export type BodyReadResult = { ok: true; body: string } | { ok: false; status: 413 };

/**
 * Read a request body as UTF-8 text, refusing to buffer more than `limitBytes`.
 * Rejects early on an oversized Content-Length, and also counts bytes while
 * streaming so a chunked body without Content-Length cannot exceed the cap.
 */
export async function readBodyWithLimit(
  request: Request,
  limitBytes: number = WEBHOOK_BODY_LIMIT_BYTES
): Promise<BodyReadResult> {
  const declared = Number(request.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > limitBytes) {
    return { ok: false, status: 413 };
  }

  if (!request.body) {
    return { ok: true, body: '' };
  }

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limitBytes) {
      await reader.cancel();
      return { ok: false, status: 413 };
    }
    chunks.push(value);
  }

  return { ok: true, body: Buffer.concat(chunks).toString('utf-8') };
}

/** JSON 413 response shared by the webhook routes. */
export function payloadTooLargeResponse(): Response {
  return new Response(JSON.stringify({ ok: false, error: 'Payload too large' }), {
    status: 413,
    headers: { 'Content-Type': 'application/json' },
  });
}
