/**
 * Server-side role helpers for API routes.
 *
 * Authenticates the caller via Supabase session cookies and resolves
 * their role. Provides permission-check wrappers that return early
 * NextResponse errors so route handlers stay concise.
 */

import { getAuthUser } from '@/lib/supabase-auth';
import { getSupabaseAdmin } from '@/lib/supabase-server';
import { noCache } from '@/lib/api-response';
import { resolvePublishedFlag } from '@/lib/published-data-access';
import { resolveRole, canManageMembers as checkCanManage, type UserRole } from '@/lib/roles';

export interface CallerInfo {
  userId: string;
  role: UserRole;
}

/**
 * Authenticate the caller and resolve their role from app_metadata.
 * Returns null if not authenticated.
 */
export async function getCallerInfo(): Promise<CallerInfo | null> {
  const auth = await getAuthUser();
  if (!auth) return null;

  const role = resolveRole(auth.user.app_metadata?.role as string);
  return { userId: auth.user.id, role };
}

/**
 * Require an authenticated caller (any role).
 * Returns CallerInfo on success, or a 401 NextResponse on failure.
 */
export async function requireCaller() {
  const caller = await getCallerInfo();
  if (!caller) return noCache({ error: 'Not authenticated' }, 401);
  return caller;
}

/**
 * Require the caller to be owner or admin.
 * Returns CallerInfo on success, or a 401/403 NextResponse on failure.
 */
export async function requireManageMembers() {
  const caller = await getCallerInfo();
  if (!caller) return noCache({ error: 'Not authenticated' }, 401);
  if (!checkCanManage(caller.role)) return noCache({ error: 'Insufficient permissions' }, 403);
  return caller;
}

/**
 * Resolve the `published` flag sent to a public endpoint. Draft reads are
 * honored only for authenticated callers; everyone else gets published data.
 */
export async function resolvePublishedForCaller(requested: unknown): Promise<boolean> {
  if (requested !== false) return true;
  return resolvePublishedFlag(requested, (await getAuthUser()) !== null);
}

/**
 * Whether the configured Supabase project has at least one auth user,
 * i.e. the setup wizard has been completed.
 */
export async function hasAuthUsers(): Promise<boolean> {
  try {
    const client = await getSupabaseAdmin();
    if (!client) return false;

    const { data, error } = await client.auth.admin.listUsers({ page: 1, perPage: 1 });
    if (error) return false;
    return (data.users?.length ?? 0) > 0;
  } catch {
    return false;
  }
}
