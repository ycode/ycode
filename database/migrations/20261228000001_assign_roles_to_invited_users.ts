import type { Knex } from 'knex';

/**
 * Give existing members a role, now that users without one have no access.
 *
 * - The earliest user becomes owner when the project has no owner.
 * - Invited users become designer, the access they had without a role.
 *
 * Everyone else signed up on their own and is left for the owner to review.
 * `invited_at` is set by Supabase and can't be changed by the user.
 */
export async function up(knex: Knex): Promise<void> {
  await knex.raw(`
    UPDATE auth.users
    SET raw_app_meta_data = COALESCE(raw_app_meta_data, '{}'::jsonb) || '{"role": "owner"}'::jsonb
    WHERE id = (
      SELECT id FROM auth.users
      ORDER BY created_at ASC
      LIMIT 1
    )
    AND (raw_app_meta_data->>'role') IS NULL
    AND NOT EXISTS (
      SELECT 1 FROM auth.users WHERE raw_app_meta_data->>'role' = 'owner'
    )
  `);

  await knex.raw(`
    UPDATE auth.users
    SET raw_app_meta_data = COALESCE(raw_app_meta_data, '{}'::jsonb) || '{"role": "designer"}'::jsonb
    WHERE (raw_app_meta_data->>'role') IS NULL
      AND invited_at IS NOT NULL
  `);
}

export async function down(): Promise<void> {
  // Role assignments are not reverted.
}
