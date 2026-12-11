import { test } from 'node:test';
import assert from 'node:assert/strict';
import { packTranslations, unpackTranslations } from '@/lib/translation-pack';
import type { Translation } from '@/types';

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
