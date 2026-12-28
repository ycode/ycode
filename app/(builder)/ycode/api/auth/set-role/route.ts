import { NextRequest } from 'next/server';
import { getSupabaseAdmin } from '@/lib/supabase-server';
import { noCache } from '@/lib/api-response';
import { isSoleAuthUser, requireSignedInUser } from '@/lib/roles-server';
import { ASSIGNABLE_ROLES, ALL_ROLES } from '@/lib/roles';

export const dynamic = 'force-dynamic';

/**
 * POST /ycode/api/auth/set-role
 *
 * Set a user's role in app_metadata via the Supabase Admin API.
 * The owner may change any other member's role. The `owner` role can only be
 * claimed by the sole user during first-run setup.
 */
export async function POST(request: NextRequest) {
  try {
    const result = await requireSignedInUser();
    if ('status' in result) return result;
    const caller = result;

    const body = await request.json();
    const { userId, role } = body;

    if (!userId || !role) {
      return noCache({ error: 'userId and role are required' }, 400);
    }

    if (!ALL_ROLES.includes(role)) {
      return noCache({ error: `Invalid role. Must be one of: ${ALL_ROLES.join(', ')}` }, 400);
    }

    if (role === 'owner') {
      if (userId !== caller.userId || !(await isSoleAuthUser(caller.userId))) {
        return noCache({ error: 'The owner role cannot be assigned' }, 403);
      }
    } else if (caller.role !== 'owner') {
      return noCache({ error: 'Only the owner can change roles' }, 403);
    } else if (!ASSIGNABLE_ROLES.includes(role)) {
      return noCache({ error: `Role must be one of: ${ASSIGNABLE_ROLES.join(', ')}` }, 400);
    }

    const client = await getSupabaseAdmin();
    if (!client) {
      return noCache({ error: 'Supabase not configured' }, 500);
    }

    if (role !== 'owner') {
      const { data: targetData } = await client.auth.admin.getUserById(userId);
      if (targetData?.user?.app_metadata?.role === 'owner') {
        return noCache({ error: 'Cannot change the owner\'s role' }, 400);
      }
    }

    const { error } = await client.auth.admin.updateUserById(userId, {
      app_metadata: { role },
    });

    if (error) {
      console.error('[set-role] Error:', error);
      return noCache({ error: error.message }, 400);
    }

    return noCache({ data: { success: true } });
  } catch (error) {
    console.error('[set-role] Unexpected error:', error);
    return noCache({ error: 'Failed to set role' }, 500);
  }
}
