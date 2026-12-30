// On 2026-12-23 /blog and /releases went empty in production. Strapi denied one nested field
// (`blogType`) and the client threw away all 39 articles with it; GitHub was unreachable at
// startup and /releases cached that empty result for 24 hours. These tests pin the rules that
// stop a partial or short upstream failure from emptying a page.
import { afterEach, describe, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { ResilientGraphQLStrapiClient } from '../src/libs/strapi/resilientGraphqlClient.ts';
import { createLastGoodSource } from '../src/libs/lastGoodSource.ts';
import { setPartial } from '../src/libs/strapi/partialCache.ts';

const client = new ResilientGraphQLStrapiClient({
  url: 'https://strapi.test',
  timeout: 1000,
  retry: 0,
  debug: false,
});

const forbidden = (path: (string | number)[]) => ({
  message: 'Forbidden access',
  path,
  extensions: { code: 'FORBIDDEN' },
});

function strapiAnswers(body: unknown): void {
  mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify(body)));
  mock.method(console, 'error', () => {});
  mock.method(console, 'warn', () => {});
}

afterEach(() => mock.restoreAll());

describe('Strapi denies a nested field', () => {
  const partial = {
    data: { articles: [{ slug: 'a', blogType: null }] },
    errors: [forbidden(['articles', 0, 'blogType'])],
  };

  test('a caller that accepts partial data keeps the articles and is told they are partial', async () => {
    strapiAnswers(partial);
    const onPartial = mock.fn();
    const data = await client.query('{ articles }', {}, { onPartial });
    assert.deepEqual(data, partial.data);
    assert.deepEqual(
      onPartial.mock.calls.map((call) => call.arguments),
      [[[['articles', 0, 'blogType']]]],
      'needed so the caller can shorten its cache TTL and fill the denied field'
    );
  });

  test('other callers still get null, so they never cache incomplete data unknowingly', async () => {
    strapiAnswers(partial);
    assert.equal(await client.query('{ articles }'), null);
  });

  test('complete data is not reported as partial', async () => {
    strapiAnswers({ data: partial.data });
    const onPartial = mock.fn();
    assert.deepEqual(await client.query('{ articles }', {}, { onPartial }), partial.data);
    assert.equal(onPartial.mock.callCount(), 0);
  });

  for (const [name, errors] of [
    ['the whole collection is denied', [forbidden(['articles'])]],
    [
      'any error is not a permission error',
      [
        forbidden(['articles', 0, 'blogType']),
        { message: 'boom', path: ['articles', 0, 'cover'], extensions: { code: 'INTERNAL' } },
      ],
    ],
    ['an error has no path', [{ message: 'Bad query' }]],
  ] as const) {
    test(`is a failure when ${name}, so the fallback cache is used`, async () => {
      strapiAnswers({ data: { articles: null }, errors });
      const onPartial = mock.fn();
      assert.equal(await client.query('{ articles }', {}, { onPartial }), null);
      assert.equal(onPartial.mock.callCount(), 0);
    });
  }
});

describe('Strapi denies a required field, which nulls the whole entry', () => {
  test('is a failure, because pages would crash on the null article', async () => {
    strapiAnswers({
      data: { articles: [null, { slug: 'b' }] },
      errors: [forbidden(['articles', 0, 'tags'])],
    });
    const onPartial = mock.fn();
    assert.equal(await client.query('{ articles }', {}, { onPartial }), null);
    assert.equal(onPartial.mock.callCount(), 0);
  });
});

describe('caching partial articles', () => {
  function driver(initial: unknown = null) {
    const state = { value: initial };
    return {
      state,
      get: async <T>() => state.value as T | null,
      set: async (_key: string, value: unknown) => {
        state.value = value;
      },
    };
  }

  test('never replaces a complete fallback copy, which is what an outage serves', async () => {
    const primary = driver();
    const fallback = driver('complete');
    await setPartial({ primary, fallback }, 'k', 'partial', { ttl: 300, legacyKey: 'old-k' });
    assert.equal(primary.state.value, 'partial');
    assert.equal(fallback.state.value, 'complete');
  });

  test('fills an empty fallback, so a fresh image still has articles after the short TTL', async () => {
    const primary = driver();
    const fallback = driver();
    await setPartial({ primary, fallback }, 'k', 'partial', { ttl: 300, legacyKey: 'old-k' });
    assert.equal(fallback.state.value, 'partial');
  });
});

