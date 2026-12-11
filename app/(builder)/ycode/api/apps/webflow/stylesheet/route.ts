import { NextRequest } from 'next/server';
import { noCache } from '@/lib/api-response';
import { findWebflowStylesheetUrl } from '@/lib/apps/webflow/stylesheet-url';
import { BlockedUrlError, safeFetch } from '@/lib/safe-fetch';

export const dynamic = 'force-dynamic';
export const revalidate = 0;
// Outbound fetches go through Node's dns/http modules.
export const runtime = 'nodejs';

// Bound outbound fetches so a slow/hostile upstream can't stall a paste or
// exhaust memory. Published Webflow pages and their shared stylesheets are
// comfortably under these limits.
const FETCH_TIMEOUT_MS = 8_000;
const MAX_BYTES = 3 * 1024 * 1024; // 3MB

/**
 * GET /ycode/api/apps/webflow/stylesheet?site=<published site URL>
 *
 * Server-side proxy that auto-discovers a Webflow site's published stylesheet
 * from its live page. Fetching it from the builder directly would hit CORS;
 * routing through the server avoids that.
 *
 * We discover the URL from the page on every request rather than persisting it:
 * Webflow's shared CSS filename carries a content fingerprint that changes on
 * every republish, so a stored URL would go stale.
 */
export async function GET(request: NextRequest) {
  const site = request.nextUrl.searchParams.get('site');

  if (!site) {
    return noCache({ error: 'Provide a `site` parameter' }, 400);
  }

  try {
    const pageUrl = normalizeSiteUrl(site);
    if (!pageUrl) {
      return noCache({ error: 'Enter a valid published site URL' }, 400);
    }

    const html = await fetchText(pageUrl.toString());
    const stylesheetUrl = findWebflowStylesheetUrl(html);
    if (!stylesheetUrl) {
      return noCache(
        {
          error:
            'No Webflow stylesheet found on that page. Make sure the site is published and the URL is correct.',
        },
        404,
      );
    }

    const css = await fetchText(stylesheetUrl);
    return noCache({ data: { css, stylesheetUrl } });
  } catch (error) {
    if (error instanceof BlockedUrlError) {
      return noCache({ error: 'That site host is not allowed' }, 400);
    }
    console.error('Error fetching Webflow stylesheet:', error);
    return noCache(
      { error: error instanceof Error ? error.message : 'Failed to fetch stylesheet' },
      502,
    );
  }
}

// =============================================================================
// Helpers
// =============================================================================

/**
 * Normalize a user-entered site URL (bare domain or full URL) to an https URL
 * on the default port.
 */
function normalizeSiteUrl(input: string): URL | null {
  const trimmed = input.trim();
  if (!trimmed) return null;

  let parsed: URL;
  try {
    parsed = new URL(/^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
  } catch {
    return null;
  }

  // Always fetch over https and only allow web ports.
  parsed.protocol = 'https:';
  if (parsed.port && parsed.port !== '443') return null;

  return parsed;
}

/** Fetch a public URL as text within the time and size limits. */
async function fetchText(target: string): Promise<string> {
  const res = await safeFetch(target, { timeoutMs: FETCH_TIMEOUT_MS, maxBytes: MAX_BYTES });
  if (!res.ok) {
    throw new Error(`Upstream returned ${res.status}`);
  }
  return res.text();
}
