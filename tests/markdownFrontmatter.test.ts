import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parse } from 'yaml';
import { buildFrontmatter } from '../src/utils/markdownFrontmatter.ts';
import { toAsciiMarkdown } from '../src/utils/asciiMarkdown.ts';

/** Mirror what the .md endpoints do: build the header, then ASCII-convert the document. */
function exportedHeader(fields: { title: string; description: string; canonical: string }) {
  const doc = toAsciiMarkdown(`${buildFrontmatter(fields)}\n\n# body\n`);
  const match = doc.match(/^---\n([\s\S]*?)\n---\n/);
  assert.ok(match, 'document must open with a frontmatter block');
  return parse(match[1]) as Record<string, string>;
}

test('a curly-quoted title survives the ASCII conversion and parses back', () => {
  const header = exportedHeader({
    title: 'Meet “Datum”',
    description: 'Plain description',
    canonical: 'https://www.datum.net/x',
  });
  assert.equal(header.title, 'Meet "Datum"');
});

test('straight quotes, backslashes and colons round-trip', () => {
  const header = exportedHeader({
    title: 'He said "hi" \\ and: left',
    description: 'it’s a — test …',
    canonical: 'https://www.datum.net/x?a=1&b=2',
  });
  assert.equal(header.title, 'He said "hi" \\ and: left');
  assert.equal(header.description, "it's a - test ...");
  assert.equal(header.canonical, 'https://www.datum.net/x?a=1&b=2');
});

test('newlines collapse and empty fields are omitted', () => {
  const header = exportedHeader({
    title: 'Two\nlines',
    description: '',
    canonical: 'https://www.datum.net/x',
  });
  assert.equal(header.title, 'Two lines');
  assert.equal('description' in header, false);
});
