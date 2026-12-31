/** Codes for a table that does not exist: Postgres and PostgREST (not in its schema cache) */
const MISSING_TABLE_CODES = new Set(['42P01', 'PGRST205']);

/** True when a database error means the table does not exist, i.e. migrations have not run yet. */
export function isMissingTableError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null || !('code' in error)) return false;
  return typeof error.code === 'string' && MISSING_TABLE_CODES.has(error.code);
}
