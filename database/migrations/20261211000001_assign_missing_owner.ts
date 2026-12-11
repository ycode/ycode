import type { Knex } from 'knex';

/**
 * Make the earliest user the owner when no owner exists and they have no role yet.
 *
 * Setup runs migrations before the first account is created, so the role
 * bootstrap migration could not reach that account.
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
}

export async function down(): Promise<void> {
  // Role assignments are not reverted.
}
