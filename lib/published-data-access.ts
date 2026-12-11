/**
 * Resolve the `published` flag of a public data request. Draft data
 * (`requested === false`) is only served to authenticated callers; any other
 * value, or an anonymous caller, reads published data.
 */
export function resolvePublishedFlag(requested: unknown, isAuthenticated: boolean): boolean {
  return !(requested === false && isAuthenticated);
}
