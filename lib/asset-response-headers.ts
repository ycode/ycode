import { normalizeMimeType } from '@/lib/asset-utils';

/** CSP for SVG documents: no scripts or external loads, isolated origin. */
export const SVG_ASSET_CSP = "default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:; sandbox";

/** CSP for any other non-media asset opened as a document. */
export const DOCUMENT_ASSET_CSP = "default-src 'none'; style-src 'unsafe-inline'; sandbox";

/** How an asset of a given MIME type may be served from the site's own origin. */
export type AssetServeMode = 'inline' | 'svg' | 'attachment';

/**
 * Raster images, video, audio, fonts and PDF render inline; SVG renders inline
 * under {@link SVG_ASSET_CSP}; everything else is a sandboxed download.
 */
export function getAssetServeMode(mimeType: string | null | undefined): AssetServeMode {
  const type = normalizeMimeType(mimeType);
  if (type === 'image/svg+xml') return 'svg';
  if (type.includes('xml') || type.includes('svg')) return 'attachment';
  if (/^(image|video|audio|font)\//.test(type) || type === 'application/pdf') return 'inline';
  return 'attachment';
}

/**
 * Security headers for serving an uploaded asset: always `nosniff`, plus a
 * restrictive CSP and `attachment` disposition depending on the serve mode.
 */
export function getAssetSecurityHeaders(
  mimeType: string | null | undefined,
  filename?: string
): Record<string, string> {
  const headers: Record<string, string> = { 'X-Content-Type-Options': 'nosniff' };
  const mode = getAssetServeMode(mimeType);

  if (mode === 'svg') {
    headers['Content-Security-Policy'] = SVG_ASSET_CSP;
  } else if (mode === 'attachment') {
    headers['Content-Security-Policy'] = DOCUMENT_ASSET_CSP;
    headers['Content-Disposition'] = filename && /^[\w.-]+$/.test(filename)
      ? `attachment; filename="${filename}"`
      : 'attachment';
  }

  return headers;
}
