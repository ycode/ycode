import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isCurrentWarmRun, orderRoutesForWarming, runPaced } from '@/lib/cache-warm-utils';

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

test('warms the homepage first, then by path depth', () => {
  assert.deepEqual(
    orderRoutesForWarming(['blog/post-1', 'de/about', 'about', '', 'de', 'de/blog/post-1']),
    ['', 'about', 'de', 'blog/post-1', 'de/about', 'de/blog/post-1'],
  );
});

test('keeps the caller order within the same depth', () => {
  assert.deepEqual(
    orderRoutesForWarming(['pricing', 'about', 'blog/b', 'blog/a', 'fr/pricing']),
    ['pricing', 'about', 'blog/b', 'blog/a', 'fr/pricing'],
  );
});

test('does not modify the input', () => {
  const routes = ['a/b', ''];
  orderRoutesForWarming(routes);
  assert.deepEqual(routes, ['a/b', '']);
});

test('a hop of the stored run keeps warming', () => {
  assert.equal(isCurrentWarmRun('run-2', 'run-2'), true);
});

test('a hop of a replaced run stops', () => {
  assert.equal(isCurrentWarmRun('run-1', 'run-2'), false);
});

test('fails open without a run id or stored run', () => {
  assert.equal(isCurrentWarmRun(undefined, 'run-2'), true);
  assert.equal(isCurrentWarmRun('run-1', null), true);
  assert.equal(isCurrentWarmRun('run-1', ''), true);
});

test('runPaced runs every item and never exceeds the concurrency cap', async () => {
  let inFlight = 0;
  let peak = 0;
  const done: number[] = [];
  const leftover = await runPaced([1, 2, 3, 4, 5, 6], { concurrency: 2, intervalMs: 0, budgetMs: 1000 }, async (n) => {
    inFlight++;
    peak = Math.max(peak, inFlight);
    await wait(10);
    inFlight--;
    done.push(n);
  });
  assert.deepEqual(leftover, []);
  assert.deepEqual([...done].sort(), [1, 2, 3, 4, 5, 6]);
  assert.equal(peak, 2);
});

test('runPaced spaces task starts even when tasks finish instantly', async () => {
  const starts: number[] = [];
  await runPaced([1, 2, 3, 4], { concurrency: 4, intervalMs: 30, budgetMs: 1000 }, async () => {
    starts.push(Date.now());
  });
  for (let i = 1; i < starts.length; i++) {
    assert.ok(starts[i] - starts[i - 1] >= 25, `gap ${starts[i] - starts[i - 1]}ms`);
  }
});

test('runPaced returns the items not started within the budget', async () => {
  const leftover = await runPaced([1, 2, 3, 4, 5], { concurrency: 1, intervalMs: 40, budgetMs: 100 }, async () => {});
  assert.deepEqual(leftover, [4, 5]);
});

test('runPaced keeps going after a task fails', async () => {
  const done: number[] = [];
  await runPaced([1, 2, 3], { concurrency: 1, intervalMs: 0, budgetMs: 1000 }, async (n) => {
    if (n === 2) throw new Error('boom');
    done.push(n);
  });
  assert.deepEqual(done, [1, 3]);
});
