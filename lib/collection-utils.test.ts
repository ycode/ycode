import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hasCollectionValueChanges, pageSortedItemIds, shuffleBySeed } from '@/lib/collection-utils';

const TITLE = 'fld-title';
const BODY = 'fld-body';
const UPDATED_AT = 'fld-updated-at';

test('detects a changed value', () => {
  assert.equal(
    hasCollectionValueChanges(
      { [TITLE]: 'New title' },
      { [TITLE]: 'Old title' },
      UPDATED_AT,
    ),
    true,
  );
});

test('reports no change when every value is identical', () => {
  assert.equal(
    hasCollectionValueChanges(
      { [TITLE]: 'Same title', [BODY]: 'Same body' },
      { [TITLE]: 'Same title', [BODY]: 'Same body' },
      UPDATED_AT,
    ),
    false,
  );
});

test('ignores the auto-managed updated_at field', () => {
  assert.equal(
    hasCollectionValueChanges(
      { [TITLE]: 'Same title', [UPDATED_AT]: '2026-10-15T00:00:00.000Z' },
      { [TITLE]: 'Same title', [UPDATED_AT]: '2026-09-16T00:00:00.000Z' },
      UPDATED_AT,
    ),
    false,
  );
});

test('detects a change in a sibling field even when updated_at also differs', () => {
  assert.equal(
    hasCollectionValueChanges(
      { [TITLE]: 'New title', [UPDATED_AT]: '2026-10-15T00:00:00.000Z' },
      { [TITLE]: 'Old title', [UPDATED_AT]: '2026-09-16T00:00:00.000Z' },
      UPDATED_AT,
    ),
    true,
  );
});

test('treats null, undefined and empty string as equivalent', () => {
  assert.equal(hasCollectionValueChanges({ [TITLE]: null }, { [TITLE]: '' }), false);
  assert.equal(hasCollectionValueChanges({ [TITLE]: '' }, { [TITLE]: null }), false);
  assert.equal(hasCollectionValueChanges({ [TITLE]: null }, {}), false);
  assert.equal(hasCollectionValueChanges({ [TITLE]: '' }, {}), false);
});

test('detects clearing a value', () => {
  assert.equal(hasCollectionValueChanges({ [TITLE]: null }, { [TITLE]: 'Old title' }), true);
  assert.equal(hasCollectionValueChanges({ [TITLE]: '' }, { [TITLE]: 'Old title' }), true);
});

test('detects a value written to a field that has no stored row yet', () => {
  assert.equal(hasCollectionValueChanges({ [BODY]: 'First body' }, { [TITLE]: 'Title' }), true);
});

test('compares non-string values by their string form', () => {
  // The store compares raw input against stored strings, so 7 === '7'
  assert.equal(hasCollectionValueChanges({ [TITLE]: 7 }, { [TITLE]: '7' }), false);
  assert.equal(hasCollectionValueChanges({ [TITLE]: true }, { [TITLE]: 'true' }), false);
  assert.equal(hasCollectionValueChanges({ [TITLE]: 7 }, { [TITLE]: '8' }), true);
});

test('ignores stored fields that the save does not touch', () => {
  assert.equal(
    hasCollectionValueChanges({ [TITLE]: 'Same title' }, { [TITLE]: 'Same title', [BODY]: 'Untouched' }),
    false,
  );
});

test('reports no change for an empty save', () => {
  assert.equal(hasCollectionValueChanges({}, { [TITLE]: 'Title' }), false);
});

const IDS = Array.from({ length: 1500 }, (_, i) => `item-${i}`);

test('takes one page from a large list and counts the whole list', () => {
  const { pageIds, total } = pageSortedItemIds(IDS, { offset: 1490, limit: 20 });
  assert.deepEqual(pageIds, IDS.slice(1490));
  assert.equal(total, 1500);
});

test('caps the list before skipping its leading items', () => {
  const { pageIds, total } = pageSortedItemIds(IDS, { offset: 5, limit: 10, maxTotal: 12, baseOffset: 2 });
  assert.deepEqual(pageIds, IDS.slice(7, 12));
  assert.equal(total, 10);
});

test('returns everything from the offset when there is no limit', () => {
  assert.equal(pageSortedItemIds(IDS, { offset: 0 }).pageIds.length, 1500);
});

test('returns an empty page past the end', () => {
  assert.deepEqual(pageSortedItemIds(IDS, { offset: 10, limit: 10, maxTotal: 10 }), { pageIds: [], total: 10 });
  assert.deepEqual(pageSortedItemIds(['a'], { offset: 0, limit: 10, baseOffset: 3 }), { pageIds: [], total: 0 });
});

const shuffle = (ids: string[], seed: string) => shuffleBySeed(ids, seed, id => id);

test('shuffles the same way for the same seed, whatever the input order', () => {
  const shuffled = shuffle(IDS, 'seed-a');
  assert.deepEqual(shuffle([...IDS].reverse(), 'seed-a'), shuffled);
  assert.deepEqual([...shuffled].sort(), [...IDS].sort());
  assert.notDeepEqual(shuffled, IDS);
  assert.notDeepEqual(shuffle(IDS, 'seed-b'), shuffled);
});

test('keeps the relative order of a filtered subset', () => {
  const subset = IDS.filter((_, i) => i % 7 === 0);
  const expected = shuffle(IDS, 'seed-a').filter(id => subset.includes(id));
  assert.deepEqual(shuffle(subset, 'seed-a'), expected);
});

test('gives every item a fair chance of coming first', () => {
  const ids = IDS.slice(0, 10);
  const firsts = new Map<string, number>();
  for (let i = 0; i < 5000; i++) {
    const [first] = shuffle(ids, `seed-${i}`);
    firsts.set(first, (firsts.get(first) ?? 0) + 1);
  }
  for (const id of ids) {
    const count = firsts.get(id) ?? 0;
    assert.ok(count > 400 && count < 600, `${id} came first ${count} times`);
  }
});
