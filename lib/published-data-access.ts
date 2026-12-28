/**
 * Resolve the `published` flag of a public data request. Draft data
 * (`requested === false`) is only served to project members; any other value,
 * or any other caller, reads published data.
 */
export function resolvePublishedFlag(requested: unknown, isMember: boolean): boolean {
  return !(requested === false && isMember);
}
