// tests/cmsMedia.test.ts
//
// File-name and width rules for the /cms-media proxy.
//   node --test tests/cmsMedia.test.ts

import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  CMS_IMAGE_WIDTHS,
  cmsImageSrcSet,
  cmsImageUrl,
  cmsMediaFilename,
  isSafeMediaFilename,
  parseImageWidth,
} from '../src/libs/cms/media.ts';

beforeEach(() => {
  process.env.PAYLOAD_URL = 'http://cms.internal:3000';
  process.env.PAYLOAD_PUBLIC_URL = 'https://cms.test';
});

test('accepts plain file names only', () => {
  assert.equal(isSafeMediaFilename('blog_15_71121f2ae5.png'), true);
  assert.equal(isSafeMediaFilename('a.b-c_d.webp'), true);
  // Admin uploads keep the uploader's file name.
  assert.equal(isSafeMediaFilename('Frame 2147236639.png'), true);
  assert.equal(isSafeMediaFilename('photo (1).jpg'), true);
  assert.equal(isSafeMediaFilename('café+logo,v2.png'), true);
  assert.equal(isSafeMediaFilename("Linux_Network_Administrator's_Guide.png"), true);
  for (const bad of [
    '',
    '../x.png',
    'a/b.png',
    'a\\b.png',
    '..',
    '.hidden',
    'a..b.png',
    ' x.png',
    'x.png ',
    'x%2f.png',
    'x%20y.png',
    'a\0b.png',
    'a\nb.png',
    'a\tb.png',
    'a?b.png',
    'a#b.png',
  ]) {
    assert.equal(isSafeMediaFilename(bad), false, JSON.stringify(bad));
  }
});

test('extracts the file name from public CMS URLs and relative media paths', () => {
  assert.equal(cmsMediaFilename('https://cms.test/api/media/file/cover_1.png'), 'cover_1.png');
  assert.equal(cmsMediaFilename('/api/media/file/cover_1.png'), 'cover_1.png');
  assert.equal(cmsMediaFilename('https://cms.test/api/media/file/cover_1.png?x=1'), 'cover_1.png');
  assert.equal(cmsMediaFilename('/api/media/file/Frame%202147236639.png'), 'Frame 2147236639.png');
});

test('ignores other hosts, other paths and unsafe names', () => {
  assert.equal(cmsMediaFilename('https://evil.test/api/media/file/cover_1.png'), null);
  assert.equal(cmsMediaFilename('https://cms.test.evil.test/api/media/file/a.png'), null);
  assert.equal(cmsMediaFilename('https://cms.test/uploads/a.png'), null);
  assert.equal(cmsMediaFilename('https://cms.test/api/media/file/..%2Fsecret'), null);
  assert.equal(cmsMediaFilename('https://cms.test/api/media/file/%E0%A4%A'), null);
  assert.equal(cmsMediaFilename(undefined), null);
  assert.equal(cmsMediaFilename(''), null);
});

test('builds proxy URLs and srcsets', () => {
  assert.equal(cmsImageUrl('a b.png', 400), '/cms-media/a%20b.png?w=400');
  assert.equal(
    cmsImageSrcSet('a.png', [400, 717]),
    '/cms-media/a.png?w=400 400w, /cms-media/a.png?w=717 717w'
  );
});

test('only whitelisted widths are accepted', () => {
  assert.equal(parseImageWidth(null), null);
  assert.equal(parseImageWidth(''), null);
  for (const w of CMS_IMAGE_WIDTHS) assert.equal(parseImageWidth(String(w)), w);
  for (const bad of ['0', '-1', '500', 'abc', '1e3', '99999', '400.5']) {
    assert.equal(parseImageWidth(bad), 'invalid', bad);
  }
});
