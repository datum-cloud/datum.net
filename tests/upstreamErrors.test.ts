// On 2026-12-23 /blog and /releases went empty in production. Strapi denied one nested field
// (`blogType`) and the client threw away all 39 articles with it; GitHub was unreachable at
// startup and /releases cached that empty result for 24 hours. These tests pin the rules that
// stop a partial or short upstream failure from emptying a page.
import { afterEach, describe, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { ResilientGraphQLStrapiClient } from '../src/libs/strapi/resilientGraphqlClient.ts';
import { createLastGoodSource } from '../src/libs/lastGoodSource.ts';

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
    assert.equal(onPartial.mock.callCount(), 1, 'needed so the caller can shorten its cache TTL');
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
