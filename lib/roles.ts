/**
 * Shared role definitions and permission helpers.
 *
 * Role hierarchy: owner > admin > designer > editor
 */

export const ALL_ROLES = ['owner', 'admin', 'designer', 'editor'] as const;
export type UserRole = (typeof ALL_ROLES)[number];

export const ASSIGNABLE_ROLES = ['admin', 'designer', 'editor'] as const;
/** Role given to an invited member when none is chosen. */
export const DEFAULT_ROLE: UserRole = 'designer';

const ROLE_HIERARCHY: Record<UserRole, number> = {
  owner: 4,
  admin: 3,
  designer: 2,
  editor: 1,
};

/** Whether `role` is at least as privileged as `minRole`. No role never is. */
export function hasMinRole(role: UserRole | null, minRole: UserRole): boolean {
  return role !== null && (ROLE_HIERARCHY[role] ?? 0) >= ROLE_HIERARCHY[minRole];
}

/**
 * Validate a stored role. Returns null when it is missing or unknown, which means
 * no access: anyone can hold a session if sign-ups are open in Supabase.
 */
export function resolveRole(raw: unknown): UserRole | null {
  return ALL_ROLES.find((role) => role === raw) ?? null;
}

export function extractRoleFromUser(user: { app_metadata?: Record<string, unknown> } | null): UserRole | null {
  return resolveRole(user?.app_metadata?.role);
}

export function canManageMembers(role: UserRole | null): boolean {
  return hasMinRole(role, 'admin');
}

export function canEditStructure(role: UserRole | null): boolean {
  return hasMinRole(role, 'designer');
}

export function canManageSettings(role: UserRole | null): boolean {
  return hasMinRole(role, 'designer');
}
