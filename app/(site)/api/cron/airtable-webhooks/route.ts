import { NextRequest, NextResponse } from 'next/server';
import { refreshActiveWebhooks } from '@/lib/apps/airtable/sync-service';
import { isAuthorizedCronRequest } from '@/lib/secret-auth';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

/**
 * GET /api/cron/airtable-webhooks
 * Daily cron to refresh Airtable webhooks before they expire.
 * Requires `Authorization: Bearer <CRON_SECRET>` (sent by Vercel Cron when CRON_SECRET is set).
 */
export async function GET(request: NextRequest) {
  if (!isAuthorizedCronRequest(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const result = await refreshActiveWebhooks();
    return NextResponse.json({ data: result });
  } catch (error) {
    console.error('[Cron] Airtable webhook refresh error:', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Failed to refresh webhooks' },
      { status: 500 }
    );
  }
}
