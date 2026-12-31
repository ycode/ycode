import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isMissingTableError } from '@/lib/supabase-errors';

test('recognizes a missing table from Postgres and PostgREST', () => {
  assert.equal(isMissingTableError({ code: '42P01' }), true);
  assert.equal(isMissingTableError({ code: 'PGRST205' }), true);
});

test('does not treat other failures as a missing table', () => {
  for (const error of [{ code: 'PGRST116' }, { code: '57014' }, { code: '' }, new Error('fetch failed'), null, undefined]) {
    assert.equal(isMissingTableError(error), false);
  }
});
