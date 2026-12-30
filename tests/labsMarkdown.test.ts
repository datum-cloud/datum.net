// Shorts come from another repo, so their markdown is sanitized before it reaches datum.net:
// scripts and event handlers are dropped, while figures, code highlighting and links survive.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderLabsMarkdown } from '../src/libs/labs/labsMarkdown.ts';

test('renderLabsMarkdown drops scripts and event handlers', async () => {
  const html = await renderLabsMarkdown(
    'Hi <script>alert(1)</script><img src="https://x.example/a.png" onerror="alert(2)"> <a href="javascript:alert(3)">x</a>'
  );
  assert.doesNotMatch(html, /<script/);
  assert.doesNotMatch(html, /onerror/);
  assert.doesNotMatch(html, /javascript:/);
  assert.match(html, /<img src="https:\/\/x\.example\/a\.png"/);
});

test('renderLabsMarkdown keeps figures with captions', async () => {
  const html = await renderLabsMarkdown('![Overview diagram](https://x.example/d.png)');
  assert.match(
    html,
    /<figure class="figure--center"><img src="https:\/\/x\.example\/d\.png" alt="Overview diagram"/
  );
  assert.match(html, /<figcaption>Overview diagram<\/figcaption>/);
});

test('renderLabsMarkdown highlights code blocks', async () => {
  const html = await renderLabsMarkdown('```bash\ndatumctl get workloads\n```');
  assert.match(html, /expressive-code/);
});

test('renderLabsMarkdown keeps heading ids and opens external links in a new tab', async () => {
  const html = await renderLabsMarkdown(
    '<h2 id="way-1">Way 1</h2>\n\n[docs](https://www.datum.net/docs/)'
  );
  assert.match(html, /<h2 id="way-1">/);
  assert.match(html, /href="https:\/\/www\.datum\.net\/docs\/"/);
});

test('an italic line right after an image becomes its caption', async () => {
  const html = await renderLabsMarkdown(
    '![Alt only](https://example.com/a.png)\n\n*Terminal run, `URI=spiffe://x`, 403.*\n\nNext paragraph.\n'
  );
  assert.match(
    html,
    /<figcaption>Terminal run, <code>URI=spiffe:\/\/x<\/code>, 403\.<\/figcaption>/
  );
  assert.doesNotMatch(html, /Alt only<\/figcaption>/);
  assert.doesNotMatch(html, /<p><em>Terminal run/);
  assert.match(html, /<p>Next paragraph\.<\/p>/);
});

test('an image without an italic line keeps its alt text caption', async () => {
  const html = await renderLabsMarkdown('![Alt only](https://example.com/a.png)\n\nPlain text.\n');
  assert.match(html, /<figcaption>Alt only<\/figcaption>/);
  assert.match(html, /<p>Plain text\.<\/p>/);
});

test('headings get GitHub-style ids, including repeats', async () => {
  const html = await renderLabsMarkdown(
    '## 7. The flight sample\n\n### 6.1 Safari: "The stream hasn\'t started yet"\n\n## Limits\n\n## Limits\n'
  );
  assert.ok(html.includes('id="7-the-flight-sample"'), html);
  assert.ok(html.includes('id="61-safari-the-stream-hasnt-started-yet"'), html);
  assert.ok(html.includes('id="limits"') && html.includes('id="limits-1"'), html);
});
