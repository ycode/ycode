import { test } from 'node:test';
import assert from 'node:assert/strict';
import { keyTranslations } from '@/lib/locale-runtime';
import { packPageTranslations, packTranslations, unpackPageTranslations, unpackTranslations } from '@/lib/translation-pack';
import type { Page, Translation } from '@/types';

const row = (overrides: Partial<Translation>): Translation => ({
  id: 'row-id',
  locale_id: 'fr',
  source_type: 'cms',
  source_id: 'item-1',
  content_key: 'field:key:slug',
  content_type: 'text',
  content_value: 'article-un',
  is_completed: true,
  is_published: true,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
  deleted_at: null,
  ...overrides,
});

test('round-trips the fields renderers read', () => {
  const rows = [
    row({}),
    row({ source_id: 'item-2', content_value: 'article-deux', is_completed: false }),
    row({ source_type: 'page', source_id: 'page-1', content_key: 'slug', content_value: 'a-propos' }),
    row({ source_type: 'component', source_id: 'c-1', content_key: 'layer:l-1:text', content_type: 'richtext', content_value: '{"type":"doc"}' }),
  ];

  const unpacked = unpackTranslations(packTranslations(rows));

  assert.deepEqual(
    unpacked,
    rows.map(({ locale_id, source_type, source_id, content_key, content_type, content_value, is_completed }) => (
      { locale_id, source_type, source_id, content_key, content_type, content_value, is_completed }
    )),
  );
});

test('stores rows sharing a content key in one group', () => {
  const packed = packTranslations([row({}), row({ source_id: 'item-2' }), row({ locale_id: 'de' })]);

  assert.equal(packed.length, 2);
  assert.deepEqual(packed[0].rows.map(([sourceId]) => sourceId), ['item-1', 'item-2']);
});

test('survives a JSON round trip', () => {
  const packed = packTranslations([row({}), row({ is_completed: false })]);

  assert.deepEqual(unpackTranslations(JSON.parse(JSON.stringify(packed))), unpackTranslations(packed));
});

const page = { id: 'page-1' } as Page;

test('page data keeps only slug rows and its own SEO rows', () => {
  const translations = keyTranslations([
    row({}),
    row({ source_type: 'page', source_id: 'page-1', content_key: 'seo:title', content_value: 'Titre' }),
    row({ source_type: 'page', source_id: 'page-2', content_key: 'seo:title', content_value: 'Autre' }),
    row({ source_type: 'page', source_id: 'page-1', content_key: 'layer:l-1:text', content_value: 'Bonjour' }),
  ]);

  const restored = unpackPageTranslations(JSON.parse(JSON.stringify(packPageTranslations({ page, translations }))));

  assert.deepEqual(Object.keys(restored.translations ?? {}).sort(), ['cms:item-1:field:key:slug', 'page:page-1:seo:title']);
  assert.equal(restored.translations?.['page:page-1:seo:title'].content_value, 'Titre');
  assert.deepEqual(restored.page, page);
});

test('page data without translations stays without them', () => {
  const data: { page: Page; translations?: Record<string, Translation> } = { page };

  assert.equal(unpackPageTranslations(packPageTranslations(data)).translations, undefined);
});

test('reads page data cached before translations were packed', () => {
  const translations = keyTranslations([row({})]);

  assert.equal(unpackPageTranslations({ page, translations } as never).translations, translations);
});
