import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolvePublishedFlag } from '@/lib/published-data-access';

test('anonymous callers always read published data', () => {
  assert.equal(resolvePublishedFlag(false, false), true);
  assert.equal(resolvePublishedFlag(true, false), true);
  assert.equal(resolvePublishedFlag(undefined, false), true);
});

test('authenticated callers may read drafts', () => {
  assert.equal(resolvePublishedFlag(false, true), false);
  assert.equal(resolvePublishedFlag(true, true), true);
});

test('only a strict false requests drafts', () => {
  for (const value of ['false', 0, null, '', undefined]) {
    assert.equal(resolvePublishedFlag(value, true), true);
  }
});
