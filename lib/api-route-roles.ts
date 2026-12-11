/**
 * Minimum member role required per builder API route.
 *
 * Pure (no server imports) so the proxy and unit tests can share it.
 */

import type { UserRole } from '@/lib/roles';

type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

interface ApiRouteRoleRule {
  /** `:name` matches one path segment; a trailing `*` matches the path itself and anything below it. */
  pattern: string;
  methods: readonly HttpMethod[] | 'ALL';
  /** `null` keeps the route open to every signed-in member and stops matching. */
  minRole: UserRole | null;
}

const WRITE: readonly HttpMethod[] = ['POST', 'PUT', 'PATCH', 'DELETE'];

/** Ordered rules; the first match wins. Unlisted routes are open to every signed-in member. */
const API_ROUTE_ROLE_RULES: readonly ApiRouteRoleRule[] = [
  // Destructive project operations
  { pattern: '/ycode/api/devtools/*', methods: 'ALL', minRole: 'owner' },

  // Stores deploy credentials
  { pattern: '/ycode/api/apps/static-export/*', methods: 'ALL', minRole: 'admin' },

  // Integrations, credentials and builder-only tools
  { pattern: '/ycode/api/ai/*', methods: 'ALL', minRole: 'designer' },
  { pattern: '/ycode/api/api-keys/*', methods: 'ALL', minRole: 'designer' },
  { pattern: '/ycode/api/apps/*', methods: 'ALL', minRole: 'designer' },
  { pattern: '/ycode/api/form-submissions/*', methods: 'ALL', minRole: 'designer' },
  { pattern: '/ycode/api/mcp-tokens/*', methods: 'ALL', minRole: 'designer' },
  { pattern: '/ycode/api/oauth/authorize', methods: ['POST'], minRole: 'designer' },
  { pattern: '/ycode/api/project/*', methods: 'ALL', minRole: 'designer' },
  { pattern: '/ycode/api/webhooks/*', methods: 'ALL', minRole: 'designer' },
  { pattern: '/api/templates/:id/apply', methods: ['POST'], minRole: 'designer' },
  { pattern: '/api/templates/export', methods: ['POST'], minRole: 'designer' },
  { pattern: '/api/templates/export-and-upload', methods: ['POST'], minRole: 'designer' },

  // Settings: content saves regenerate the builder preview CSS
  { pattern: '/ycode/api/settings/draft_css', methods: ['PUT'], minRole: null },
  { pattern: '/ycode/api/settings/email', methods: 'ALL', minRole: 'designer' },
  { pattern: '/ycode/api/settings/*', methods: WRITE, minRole: 'designer' },

  // Site structure and design
  { pattern: '/ycode/api/cache/clear-all', methods: ['POST'], minRole: 'designer' },
  { pattern: '/ycode/api/color-variables/*', methods: WRITE, minRole: 'designer' },
  { pattern: '/ycode/api/components/*', methods: WRITE, minRole: 'designer' },
  { pattern: '/ycode/api/folders/*', methods: WRITE, minRole: 'designer' },
  { pattern: '/ycode/api/fonts/*', methods: WRITE, minRole: 'designer' },
  { pattern: '/ycode/api/globals/*', methods: WRITE, minRole: 'designer' },
  { pattern: '/ycode/api/layer-styles/*', methods: WRITE, minRole: 'designer' },
  { pattern: '/ycode/api/layouts/*', methods: WRITE, minRole: 'designer' },
  { pattern: '/ycode/api/locales/*', methods: WRITE, minRole: 'designer' },
  { pattern: '/ycode/api/pages', methods: ['POST'], minRole: 'designer' },
  { pattern: '/ycode/api/pages/:id', methods: ['PUT', 'DELETE'], minRole: 'designer' },
  { pattern: '/ycode/api/pages/:id/duplicate', methods: ['POST'], minRole: 'designer' },
  { pattern: '/ycode/api/revert', methods: ['POST'], minRole: 'designer' },

  // CMS schema (items stay open to editors; collection PUT checks its body, see getMinRoleForCollectionUpdate)
  { pattern: '/ycode/api/collections', methods: ['POST'], minRole: 'designer' },
  { pattern: '/ycode/api/collections/:id', methods: ['DELETE'], minRole: 'designer' },
  { pattern: '/ycode/api/collections/:id/fields/*', methods: WRITE, minRole: 'designer' },
  { pattern: '/ycode/api/collections/:id/import', methods: ['POST'], minRole: 'designer' },
  { pattern: '/ycode/api/collections/import/process', methods: ['POST'], minRole: 'designer' },
  { pattern: '/ycode/api/collections/reorder', methods: ['PUT'], minRole: 'designer' },
  { pattern: '/ycode/api/collections/sample', methods: ['POST'], minRole: 'designer' },
];

function splitPath(path: string): string[] {
  return path.split('/').filter(Boolean);
}

/** Decode segments the way route matching does, so encoded paths can't dodge a rule. */
function decodeSegment(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

/** Whether `pathname` matches a rule pattern (see `ApiRouteRoleRule.pattern`). */
export function matchesRoutePattern(pathname: string, pattern: string): boolean {
  const pathSegments = splitPath(pathname).map(decodeSegment);
  const patternSegments = splitPath(pattern);
  const isWildcard = patternSegments[patternSegments.length - 1] === '*';
  const fixedSegments = isWildcard ? patternSegments.slice(0, -1) : patternSegments;

  if (isWildcard ? pathSegments.length < fixedSegments.length : pathSegments.length !== fixedSegments.length) {
    return false;
  }

  return fixedSegments.every((segment, index) => (
    segment.startsWith(':') || segment === pathSegments[index]
  ));
}

/** Collection settings editors may change from the CMS (sort order). */
const EDITOR_COLLECTION_UPDATE_KEYS = new Set(['sorting']);

/**
 * Minimum role for a collection update body: any field beyond the sort order
 * changes the schema and needs a designer.
 */
export function getMinRoleForCollectionUpdate(body: unknown): UserRole | null {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return 'designer';
  const keys = Object.keys(body);
  if (keys.length === 0) return null;
  return keys.every((key) => EDITOR_COLLECTION_UPDATE_KEYS.has(key)) ? null : 'designer';
}

/**
 * Minimum role required to call an API route, or null when any signed-in member may.
 */
export function getMinRoleForApiRoute(pathname: string, method: string): UserRole | null {
  const upperMethod = method.toUpperCase();

  const rule = API_ROUTE_ROLE_RULES.find((candidate) => (
    (candidate.methods === 'ALL' || candidate.methods.includes(upperMethod as HttpMethod))
    && matchesRoutePattern(pathname, candidate.pattern)
  ));

  return rule?.minRole ?? null;
}
