/**
 * Client for Patch, the assistant behind the cloud portal's chat (github.com/milo-os/assistant).
 *
 * The portal calls Patch's `/chat/...` route from inside the cluster. That route is not on the
 * public gateway, so this uses the public A2A endpoint, which runs the same agent.
 */
import { randomUUID } from 'node:crypto';
import { readSse } from './sse.ts';

export type PatchEvent =
  | { type: 'text_delta'; text: string }
  | { type: 'done'; state: 'completed' | 'failed' | 'canceled' };

/** Patch refused the turn, or answered with something other than a stream. */
export class PatchError extends Error {
  status: number;
  retryAfter: string | null;

  constructor(status: number, message: string, retryAfter: string | null = null) {
    super(message);
    this.name = 'PatchError';
    this.status = status;
    this.retryAfter = retryAfter;
  }
}

export interface PatchTurn {
  url: string;
  token: string;
  project: string;
  /** Conversation id; reusing it continues the conversation. */
  contextId: string;
  /**
   * Text parts of the message. Send at least two: Patch reads a single-part message as a
   * possible approval of a pending change, which an anonymous visitor must never give.
   */
  parts: string[];
  signal?: AbortSignal;
  fetchFn?: typeof fetch;
}

interface RpcFrame {
  error?: { code?: number; message?: string };
  result?: {
    artifactUpdate?: { artifact?: { parts?: { text?: string }[] } };
    statusUpdate?: { status?: { state?: string } };
  };
}

const TERMINAL_STATES: Record<string, 'completed' | 'failed' | 'canceled'> = {
  TASK_STATE_COMPLETED: 'completed',
  TASK_STATE_FAILED: 'failed',
  TASK_STATE_REJECTED: 'failed',
  TASK_STATE_CANCELED: 'canceled',
};

function parseFrame(data: string): RpcFrame | null {
  try {
    return JSON.parse(data) as RpcFrame;
  } catch {
    return null;
  }
}

async function* readTurn(body: ReadableStream<Uint8Array>): AsyncGenerator<PatchEvent> {
  for await (const data of readSse(body)) {
    const frame = parseFrame(data);
    if (frame?.error) {
      console.error('[labs-patch] Patch returned an error:', frame.error.code, frame.error.message);
      break;
    }
    const text = (frame?.result?.artifactUpdate?.artifact?.parts ?? [])
      .map((part) => part.text ?? '')
      .join('');
    if (text) yield { type: 'text_delta', text };

    const state = TERMINAL_STATES[frame?.result?.statusUpdate?.status?.state ?? ''];
    if (state) {
      yield { type: 'done', state };
      return;
    }
  }
  // An error frame, or the stream closed before Patch said how the turn ended.
  yield { type: 'done', state: 'failed' };
}

/** Start one turn. Rejects with `PatchError` when Patch does not start streaming an answer. */
export async function openPatchTurn(turn: PatchTurn): Promise<AsyncGenerator<PatchEvent>> {
  const response = await (turn.fetchFn ?? fetch)(turn.url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${turn.token}`,
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
      'User-Agent': 'datum-net-labs',
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: randomUUID(),
      method: 'SendStreamingMessage',
      params: {
        message: {
          role: 'ROLE_USER',
          messageId: randomUUID(),
          contextId: turn.contextId,
          parts: turn.parts.map((text) => ({ text })),
          metadata: { projectName: turn.project },
        },
      },
    }),
    signal: turn.signal,
  });

  if (!response.ok) {
    const detail = (await response.text().catch(() => '')).slice(0, 500);
    throw new PatchError(response.status, detail, response.headers.get('Retry-After'));
  }
  if (!response.body || !response.headers.get('Content-Type')?.includes('text/event-stream')) {
    const detail = (await response.text().catch(() => '')).slice(0, 500);
    throw new PatchError(502, `Expected an event stream, got: ${detail}`);
  }
  return readTurn(response.body);
}
