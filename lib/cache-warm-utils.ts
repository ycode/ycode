/**
 * Order routes so the most visited URLs are warmed first: the homepage, then
 * shallow paths, then deeper ones. The warm chain stops at
 * CACHE_WARM_MAX_TOTAL, so whatever comes first is what gets warmed.
 *
 * The sort is stable, so callers can put default-locale pages before locale
 * variants and static pages before CMS items within the same depth.
 */
export function orderRoutesForWarming(routes: string[]): string[] {
  return routes
    .map((route, index) => ({ route, index, depth: route === '' ? 0 : route.split('/').length }))
    .sort((a, b) => a.depth - b.depth || a.index - b.index)
    .map(({ route }) => route);
}

export interface PacedRunOptions {
  /** Most tasks in flight at once. */
  concurrency: number;
  /** Minimum gap between two task starts, across all workers. */
  intervalMs: number;
  /** No task starts once this much time has passed. */
  budgetMs: number;
}

/**
 * Run `task` for each item with a concurrency cap and a minimum gap between
 * starts. Task errors are ignored.
 * @returns the items not started before the time budget ran out
 */
export async function runPaced<T>(
  items: T[],
  options: PacedRunOptions,
  task: (item: T) => Promise<unknown>,
): Promise<T[]> {
  const queue = [...items];
  const startedAt = Date.now();
  let nextStartAt = startedAt;

  const worker = async () => {
    while (queue.length > 0) {
      const now = Date.now();
      const startAt = Math.max(now, nextStartAt);
      if (startAt - startedAt >= options.budgetMs) return;
      nextStartAt = startAt + options.intervalMs;
      const item = queue.shift() as T;
      if (startAt > now) await new Promise((resolve) => setTimeout(resolve, startAt - now));
      await task(item).catch(() => null);
    }
  };

  await Promise.all(Array.from({ length: Math.max(1, options.concurrency) }, worker));
  return queue;
}

/**
 * Whether a warm chain hop still belongs to the newest run for its site.
 * Fails open: a hop without a run id (signed before this check existed) or a
 * site with no stored run keeps warming.
 */
export function isCurrentWarmRun(runId: string | null | undefined, storedRunId: unknown): boolean {
  if (!runId) return true;
  if (typeof storedRunId !== 'string' || storedRunId === '') return true;
  return runId === storedRunId;
}