describe('GitHub GraphQL helper', () => {
  test('a failed query does not return the previous answer as if it were fresh', async () => {
    const { privateKey } = generateKeyPairSync('rsa', {
      modulusLength: 2048,
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
      publicKeyEncoding: { type: 'spki', format: 'pem' },
    });
    Object.assign(process.env, {
      APP_ID: '1',
      APP_INSTALLATION_ID: '1',
      APP_PRIVATE_KEY: privateKey,
    });
    const { graph } = await import('../src/libs/github.ts');

    let isDown = false;
    const json = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
      });
    mock.method(console, 'error', () => {});
    mock.method(globalThis, 'fetch', async (url: string | URL) => {
      if (String(url).includes('access_tokens')) {
        return json({ token: 't', expires_at: '2999-01-01T00:00:00Z', permissions: {} }, 201);
      }
      return isDown ? json({ message: 'down' }, 400) : json({ data: { page: 1 } });
    });

    assert.deepEqual(await graph('{ page }'), { page: 1 });
    isDown = true;
    assert.deepEqual(await graph('{ page }'), {});
  });
});

describe('GitHub milestones fail to load', () => {
  function setup(answers: (string[] | Error)[]) {
    mock.method(console, 'error', () => {});
    const state = { now: 0, stored: null as string[] | null };
    const fetchFresh = mock.fn(async () => {
      const answer = answers.shift();
      if (!answer) throw new Error('unexpected fetch');
      if (answer instanceof Error) throw answer;
      return answer;
    });
    const source = createLastGoodSource<string>({
      label: 'test',
      readCache: async () => state.stored,
      writeCache: async (items) => {
        state.stored = items;
      },
      fetchFresh,
      retryDelayMs: 60_000,
      now: () => state.now,
    });
    return { source, state, fetchFresh };
  }

  test('a failed first load is not cached, and the page recovers once the retry delay is over', async () => {
    const { source, state, fetchFresh } = setup([new Error('timeout'), ['bessie']]);
    assert.deepEqual(await source.load(), []);
    assert.equal(state.stored, null);

    state.now = 59_999;
    assert.deepEqual(await source.load(), []);
    assert.equal(fetchFresh.mock.callCount(), 1, 'an outage must not slow down every request');

    state.now = 60_000;
    assert.deepEqual(await source.load(), ['bessie']);
    assert.deepEqual(state.stored, ['bessie']);
  });

  test('an empty answer counts as a failure', async () => {
    const { source, state } = setup([[]]);
    assert.deepEqual(await source.load(), []);
    assert.equal(state.stored, null);
  });

  test('an empty list cached by an older version is ignored', async () => {
    const { source, state } = setup([['bessie']]);
    state.stored = [];
    assert.deepEqual(await source.load(), ['bessie']);
  });

  test('after the cache expires during an outage, the last good list is served', async () => {
    const { source, state } = setup([['bessie'], new Error('timeout')]);
    await source.load();
    state.stored = null;
    assert.deepEqual(await source.load(), ['bessie']);
  });

  test('a list read from a shared cache also counts as the last good list', async () => {
    const { source, state } = setup([new Error('timeout')]);
    state.stored = ['bessie'];
    await source.load();
    state.stored = null;
    assert.deepEqual(await source.load(), ['bessie']);
  });

  test('a failed refresh reports the error and leaves the cached list alone', async () => {
    const { source, state } = setup([['bessie'], new Error('timeout')]);
    await source.load();
    await assert.rejects(source.refresh(), /timeout/);
    assert.deepEqual(
      state.stored,
      ['bessie'],
      'a webhook during an outage must not empty the page'
    );
  });
});
