/**
 * Asset Utility Functions
 * Centralized helpers for asset type detection, formatting, and categorization
 */

/**
 * Ensure inline SVG markup carries intrinsic dimensions. When `width`/`height`
 * are known and the SVG root lacks them, they're injected so `<img>` consumers
 * get an intrinsic size — otherwise browsers treat a viewBox-only SVG as having
 * no dimensions (300×150 fallback, or 0×0 inside flex/`w-auto h-auto`
 * layouts), which makes the image invisible.
 *
 * Every path that hands inline SVG content to an `<img>` must go through this:
 * data URIs, the `/a/` proxy response and static-export files.
 */
export function withSvgIntrinsicSize(
  content: string,
  width?: number | null,
  height?: number | null
): string {
  if (!width || !height) return content;
  return content.replace(/<svg\b([^>]*)>/i, (match, attrs: string) => {
    const hasWidth = /\swidth\s*=/i.test(attrs);
    const hasHeight = /\sheight\s*=/i.test(attrs);
    if (hasWidth && hasHeight) return match;
    const injected = `${!hasWidth ? ` width="${width}"` : ''}${!hasHeight ? ` height="${height}"` : ''}`;
    return `<svg${injected}${attrs}>`;
  });
}

/**
 * Build a data URL for inline SVG content, with intrinsic dimensions injected
 * (see {@link withSvgIntrinsicSize}).
 */
export function buildSvgDataUrl(
  content: string,
  width?: number | null,
  height?: number | null
): string {
  return `data:image/svg+xml,${encodeURIComponent(withSvgIntrinsicSize(content, width, height))}`;
}

/**
 * Derive a CSS `aspect-ratio` value (e.g. `"24 / 24"`) from an inline icon SVG.
 *
 * Icon layers render the SVG at `width: 100%; height: 100%` of their
 * `[data-icon]` container. When the container has only one dimension set
 * (common after HTML import or manual edits) the other axis is `auto`, and an
 * inline-block box that shrink-wraps a 100%-sized child collapses to 0 —
 * making the icon invisible. Applying this aspect-ratio to the container lets
 * the missing axis resolve from the icon's true proportions while staying
 * inert when both width and height are explicitly set.
 *
 * Prefers the `viewBox`, falling back to numeric `width`/`height` attributes.
 * Returns null when no usable ratio can be determined.
 */
