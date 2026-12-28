import type { Knex } from 'knex';

/**
 * Remove direct table and file access for signed-in users.
 *
 * The original policies let any Supabase session read and write these tables
 * with the public key, bypassing the member roles checked by the API. The server
 * uses the service role, which skips policies, so the app doesn't need them.
 * Published content stays publicly readable.
 */

const TABLES = [
  'ai_chats', 'api_keys', 'app_settings', 'asset_folders', 'assets', 'collection_fields',
  'collection_imports', 'collection_item_values', 'collection_items', 'collections',
  'color_variables', 'components', 'fonts', 'form_submissions', 'global_variables',
  'layer_styles', 'locales', 'mcp_oauth_clients', 'mcp_tokens', 'page_folders', 'page_layers',
  'pages', 'settings', 'translations', 'versions', 'webhook_deliveries', 'webhooks',
];

const STORAGE_POLICIES = [
  'Authenticated users can upload assets',
  'Authenticated users can update assets',
  'Authenticated users can delete assets',
];

const PUBLISHED = 'is_published = true AND deleted_at IS NULL';

const PUBLISHED_PAGE_LAYERS = `${PUBLISHED} AND EXISTS (
  SELECT 1 FROM pages
  WHERE pages.id = page_layers.page_id AND pages.is_published = true AND pages.deleted_at IS NULL
)`;

const SIGNED_IN = 'uidISNOTNULL';

interface PolicyRow {
  schemaname: string;
  tablename: string;
  policyname: string;
  expression: string;
}

/** Reduce a policy expression to a form that doesn't depend on how Postgres prints it. */
function normalizeExpression(expression: string): string {
  return expression.replace(/\bSELECT\b|\bAS uid\b|\bauth\.|[()\s]/g, '');
}

export async function up(knex: Knex): Promise<void> {
  const { rows } = await knex.raw<{ rows: PolicyRow[] }>(`
    SELECT schemaname, tablename, policyname, COALESCE(qual, with_check, '') AS expression
    FROM pg_policies
    WHERE schemaname = 'public' OR (schemaname = 'storage' AND tablename = 'objects')
  `);

  // Only touch policies that exist: DROP POLICY locks the table even when there is
  // nothing to drop, and this can run again when a template is applied.
  for (const { schemaname, tablename, policyname, expression } of rows) {
    if (schemaname === 'storage') {
      if (STORAGE_POLICIES.includes(policyname)) {
        await knex.raw('DROP POLICY IF EXISTS ?? ON storage.objects', [policyname]);
      }
      continue;
    }

    if (!TABLES.includes(tablename)) continue;

    const normalized = normalizeExpression(expression);

    if (normalized === SIGNED_IN) {
      await knex.raw('DROP POLICY IF EXISTS ?? ON ??', [policyname, tablename]);
    } else if (normalized.endsWith(`OR${SIGNED_IN}`)) {
      const published = tablename === 'page_layers' ? PUBLISHED_PAGE_LAYERS : PUBLISHED;
      await knex.raw(`ALTER POLICY ?? ON ?? USING (${published})`, [policyname, tablename]);
    }
  }
}

export async function down(): Promise<void> {
  // Restoring the policies would reopen the tables to any signed-in user.
}
