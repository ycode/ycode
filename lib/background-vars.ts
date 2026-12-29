/**
 * Combine background image URL and gradient into a single CSS `background-image` value.
 * Returns comma-separated layers when both exist (image renders on top of gradient).
 */
export function combineBgValues(imageUrl?: string, gradient?: string): string {
  return [imageUrl, gradient].filter(Boolean).join(', ');
}

/**
 * Merge bgImageVars and bgGradientVars into a single record of combined CSS variable values.
 * Used by both client LayerRenderer and SSR page-fetcher.
 */
export function mergeStaticBgVars(
  imgVars?: Record<string, string>,
  gradVars?: Record<string, string>,
): Record<string, string> {
  const result: Record<string, string> = {};
  const allKeys = new Set([
    ...Object.keys(imgVars || {}),
    ...Object.keys(gradVars || {}),
  ]);
  for (const key of allKeys) {
    const combined = combineBgValues(imgVars?.[key], gradVars?.[key]);
    if (combined) result[key] = combined;
  }
  return result;
}