export function getSvgAspectRatioStyle(svgContent: string | null | undefined): string | null {
  if (!svgContent) return null;

  const viewBoxMatch = svgContent.match(
    /viewBox\s*=\s*["']\s*[\d.+-]+\s+[\d.+-]+\s+([\d.+-]+)\s+([\d.+-]+)\s*["']/i
  );
  if (viewBoxMatch) {
    const width = parseFloat(viewBoxMatch[1]);
    const height = parseFloat(viewBoxMatch[2]);
    if (Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0) {
      return `${width} / ${height}`;
    }
  }

  const svgTagMatch = svgContent.match(/<svg\b([^>]*)>/i);
  if (svgTagMatch) {
    const attrs = svgTagMatch[1];
    const widthAttr = attrs.match(/\bwidth\s*=\s*["']?\s*([\d.]+)/i);
    const heightAttr = attrs.match(/\bheight\s*=\s*["']?\s*([\d.]+)/i);
    if (widthAttr && heightAttr) {
      const width = parseFloat(widthAttr[1]);
      const height = parseFloat(heightAttr[1]);
      if (Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0) {
        return `${width} / ${height}`;
      }
    }
  }

  return null;
}

/**
 * Derive an inline icon SVG's intrinsic pixel size so a layer can adopt the
 * icon's real dimensions (instead of inheriting whatever box the previous icon
 * had). Prefers numeric `width`/`height` attributes, falling back to the
 * `viewBox` extents. Returns null when no usable pixel size can be determined
 * (e.g. percentage/`em` dimensions or a missing viewBox).
 */
export function getSvgIntrinsicSize(
  svgContent: string | null | undefined
): { width: number; height: number } | null {
  if (!svgContent) return null;

  const svgTagMatch = svgContent.match(/<svg\b([^>]*)>/i);
  if (svgTagMatch) {
    const attrs = svgTagMatch[1];
    // Only accept bare numbers or explicit px — skip %, em, rem, etc.
    const widthAttr = attrs.match(/\bwidth\s*=\s*["']?\s*([\d.]+)\s*(px)?["'\s>]/i);
    const heightAttr = attrs.match(/\bheight\s*=\s*["']?\s*([\d.]+)\s*(px)?["'\s>]/i);
    if (widthAttr && heightAttr) {
      const width = Math.round(parseFloat(widthAttr[1]));
      const height = Math.round(parseFloat(heightAttr[1]));
      if (Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0) {
        return { width, height };
      }
    }
  }

  const viewBoxMatch = svgContent.match(
    /viewBox\s*=\s*["']\s*[\d.+-]+\s+[\d.+-]+\s+([\d.+-]+)\s+([\d.+-]+)\s*["']/i
  );
  if (viewBoxMatch) {
    const width = Math.round(parseFloat(viewBoxMatch[1]));
    const height = Math.round(parseFloat(viewBoxMatch[2]));
    if (Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0) {
      return { width, height };
    }
  }

  return null;
}

import type { Asset, AssetCategory, AssetCategoryFilter, Layer, Component, ComponentVariable } from '@/types';
import {
  ADDITIONAL_UPLOAD_MIME_TYPES,
  ASSET_CATEGORIES,
  ASSET_EXTENSION_MIME_TYPES,
  ALLOWED_MIME_TYPES,
  DEFAULT_ASSETS,
  getAcceptString,
} from './asset-constants';
import { isAssetVariable, getAssetId } from '@/lib/variable-utils';
import { applyComponentOverrides } from '@/lib/resolve-components';
import { uuidToBase62, mimeToExtension } from '@/lib/convertion-utils';
import { sanitizeSlug } from '@/lib/page-utils';
import { isValidUUID } from '@/lib/utils';

// Re-export constants for backward compatibility
export { ASSET_CATEGORIES, ALLOWED_MIME_TYPES, DEFAULT_ASSETS, getAcceptString };

/**
 * Check if an asset matches the specified category based on MIME type
 * Always uses ALLOWED_MIME_TYPES for consistency across all categories
 *
 * @param mimeType - The MIME type to check
 * @param category - The asset category to check against ('images', 'videos', 'audio', 'documents', 'icons')
 * @returns True if the MIME type matches the specified asset category
 *
 * @example
 * isAssetOfType('image/png', 'images') // true
 * isAssetOfType('image/svg+xml', 'icons') // true
 * isAssetOfType('video/mp4', 'videos') // true
 * isAssetOfType('application/pdf', 'documents') // true
 */
export function isAssetOfType(
  mimeType: string | undefined | null,
  category: AssetCategory
): boolean {
  if (!mimeType) return false;
  return ALLOWED_MIME_TYPES[category].includes(mimeType);
}

/** Lowercased MIME type without parameters (`Image/SVG+XML; charset=utf-8` → `image/svg+xml`). */
export function normalizeMimeType(mimeType: string | null | undefined): string {
  return (mimeType || '').split(';')[0].trim().toLowerCase();
}

const ALLOWED_ASSET_MIME_TYPES = new Set([...Object.values(ALLOWED_MIME_TYPES).flat(), ...ADDITIONAL_UPLOAD_MIME_TYPES]);
const GENERIC_MIME_TYPES = new Set(['', 'application/octet-stream', 'binary/octet-stream']);

/**
 * Resolve the MIME type to store for an uploaded file. Types from
 * `ALLOWED_MIME_TYPES` and `ADDITIONAL_UPLOAD_MIME_TYPES` are kept; generic
 * ones are inferred from the file extension. Returns null for anything else
 * (HTML, XML, …).
 */
export function resolveUploadMimeType(
  mimeType: string | null | undefined,
  filename?: string | null
): string | null {
  const normalized = normalizeMimeType(mimeType);
  if (ALLOWED_ASSET_MIME_TYPES.has(normalized)) return normalized;
  if (!GENERIC_MIME_TYPES.has(normalized) || !filename?.includes('.')) return null;
  const extension = filename.split('.').pop()?.toLowerCase() || '';
  return ASSET_EXTENSION_MIME_TYPES[extension] ?? null;
}

const CATEGORY_UPLOAD_LABELS: Record<AssetCategory, string> = {
  images: 'image',
  videos: 'video',
  audio: 'audio',
  documents: 'document',
  icons: 'icon',
};

/**
 * Validate an upload's MIME type: it must resolve to an allowed asset type
 * (see {@link resolveUploadMimeType}) and, when a known category is given,
 * belong to it. Returns an error message if invalid, or null if valid.
 */
export function validateCategoryMimeType(
  mimeType: string,
  category: string | null | undefined,
  filename?: string | null
): string | null {
  const resolved = resolveUploadMimeType(mimeType, filename);
  if (!resolved) return 'This file type is not supported';

  if (!category || !(category in CATEGORY_UPLOAD_LABELS)) return null;

  const assetCategory = category as AssetCategory;
  if (!isAssetOfType(resolved, assetCategory)) {
    return `Only ${CATEGORY_UPLOAD_LABELS[assetCategory]} files are allowed`;
  }

  return null;
}

// Category to label mapping
const CATEGORY_LABELS: Record<AssetCategory, string> = {
  icons: 'Icon',
  images: 'Image',
  videos: 'Video',
  audio: 'Audio',
  documents: 'Document',
};

/**
 * Get a human-readable asset type label
 * Optimized to use getAssetCategoryFromMimeType instead of multiple isAssetOfType calls
 */
export function getAssetTypeLabel(mimeType: string | undefined | null): string {
  if (!mimeType) return 'Unknown';
  const category = getAssetCategoryFromMimeType(mimeType);
  return category ? CATEGORY_LABELS[category] : 'File';
}

// Category to icon name mapping
const CATEGORY_ICONS: Record<AssetCategory, string> = {
  icons: 'icon',
  images: 'image',
  videos: 'video',
  audio: 'audio',
  documents: 'file-text',
};

/**
 * Get icon name for an asset type based on MIME type
 * Optimized to use getAssetCategoryFromMimeType instead of multiple isAssetOfType calls
 */
export function getAssetIcon(mimeType: string | undefined | null): string {
  if (!mimeType) return 'file-text';
  const category = getAssetCategoryFromMimeType(mimeType);
  return category ? CATEGORY_ICONS[category] : 'file-text';
}

/**
 * Get asset category from MIME type
 * Returns the category that matches the MIME type, or null if no match
 * Optimized to check categories in order of specificity (icons first, then by prefix, then by ALLOWED_MIME_TYPES)
 *
 * @param mimeType - The MIME type to check
 * @returns The asset category ('images', 'videos', 'audio', 'documents', 'icons') or null if unknown
 *
 * @example
 * getAssetCategoryFromMimeType('image/png') // 'images'
 * getAssetCategoryFromMimeType('image/svg+xml') // 'icons'
 * getAssetCategoryFromMimeType('video/mp4') // 'videos'
 * getAssetCategoryFromMimeType('unknown/type') // null
 */
export function getAssetCategoryFromMimeType(
  mimeType: string | undefined | null
): AssetCategory | null {
  if (!mimeType) return null;

  // Check icons first (most specific, uses ALLOWED_MIME_TYPES)
  if (ALLOWED_MIME_TYPES.icons.includes(mimeType)) {
    return ASSET_CATEGORIES.ICONS;
  }

  // Check by prefix for faster matching (images, videos, audio)
  if (mimeType.startsWith('image/')) {
    return ASSET_CATEGORIES.IMAGES;
  }
  if (mimeType.startsWith('video/')) {
    return ASSET_CATEGORIES.VIDEOS;
  }
  if (mimeType.startsWith('audio/')) {
    return ASSET_CATEGORIES.AUDIO;
  }

  // Check documents (requires array lookup in ALLOWED_MIME_TYPES)
  if (ALLOWED_MIME_TYPES.documents.includes(mimeType)) {
    return ASSET_CATEGORIES.DOCUMENTS;
  }

  return null;
}

/**
 * Check if an asset matches the given category filter
 * Supports single category, array of categories, 'all', or null (shows all)
 */
export function matchesCategoryFilter(
  mimeType: string | undefined | null,
  filter: AssetCategoryFilter
): boolean {
  // Show all if filter is 'all' or null
  if (filter === 'all' || filter === null) {
    return true;
  }

  const assetCategory = getAssetCategoryFromMimeType(mimeType);
  if (!assetCategory) return false;

  // Single category
  if (typeof filter === 'string') {
    return assetCategory === filter;
  }

  // Array of categories
  return filter.includes(assetCategory);
}

/**
 * Normalize category filter to array format for internal use
 */
export function normalizeCategoryFilter(
  filter: AssetCategoryFilter
): AssetCategory[] | null {
  if (filter === 'all' || filter === null) {
    return null; // null means show all
  }
  if (typeof filter === 'string') {
    return [filter];
  }
  return filter;
}

/**
 * Format file size to human-readable format
 */
export function formatFileSize(bytes: number): string {
  if (bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${Math.round(bytes / Math.pow(k, i))} ${sizes[i]}`;
}

/**
 * Get file extension from mime type
 */
export function getFileExtension(mimeType: string): string {
  const parts = mimeType.split('/');
  return parts[1]?.toUpperCase() || 'FILE';
}

/**
 * File validation result type
 */
export interface FileValidationResult {
  isValid: boolean;
  error?: string;
}

/**
 * Validate an image file for upload
 * @param file - The file to validate
 * @param maxSizeMB - Maximum file size in megabytes (default: 10MB)
 * @returns Validation result with error message if invalid
 *
 * @example
 * const result = validateImageFile(file, 5);
 * if (!result.isValid) {
 *   console.error(result.error);
 * }
 */
export function validateImageFile(
  file: File,
  maxSizeMB: number = 10
): FileValidationResult {
  // Check file type
  if (!isAssetOfType(file.type, ASSET_CATEGORIES.IMAGES)) {
    return {
      isValid: false,
      error: 'Only image files are allowed',
    };
  }

  // Check file size
  const maxSizeBytes = maxSizeMB * 1024 * 1024;
  if (file.size > maxSizeBytes) {
    return {
      isValid: false,
      error: `File size must be less than ${maxSizeMB}MB`,
    };
  }

  return { isValid: true };
}

/**
 * Generate SEO-friendly proxy URL for an asset
 * Format: /a/{base62-id}/{slugified-name}.{ext}
 * Returns null for SVG/inline assets (no storage_path)
 */
export function getAssetProxyUrl(
  asset: { id: string; filename: string; mime_type: string; storage_path?: string | null }
): string | null {
  if (!asset.storage_path) return null;

  const hash = uuidToBase62(asset.id);
  const baseName = asset.filename.replace(/\.[^/.]+$/, '');
  const slug = sanitizeSlug(baseName) || 'file';
  const ext = mimeToExtension(asset.mime_type);

  return `/a/${hash}/${slug}.${ext}`;
}

/**
 * Inline-SVG assets (stored as `content`, no storage_path) up to this many
 * bytes of markup are embedded as data URIs; larger ones are served through
 * the `/a/` proxy instead.
 *
 * A data URI is repeated in every `<img>` that uses it AND again in the RSC
 * flight payload that hydrates the page, so a 300 KB illustration used twice
 * adds >1 MB to the HTML — far more than one cacheable request costs. Small
 * icons/logos stay inline where a round-trip would cost more than the bytes.
 */
export const INLINE_SVG_MAX_BYTES = 4096;

/** Minimal asset shape needed to resolve an inline-SVG asset to a URL. */
export interface InlineSvgAssetLike {
  id?: string;
  filename?: string;
  content?: string | null;
  content_hash?: string | null;
  width?: number | null;
  height?: number | null;
}

/**
 * 32-bit FNV-1a hash of a string, as 8 lowercase hex chars. Dependency-free so
 * it runs identically in the browser (canvas) and on the server (SSR, proxy).
 */
function fnv1a32Hex(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

/**
 * Cache-busting version for an inline-SVG asset's `/a/` URL.
 *
 * `/a/*` responses are cached immutably, so the version must change whenever
 * the served bytes change. The proxy serves `content` with the asset's
 * `width`/`height` injected (see {@link withSvgIntrinsicSize}), so both feed
 * the hash. Derived from the markup itself rather than `content_hash` because
 * many existing assets have no stored hash, and an unversioned URL can never
 * be busted once a browser has cached it. Returns null without content.
 */
export function getInlineSvgAssetVersion(
  asset: Pick<InlineSvgAssetLike, 'content' | 'width' | 'height'>,
): string | null {
  if (!asset.content) return null;
  return fnv1a32Hex(`${asset.content}|${asset.width ?? ''}|${asset.height ?? ''}`);
}

/**
 * Build the `/a/` proxy URL for an inline-SVG asset (one with `content` but no
 * storage_path). The proxy serves `content` with an `image/svg+xml` header.
 *
 * A `?v=` version (see {@link getInlineSvgAssetVersion}) is appended so edits
 * bust the immutable cache and let the proxy pick the row (draft vs published)
 * whose bytes match.
 */
export function getInlineSvgAssetUrl(
  asset: { id: string; filename: string } & Pick<InlineSvgAssetLike, 'content' | 'width' | 'height'>,
): string {
  const hash = uuidToBase62(asset.id);
  const slug = sanitizeSlug(asset.filename.replace(/\.[^/.]+$/, '')) || 'file';
  const version = getInlineSvgAssetVersion(asset);
  return `/a/${hash}/${slug}.svg${version ? `?v=${version}` : ''}`;
}

/**
 * Resolve an inline-SVG asset to something usable as an `<img src>`: a data
 * URI for small markup, the `/a/` proxy URL once it exceeds
 * `INLINE_SVG_MAX_BYTES`. Falls back to a data URI when the asset lacks the
 * id/filename needed to build a proxy URL. Returns null without content.
 */
export function resolveInlineSvgAssetSrc(asset: InlineSvgAssetLike): string | null {
  if (!asset.content) return null;
  if (asset.content.length <= INLINE_SVG_MAX_BYTES || !asset.id || !asset.filename) {
    return buildSvgDataUrl(asset.content, asset.width, asset.height);
  }
  return getInlineSvgAssetUrl({
    id: asset.id,
    filename: asset.filename,
    content: asset.content,
    width: asset.width,
    height: asset.height,
  });
}

/**
 * Map asset ids to a URL usable as a media `src`: the stored file's public URL,
 * or the resolved inline-SVG src for markup-only assets. Assets with neither are skipped.
 */
export function buildAssetUrlMap(
  assets: Iterable<Pick<Asset, 'id' | 'filename' | 'public_url' | 'content' | 'width' | 'height'>>,
): Record<string, string> {
  const urls: Record<string, string> = {};
  for (const asset of assets) {
    const url = asset.public_url || resolveInlineSvgAssetSrc(asset);
    if (url) urls[asset.id] = url;
  }
  return urls;
}

/**
 * Default max width applied to bitmap images served to the builder canvas.
 * Caps decoded image bitmaps so a 11k×6k hero doesn't allocate ~260 MB of
 * RGBA per copy in the iframe.
 */
const EDITOR_DEFAULT_IMAGE_WIDTH = 1920;
const EDITOR_DEFAULT_IMAGE_QUALITY = 80;

/**
 * Bitmap MIME types we want to size-cap through the proxy in the editor.
 * SVGs are skipped (vector, no decode cost) and videos/audio aren't bitmap
 * decoded at all. GIFs are skipped too — Sharp collapses animated GIFs to a
 * single static frame, so downscaling would kill the animation.
 */
function isBitmapImageMime(mimeType?: string | null): boolean {
  if (!mimeType) return false;
  if (!mimeType.startsWith('image/')) return false;
  if (mimeType === 'image/svg+xml') return false;
  if (mimeType === 'image/gif') return false;
  return true;
}

/**
 * Build an editor-optimized URL for a bitmap image asset. Routes through the
 * `/a/{hash}/{slug}.{ext}` proxy with `?width=&quality=` so Sharp can downscale
 * before the browser decodes the bitmap.
 *
 * Returns the asset's existing `public_url` unchanged when:
 *   - the asset isn't a bitmap image (SVG, video, document, …)
 *   - there's no `storage_path` (external/inline asset)
 *   - the URL has already been rewritten to the proxy by an upstream consumer
 */
export function getEditorImageUrl(
  asset: {
    id: string;
    filename: string;
    mime_type: string;
    storage_path?: string | null;
    public_url?: string | null;
  },
  maxWidth: number = EDITOR_DEFAULT_IMAGE_WIDTH,
  quality: number = EDITOR_DEFAULT_IMAGE_QUALITY
): string | null {
  const existing = asset.public_url ?? null;
  if (!isBitmapImageMime(asset.mime_type)) return existing;
  if (!asset.storage_path) return existing;

  const proxyBase = getAssetProxyUrl(asset);
  if (!proxyBase) return existing;

  // Avoid double-appending if `public_url` already routes through the proxy
  // (e.g. server pre-rewrote it). Re-append width to enforce the cap.
  return `${proxyBase}?width=${maxWidth}&quality=${quality}`;
}

/**
 * Check if a URL is an asset proxy URL (starts with /a/)
 */
function isProxyUrl(url: string): boolean {
  return url.startsWith('/a/');
}

/**
 * Cheap extension sniff for formats the proxy never resizes: animated GIFs
 * (Sharp would flatten them to one frame) and SVGs (vector — a `?width=`
 * ladder would just re-request the same file under nine URLs).
 */
function isNonResizableImageUrl(url: string): boolean {
  const path = url.split('?')[0].split('#')[0].toLowerCase();
  return path.endsWith('.gif') || path.endsWith('.svg');
}

/**
 * Check if a URL supports image transformation params.
 * GIFs and SVGs are excluded — see isNonResizableImageUrl.
 */
function isTransformableUrl(url: string): boolean {
  if (isNonResizableImageUrl(url)) return false;
  if (isProxyUrl(url)) return true;
  try {
    const urlObj = new URL(url);
    return urlObj.hostname.includes('supabase') || urlObj.pathname.includes('/storage/v1/object/public/');
  } catch {
    return false;
  }
}

/**
 * Generate optimized image URL with width and quality constraints.
 * Aspect ratio is preserved by the image service — only width caps the output.
 * @param url - Original image URL
 * @param width - Max width in pixels (default: 200)
 * @param quality - Image quality 0-100 (default: 80)
 * @returns Optimized URL with transformation parameters or original URL if not transformable
 */
export function getOptimizedImageUrl(
  url: string,
  width: number = 200,
  quality: number = 80
): string {
  if (!isTransformableUrl(url)) return url;

  try {
    if (isProxyUrl(url)) {
      // Use URL parsing against a dummy base so we can `.set()` rather than
      // append — the store may have already rewritten `public_url` to include
      // its own `width`/`quality`, and naive concatenation would emit them
      // twice (e.g. `?width=1920&quality=80&width=200&quality=80`).
      const proxyUrl = new URL(url, 'http://localhost');
      proxyUrl.searchParams.set('width', width.toString());
      proxyUrl.searchParams.set('quality', quality.toString());
      return `${proxyUrl.pathname}${proxyUrl.search}`;
    }

    const urlObj = new URL(url);
    urlObj.searchParams.set('width', width.toString());
    urlObj.searchParams.set('quality', quality.toString());
    return urlObj.toString();
  } catch {
    return url;
  }
}

/**
 * Generate responsive image srcset with multiple sizes
 * Creates optimized URLs for different viewport widths
 * @param url - Original image URL
 * @param sizes - Array of widths in pixels (default: see below)
 * @param quality - Image quality 0-100 (default: 85)
 * @param intrinsicWidth - Source image natural width. When provided, caps
 *   variants to it so descriptors match the file the proxy returns (Sharp
 *   runs with `withoutEnlargement: true`). Without this, a 1512px source
 *   with a `?width=1920 1920w` descriptor sends a 1512px file: browsers
 *   then compute `intrinsic = 1512 / (1920/1512) = 1190px` and render the
 *   image ~21% smaller than intended.
 * @returns Srcset string with multiple size options
 *
 * Default ladder: 320, 480, 640, 750, 828, 1080, 1280, 1536, 1920.
 * Picked to land within ~10% of the natural rendered size for every common
 * viewport × DPR combination — coarser ladders (e.g. 640 → 960 → 1280) made
 * mid-range phones download the next-bigger variant and wasted 20–30% of
 * the byte budget on hero images.
 *
 *   320 — tiny viewports / small thumbnails
 *   480 — older phones at 1x
 *   640 — medium phones, tablet portrait at 1x
 *   750 — iPhone SE/8 at 2x DPR (375 × 2)
 *   828 — iPhone XR/11 at 2x DPR (414 × 2)
 *  1080 — Pixel / Galaxy at 3x DPR (360 × 3)
 *  1280 — iPhone 12–15 at ~3x DPR (390–430 × 3)
 *  1536 — tablets at 2x DPR
 *  1920 — full-width desktop hero (cap — bigger variants get picked on
 *         retina laptops even when the rendered size is much smaller).
 *
 * @example
 * generateImageSrcset('https://supabase.co/storage/v1/object/public/assets/image.jpg')
 * // Returns: 'https://.../image.jpg?width=320&quality=85 320w, https://.../image.jpg?width=480&quality=85 480w, ...'
 */
export function generateImageSrcset(
  url: string,
  sizes: number[] = [320, 480, 640, 750, 828, 1080, 1280, 1536, 1920],
  quality: number = 85,
  intrinsicWidth?: number | null
): string {
  if (!isTransformableUrl(url)) return '';

  // Cap descriptors at the source's natural width when known and smaller than
  // our default top-end. This keeps `descriptor === file actual width` so the
  // browser's intrinsic-size math stays correct (see param docs above).
  let effectiveSizes = sizes;
  if (intrinsicWidth && intrinsicWidth > 0) {
    const maxDefault = sizes[sizes.length - 1];
    if (intrinsicWidth < maxDefault) {
      effectiveSizes = sizes.filter((w) => w < intrinsicWidth);
      effectiveSizes.push(intrinsicWidth);
    }
  }

  try {
    if (isProxyUrl(url)) {
      const baseUrl = url.split('?')[0];
      return effectiveSizes
        .map((width) => `${baseUrl}?width=${width}&quality=${quality} ${width}w`)
        .join(', ');
    }

    const srcsetEntries = effectiveSizes.map((width) => {
      const sizeUrl = new URL(url);
      sizeUrl.searchParams.set('width', width.toString());
      sizeUrl.searchParams.set('quality', quality.toString());
      sizeUrl.searchParams.set('resize', 'cover');
      return `${sizeUrl.toString()} ${width}w`;
    });

    return srcsetEntries.join(', ');
  } catch {
    return '';
  }
}

/** Returns the default responsive sizes attribute. */
export function getImageSizes(): string {
  return '100vw';
}

/**
 * Parse an image dimension attribute into a positive pixel value.
 * Accepts `"320"` or `"320px"`. Returns null for empty, zero, or non-numeric input,
 * preventing meaningless `width="0"` attributes from skewing srcset/sizes math.
 */
export function parseImageDimension(value: string | number | undefined | null): number | null {
  if (value == null) return null;
  const str = String(value).trim();
  if (!/^\d+(\.\d+)?(px)?$/i.test(str)) return null;
  const num = parseFloat(str.replace(/px$/i, ''));
  return num > 0 ? num : null;
}

/**
 * Build a responsive `sizes` attribute. With a known intrinsic width, browsers
 * pick a smaller srcset variant on desktop; without it, fall back to 100vw.
 */
export function buildImageSizes(intrinsicWidth: number | null): string {
  return intrinsicWidth ? `(max-width: 768px) 100vw, ${intrinsicWidth}px` : getImageSizes();
}

/**
 * Read an HTML attribute set on a layer. Custom attributes win over the
 * layer's own, as they do when rendered; names are case-insensitive.
 */
function getLayerHtmlAttribute(layer: Layer, name: string): string | undefined {
  for (const attributes of [layer.settings?.customAttributes, layer.attributes]) {
    for (const [key, value] of Object.entries(attributes || {})) {
      if (key.toLowerCase() !== name || typeof value !== 'string') continue;
      const trimmed = value.trim();
      if (trimmed) return trimmed;
    }
  }
  return undefined;
}

/** `sizes` set by the user on an image layer, else one built from its intrinsic width. */
export function getLayerImageSizes(layer: Layer, intrinsicWidth: number | null): string {
  return getLayerHtmlAttribute(layer, 'sizes') || buildImageSizes(intrinsicWidth);
}

// Semantic layer names whose descendant images are almost never the LCP
// (logos, menus, footer marks). Tracked via ancestor walk in
// `findLcpCandidateLayerId` so we don't accidentally prioritize a header
// logo over the actual hero image.
const NON_LCP_ANCESTOR_NAMES = new Set(['header', 'footer', 'nav']);

/**
 * Heuristic: is this resolved asset a vector graphic (SVG)?
 * SVGs are used overwhelmingly for logos / icons and should never be picked
 * as the LCP candidate. We trust `mimeType` when present and fall back to a
 * URL extension sniff for older callers that only pass `{ url, width }`.
 */
function isSvgAsset(asset: { mimeType?: string | null; url?: string | null } | undefined): boolean {
  if (!asset) return false;
  if (asset.mimeType && asset.mimeType.toLowerCase().includes('svg')) return true;
  if (asset.url) return isSvgUrl(asset.url);
  return false;
}

/** Cheap extension sniff: does the URL path end in `.svg`? */
function isSvgUrl(url: string): boolean {
  const path = url.split('?')[0].split('#')[0].toLowerCase();
  return path.endsWith('.svg');
}

/**
 * Best-effort URL extraction from an image layer's `src` variable when the
 * variable is a raw URL string (`dynamic_text` / `static_text`) rather than
 * an `AssetVariable`. Lets the LCP heuristic skip SVG logos that the user
 * pasted as a URL instead of selecting from the asset library.
 *
 * Returns undefined for variable shapes we can't resolve cheaply (e.g. CMS
 * field bindings) — those fall through to the existing checks.
 */
function getInlineImageUrl(srcVar: unknown): string | undefined {
  if (!srcVar || typeof srcVar !== 'object') return undefined;
  const v = srcVar as { type?: string; data?: { content?: unknown } };
  if (v.type !== 'dynamic_text' && v.type !== 'static_text') return undefined;
  const content = v.data?.content;
  return typeof content === 'string' ? content : undefined;
}

// Tailwind's numeric spacing scale: `w-10` = 10 × 0.25rem = 40px.
const TAILWIND_SPACING_PX = 4;
// Browser default root font size, used to convert rem/em lengths to px.
const ROOT_FONT_SIZE_PX = 16;

/**
 * Parse an absolute CSS length ("40px", "2.5rem", "40") into pixels.
 * Relative units (%, vw, auto, …) return null — they need layout to resolve.
 */
function parseCssLengthPx(value: string): number | null {
  const match = value.trim().match(/^(\d*\.?\d+)(px|rem|em)?$/i);
  if (!match) return null;
  const n = parseFloat(match[1]);
  if (isNaN(n)) return null;
  const unit = (match[2] || 'px').toLowerCase();
  return unit === 'px' ? n : n * ROOT_FONT_SIZE_PX;
}

/**
 * Resolve the value part of a Tailwind sizing utility (after `w-` / `size-` /
 * `max-w-`) into pixels. Handles arbitrary values (`[40px]`, `[2.5rem]`), the
 * numeric spacing scale (`10` → 40px) and `px`. Named values (`full`, `auto`,
 * `screen`, fractions) are fluid and return null.
 */
function tailwindSizeToPx(value: string): number | null {
  if (value.startsWith('[') && value.endsWith(']')) {
    return parseCssLengthPx(value.slice(1, -1));
  }
  if (value === 'px') return 1;
  if (/^\d*\.?\d+$/.test(value)) return parseFloat(value) * TAILWIND_SPACING_PX;
  return null;
}

/** True when a class carries a breakpoint or state variant (`md:`, `hover:`). */
function hasVariantPrefix(cls: string): boolean {
  const bracket = cls.indexOf('[');
  const head = bracket === -1 ? cls : cls.slice(0, bracket);
  return head.includes(':');
}

/**
 * Best-effort *rendered* desktop width of a layer in pixels.
 *
 * Reads the compiled Tailwind classes (`w-10`, `w-[40px]`, `size-10`,
 * `max-w-[40px]`) and falls back to `design.sizing` when present (draft /
 * preview — published pages strip `design` before render). Only unprefixed
 * (desktop) classes count; breakpoint and state variants are ignored. Later
 * classes win, matching Tailwind's cascade for same-property utilities.
 *
 * Returns null when the width is fluid (`w-full`, `w-1/2`, `%`, `vw`) or
 * not set — callers should treat null as "unknown", not "small".
 */
export function getRenderedWidthPx(layer: Layer): number | null {
  const classes = Array.isArray(layer.classes)
    ? layer.classes
    : (layer.classes || '').split(/\s+/);

  let width: number | null = null;
  let maxWidth: number | null = null;

  for (const cls of classes) {
    if (!cls || hasVariantPrefix(cls)) continue;

    if (cls.startsWith('max-w-')) {
      const px = tailwindSizeToPx(cls.slice(6));
      if (px !== null) maxWidth = px;
    } else if (cls.startsWith('size-')) {
      const px = tailwindSizeToPx(cls.slice(5));
      if (px !== null) width = px;
    } else if (cls.startsWith('w-')) {
      const px = tailwindSizeToPx(cls.slice(2));
      if (px !== null) width = px;
    }
  }

  const sizing = layer.design?.sizing;
  if (width === null && sizing?.width) {
    width = parseCssLengthPx(sizing.width);
  }
  if (maxWidth === null && sizing?.maxWidth) {
    maxWidth = parseCssLengthPx(sizing.maxWidth);
  }

  if (width !== null && maxWidth !== null) return Math.min(width, maxWidth);
  return width ?? maxWidth;
}

export interface LcpCandidate {
  layerId: string;
  /** Asset id of the candidate image, when backed by a static asset variable. */
  assetId?: string;
  layer: Layer;
}

/** First image layer in render order with `fetchpriority="high"`. */
function findHighPriorityImage(layers: Layer[]): Layer | null {
  for (const layer of layers) {
    if (layer.name === 'image' && getLayerHtmlAttribute(layer, 'fetchpriority')?.toLowerCase() === 'high') {
      return layer;
    }
    const found = layer.children ? findHighPriorityImage(layer.children) : null;
    if (found) return found;
  }
  return null;
}

/**
 * Find the LCP (Largest Contentful Paint) candidate for a given page tree.
 * Walks the tree in render order and returns the first `image`-named layer that:
 *   - is NOT a descendant of a `header`, `footer`, or `nav` layer (logos),
 *   - is NOT backed by an SVG asset (vector logos / icons),
 *   - does NOT render narrower than `minWidth` pixels (avatars, badges), and
 *   - has an effective intrinsic width unknown or at least `minWidth` pixels.
 *
 * Rendered width comes from the layer's compiled classes / `design.sizing`
 * (see {@link getRenderedWidthPx}); unknown (fluid) widths pass through.
 *
 * Intrinsic width resolution order:
 *   1. `layer.attributes.width` (parsed as int)
 *   2. Asset record width via `resolvedAssets[assetId]`
 *   3. Unknown — treat as candidate (best effort)
 *
 * A `fetchpriority` attribute overrides the guess: an image set to `high` is
 * always the candidate, and when the guessed image is set to `low` or `auto`
 * there is none. It does not move on to the next image, which sits even lower.
 *
 * Returns null if no qualifying image exists in the tree.
 */
export function findLcpCandidate(
  layers: Layer[],
  resolvedAssets?: Record<string, { width?: number | null; mimeType?: string | null; url?: string | null }>,
  minWidth: number = 200
): LcpCandidate | null {
  const parseWidth = (value: unknown): number | null => {
    if (typeof value === 'number' && !isNaN(value)) return value;
    if (typeof value !== 'string') return null;
    const match = value.match(/^\s*(\d+(?:\.\d+)?)/);
    if (!match) return null;
    const n = parseFloat(match[1]);
    return isNaN(n) ? null : n;
  };

  const visit = (layer: Layer, inNonLcpAncestor: boolean): LcpCandidate | null => {
    const inNonLcp = inNonLcpAncestor || NON_LCP_ANCESTOR_NAMES.has(layer.name);

    if (layer.name === 'image' && !inNonLcp) {
      const srcVar = layer.variables?.image?.src;
      const assetId = isAssetVariable(srcVar) ? getAssetId(srcVar) : undefined;
      const asset = assetId ? resolvedAssets?.[assetId] : undefined;

      // Some pages store the image URL directly as a `dynamic_text` /
      // `static_text` variable (e.g. pasted logo URL) rather than an
      // `AssetVariable`. Sniff the inline URL so SVG logos in that shape
      // are still skipped.
      const inlineUrl = !assetId ? getInlineImageUrl(srcVar) : undefined;

      // SVGs are vector logos / icons in practice — never the hero image.
      const isSvg = isSvgAsset(asset) || (inlineUrl ? isSvgUrl(inlineUrl) : false);

      // Rendered size beats intrinsic size: a 300px asset displayed at 40px
      // (avatar, social-proof logo) is never the LCP, and preloading it with
      // fetchpriority=high steals bandwidth from the real LCP — typically
      // hero text waiting on its webfont.
      const renderedWidth = getRenderedWidthPx(layer);
      const isTiny = renderedWidth !== null && renderedWidth < minWidth;

      if (!isSvg && !isTiny) {
        let width = parseWidth(layer.attributes?.width);
        if (width === null && asset?.width) {
          width = asset.width as number;
        }

        if (width === null || width >= minWidth) {
          return { layerId: layer.id, assetId: assetId || undefined, layer };
        }
      }
    }

    if (layer.children) {
      for (const child of layer.children) {
        const found = visit(child, inNonLcp);
        if (found) return found;
      }
    }

    return null;
  };

  const highPriority = findHighPriorityImage(layers);
  if (highPriority) {
    const srcVar = highPriority.variables?.image?.src;
    const assetId = isAssetVariable(srcVar) ? getAssetId(srcVar) : undefined;
    return { layerId: highPriority.id, assetId: assetId || undefined, layer: highPriority };
  }

  for (const layer of layers) {
    const found = visit(layer, false);
    if (found) {
      const priority = getLayerHtmlAttribute(found.layer, 'fetchpriority')?.toLowerCase();
      return priority === 'low' || priority === 'auto' ? null : found;
    }
  }

  return null;
}

/** @deprecated Use {@link findLcpCandidate}. Kept for callers that only need the id. */
export function findLcpCandidateLayerId(
  layers: Layer[],
  resolvedAssets?: Record<string, { width?: number | null; mimeType?: string | null; url?: string | null }>,
  minWidth: number = 200
): string | null {
  return findLcpCandidate(layers, resolvedAssets, minWidth)?.layerId ?? null;
}

// ==========================================
// Re-export folder utilities for backward compatibility
// ==========================================

export {
  flattenAssetFolderTree,
  hasChildFolders,
  rebuildAssetFolderTree,
  buildAssetFolderPath,
  isDescendantAssetFolder,
  type FlattenedAssetFolderNode,
} from './asset-folder-utils';

/**
 * Collect all asset IDs from a layer tree, including assets from:
 * - Layer variables (image, video, audio, icon, background image)
 * - Components embedded in rich-text content
 * - Component variable default values
 * - Component override values
 */
export function collectLayerAssetIds(
  layers: Layer[],
  components: Component[],
): Set<string> {
  const assetIds = new Set<string>();

  const addAssetId = (id: unknown) => {
    if (typeof id !== 'string' || !id) return;
    if (isValidUUID(id)) {
      assetIds.add(id);
    }
  };

  const addAssetVar = (v: any) => {
    if (isAssetVariable(v)) {
      const id = getAssetId(v);
      addAssetId(id);
    }
  };

  /** Find componentOverrides for a specific componentId within a Tiptap tree. */
  const findOverrides = (node: any, targetId: string): Layer['componentOverrides'] | undefined => {
    if (!node || typeof node !== 'object') return undefined;
    if (node.type === 'richTextComponent' && node.attrs?.componentId === targetId) {
      return node.attrs.componentOverrides ?? undefined;
    }
    if (Array.isArray(node.content)) {
      for (const child of node.content) {
        const found = findOverrides(child, targetId);
        if (found !== undefined) return found;
      }
    }
    return undefined;
  };

  /** Scan component overrides directly for asset IDs. */
  const scanOverrideAssets = (overrides: Layer['componentOverrides'], ancestors: Set<string>): void => {
    if (!overrides) return;
    for (const category of ['text', 'rich_text'] as const) {
      const textOverrides = overrides[category];
      if (!textOverrides) continue;
      for (const val of Object.values(textOverrides)) {
        const content = (val as any)?.data?.content;
        if (content && typeof content === 'object') {
          scanRichTextMarks(content);
          scanRichTextComponents(content, ancestors);
        }
      }
    }
    for (const category of ['image', 'icon', 'audio', 'video'] as const) {
      const overrideMap = overrides[category];
      if (!overrideMap) continue;
      for (const val of Object.values(overrideMap)) {
        const v = val as any;
        addAssetVar(v?.src);
        addAssetVar(v?.poster);
      }
    }
    if (overrides.link) {
      for (const val of Object.values(overrides.link)) {
        const v = val as any;
        addAssetId(v?.asset?.id);
      }
    }
  };

  /** Scan Tiptap JSON for embedded richTextComponent nodes and collect their asset IDs. */
  const scanRichTextComponents = (node: any, ancestors: Set<string>): void => {
    if (!node || typeof node !== 'object') return;
    if (node.type === 'richTextComponent' && node.attrs?.componentId) {
      const cid = node.attrs.componentId as string;
      if (!ancestors.has(cid)) {
        const childAncestors = new Set(ancestors);
        childAncestors.add(cid);
        const overrides = node.attrs.componentOverrides ?? undefined;
        scanOverrideAssets(overrides, childAncestors);

        // Use pre-resolved layers when available (SSR path with slimmed components)
        if (node.attrs._resolvedLayers?.length) {
          (node.attrs._resolvedLayers as any[]).forEach(l => scanLayer(l, childAncestors));
        } else {
          const comp = components.find(c => c.id === cid);
          if (comp?.layers?.length) {
            const resolved = applyComponentOverrides(comp.layers, overrides, comp.variables);
            resolved.forEach(l => scanLayer(l, childAncestors));
            scanVariableDefaults(comp.variables, childAncestors);
          }
        }
      }
    }
    if (Array.isArray(node.content)) {
      for (const child of node.content) {
        scanRichTextComponents(child, ancestors);
      }
    }
  };

  /** Scan rich-text marks for asset links and richTextImage nodes for asset IDs. */
  const scanRichTextMarks = (node: any): void => {
    if (!node || typeof node !== 'object') return;
    if (node.type === 'richTextImage' && node.attrs?.assetId) {
      addAssetId(node.attrs.assetId);
    }
    if (Array.isArray(node.marks)) {
      for (const mark of node.marks) {
        if (mark.type === 'richTextLink') {
          addAssetId(mark.attrs?.asset?.id);
        }
      }
    }
    if (Array.isArray(node.content)) {
      for (const child of node.content) scanRichTextMarks(child);
    }
  };

  /** Scan component variable default values for asset references. */
  const scanVariableDefaults = (variables: ComponentVariable[] | undefined, ancestors: Set<string>): void => {
    if (!variables?.length) return;
    for (const variable of variables) {
      const def = variable.default_value as any;
      if (!def) continue;
      addAssetVar(def.src);
      addAssetVar(def.poster);
      const content = def.data?.content;
      if (content && typeof content === 'object') {
        scanRichTextComponents(content, ancestors);
      }
    }
  };

  /** Recursively scan a single layer for asset IDs. */
  const scanLayer = (layer: Layer, ancestors?: Set<string>): void => {
    addAssetVar(layer.variables?.image?.src);
    addAssetVar(layer.variables?.video?.src);
    addAssetVar(layer.variables?.video?.poster);
    addAssetVar(layer.variables?.audio?.src);
    addAssetVar(layer.variables?.icon?.src);
    addAssetVar(layer.variables?.backgroundImage?.src);

    // Direct asset link
    const linkAssetId = layer.variables?.link?.asset?.id;
    addAssetId(linkAssetId);

    // Lightbox file assets (addAssetId guards non-string/non-UUID values,
    // so nested arrays or external URLs are safely ignored)
    if (Array.isArray(layer.settings?.lightbox?.files)) {
      for (const fileId of layer.settings.lightbox.files) {
        addAssetId(fileId);
      }
    }

    // Rich-text content: scan for asset links and embedded component assets
    const textVar = layer.variables?.text;
    if (textVar && 'data' in textVar && (textVar as any).data?.content) {
      const content = (textVar as any).data.content;
      scanRichTextMarks(content);
      scanRichTextComponents(content, ancestors ?? new Set<string>());
    }

    // Component override values
    scanOverrideAssets(layer.componentOverrides, ancestors ?? new Set<string>());

    // Component variable defaults
    if (layer.componentId) {
      const comp = components.find(c => c.id === layer.componentId);
      if (comp?.variables) {
        scanVariableDefaults(comp.variables, ancestors ?? new Set<string>());
      }
    }

    // Collection item values on resolved collection layers
    if (layer._collectionItemValues) {
      for (const value of Object.values(layer._collectionItemValues)) {
        if (typeof value === 'string') {
          if (isValidUUID(value)) {
            assetIds.add(value);
          } else if (value.startsWith('{')) {
            try {
              const parsed = JSON.parse(value);
              if (parsed?.type === 'asset' && parsed?.asset?.id && isValidUUID(parsed.asset.id)) {
                assetIds.add(parsed.asset.id);
              }
            } catch { /* not valid JSON, skip */ }
          }
        }
        // Scan rich_text values (Tiptap JSON) for embedded image assets
        if (value && typeof value === 'object' && (value as any).type === 'doc') {
          scanRichTextMarks(value);
        }
      }
    }

    if (layer.children) {
      layer.children.forEach(child => scanLayer(child, ancestors));
    }
  };

  layers.forEach(layer => scanLayer(layer));
  return assetIds;
}
