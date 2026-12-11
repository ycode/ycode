const WEBFLOW_ASSET_HOST_SUFFIXES = ['.website-files.com', '.webflow.com'];

/** True for https URLs served from Webflow's asset CDNs (e.g. `cdn.prod.website-files.com`). */
export function isWebflowAssetUrl(value: string): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.port) return false;
  const host = url.hostname.toLowerCase();
  return WEBFLOW_ASSET_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix));
}

/**
 * Find the Webflow shared stylesheet link in a published page's HTML.
 *
 * Webflow emits exactly one generated bundle named `*.webflow.shared.*.css`
 * (the global stylesheet that carries `:root` tokens, tag rules and site-wide
 * classes). Prefer that; only fall back to any other Webflow CDN `.css` when
 * the canonical bundle isn't present. URLs on other hosts are ignored.
 */
export function findWebflowStylesheetUrl(html: string): string | null {
  const matches = (html.match(/https:\/\/[^"'\s)<>]+\.css/gi) ?? []).filter(isWebflowAssetUrl);
  if (matches.length === 0) return null;
  return matches.find((m) => /\.webflow\.shared\.[^/]*\.css$/i.test(m)) ?? matches[0];
}
