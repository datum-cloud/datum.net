// tests/cmsMapper.test.ts
//
// Payload `posts` document -> StrapiArticle shape, and the list transform.
//   node --test tests/cmsMapper.test.ts

import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { mapPostToArticle } from '../src/libs/cms/mapper.ts';

beforeEach(() => {
  process.env.PAYLOAD_URL = 'https://cms.test/';
});

const FULL = {
  id: 12,
  title: 'Service catalog',
  slug: 'service-catalog',
  description: 'About it',
  publishedAt: '2026-03-02T10:00:00.000Z',
  contentMarkdown: '# Hello\n\n![alt](/api/media/file/a.png)',
  readingTimeMinutes: 4,
  cover: { url: '/api/media/file/cover.png', alt: 'Cover', width: 1200, height: 630 },
  author: {
    id: 3,
    name: 'Jane Doe',
    slug: 'jane-doe',
    title: 'Engineer',
    isTeam: true,
    avatar: { url: '/api/media/file/jane.png', alt: 'Jane' },
  },
  category: { id: 1, name: 'Engineering', slug: 'engineering' },
  seo: {
    metaTitle: 'Meta',
    metaDescription: 'Meta desc',
    ogTitle: 'OG',
    ogDescription: 'OG desc',
    shareImage: { url: '/api/media/file/share.png' },
  },
};

test('maps a full post to the article shape with absolute media URLs', () => {
  const a = mapPostToArticle(FULL);
  assert.equal(a.documentId, '12');
  assert.equal(a.slug, 'service-catalog');
  assert.equal(a.originalPublishedAt, '2026-03-02T10:00:00.000Z');
  assert.equal(a.cover?.url, 'https://cms.test/api/media/file/cover.png');
  assert.equal(a.cover?.alternativeText, 'Cover');
  assert.equal(a.cover?.formats, undefined, 'Payload media has no image formats');
  assert.deepEqual(a.author, {
    documentId: '3',
    slug: 'jane-doe',
    name: 'Jane Doe',
    title: 'Engineer',
    isTeam: true,
    avatar: {
      url: 'https://cms.test/api/media/file/jane.png',
      alternativeText: 'Jane',
      width: undefined,
      height: undefined,
    },
  });
  assert.deepEqual(a.category, { name: 'Engineering', slug: 'engineering' });
  assert.equal(a.seo?.shareImage?.url, 'https://cms.test/api/media/file/share.png');
  assert.equal(a.readingTimeMinutes, 4);
});

test('exposes contentMarkdown as a single rich-text block', () => {
  const a = mapPostToArticle(FULL);
  assert.equal(a.blocks?.length, 1);
  assert.equal(a.blocks?.[0].__typename, 'ComponentSharedRichText');
  assert.equal(a.blocks?.[0].body, FULL.contentMarkdown);
});

test('omits blocks when there is no markdown (list responses)', () => {
  const a = mapPostToArticle({ ...FULL, contentMarkdown: undefined });
  assert.equal(a.blocks, undefined);
});

test('tolerates missing optional parts', () => {
  const a = mapPostToArticle({ id: 1, title: 'T', slug: 't' });
  assert.equal(a.cover, undefined);
  assert.equal(a.author, undefined);
  assert.equal(a.category, undefined);
  assert.equal(a.seo, undefined);
  assert.equal(a.description, undefined);
});

test('treats unpopulated relationships (bare ids) as absent', () => {
  const a = mapPostToArticle({ id: 1, title: 'T', slug: 't', cover: 5, author: 7, category: 2 });
  assert.equal(a.cover, undefined);
  assert.equal(a.author, undefined);
  assert.equal(a.category, undefined);
});

test('keeps already-absolute media URLs unchanged', () => {
  const a = mapPostToArticle({ ...FULL, cover: { url: 'https://cdn.test/x.png', alt: 'x' } });
  assert.equal(a.cover?.url, 'https://cdn.test/x.png');
});
