/**
 * Escape HTML special characters to prevent XSS.
 * Shared utility used by page-fetcher, html-layer-converter, and emailService.
 */
export function escapeHtml(str: unknown): string {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

/**
 * Escape CSS inlined in a `<style>` element so it cannot close the element.
 * `<\/style` still reads as `</style` inside CSS strings.
 */
export function escapeStyleContent(css: unknown): string {
  return String(css ?? '').replace(/<\/(style)/gi, '<\\/$1');
}
