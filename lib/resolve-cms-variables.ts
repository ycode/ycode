/**
 * Resolve CMS Variables Utilities
 *
 * Utilities for resolving CMS field variables to actual values from collection items.
 *
 * This file contains both client-safe and server-only functions:
 * - Client-safe: resolveInlineVariables (re-exported from inline-variables.ts)
 * - Server-only: Asset resolution functions (require database access)
 */

import type { FieldVariable, CollectionItemWithValues, CollectionField, GlobalVariable } from '@/types';
import { isValidUUID } from '@/lib/utils';
import { getAssetProxyUrl } from '@/lib/asset-utils';
import { formatFieldValue } from '@/lib/cms-variables-utils';
import { GLOBALS_TOKEN_PREFIX, isAssetFieldType, isDateFieldType, isMultipleAssetField } from '@/lib/collection-field-utils';
import { parseCollectionLinkValue } from '@/lib/link-utils';
import { buildAbsoluteAssetUrl, getSiteBaseUrl } from '@/lib/url-utils';

// Re-export client-safe inline variable resolver
export { resolveInlineVariables } from '@/lib/inline-variables';

const PLACEHOLDER_REGEX = /\{\{([^}]+)\}\}/g;
const GLOBAL_PLACEHOLDER_REGEX = new RegExp(`\\{\\{\\s*${GLOBALS_TOKEN_PREFIX}\\.`);

/** True when custom code contains a `{{Globals.Name}}` placeholder. */
export function hasGlobalPlaceholder(code: string | null | undefined): boolean {
  return !!code && GLOBAL_PLACEHOLDER_REGEX.test(code);
}

/**
 * Value of a non-image global variable in custom code: links resolve to their
 * URL, rich text to plain text, everything else (dates included) stays raw.
 */
export function globalVariableCodeValue(global: Pick<GlobalVariable, 'type' | 'value'>): string {
  const value = global.value ?? '';
  if (global.type === 'rich_text') return formatFieldValue(value, 'rich_text');
  if (global.type === 'link') {
    const link = parseCollectionLinkValue(value);
    if (!link) return value.startsWith('{') ? '' : value;
    return link.type === 'url' ? link.url ?? '' : '';
  }
  return value;
}

/** Lazily resolves the site base URL once, memoized per resolution pass. */
type SiteBaseUrlResolver = () => Promise<string | null>;

/**
 * Options for placeholder resolution. `tenantId`/`primaryDomainUrl` are ignored
 * in single-tenant deployments and used by multi-tenant deployments to scope
 * data access and resolve the correct per-tenant absolute URLs.
 */
export interface ResolveCustomCodeOptions {
  tenantId?: string;
  primaryDomainUrl?: string | null;
  /** Global variables for `{{Globals.Name}}`; loaded on demand when omitted. */
  globals?: GlobalVariable[];
}

/**
 * Resolve the site's canonical base URL from settings + environment (SERVER-ONLY).
 */
async function resolveSiteBaseUrl(options: ResolveCustomCodeOptions): Promise<string | null> {
  const { getSettingByKey } = await import('@/lib/repositories/settingsRepository');
  const globalCanonicalUrl = await getSettingByKey('global_canonical_url', options.tenantId).catch(() => null);
  return getSiteBaseUrl({ globalCanonicalUrl, primaryDomainUrl: options.primaryDomainUrl });
}

/**
 * Resolve a single field's stored value to its display string.
 * Asset fields store the asset UUID, so they are resolved to an absolute public URL.
 */
async function resolveFieldDisplayValue(
  field: CollectionField,
  rawValue: string | undefined,
  isPublished: boolean,
  getBaseUrl: SiteBaseUrlResolver,
  tenantId?: string
): Promise<string> {
  if (rawValue == null) return '';

  if (isAssetFieldType(field.type) && !isMultipleAssetField(field)) {
    const url = await resolveImageUrl(String(rawValue), null, isPublished, tenantId);
    if (!url) return '';
    return buildAbsoluteAssetUrl(await getBaseUrl(), url) ?? url;
  }

  // Rich text is stored as a Tiptap object; serialize to plain text instead of
  // "[object Object]". Other field types keep their raw stored string so values
  // like ISO dates remain intact for JSON-LD and other custom code.
  if (field.type === 'rich_text') {
    return formatFieldValue(rawValue, field.type);
  }

  return String(rawValue);
}

/**
 * Resolve a dotted field path against a collection level, following reference
 * fields into their referenced items ({{Field}}, {{Ref.Field}}, {{Ref.Ref.Field}}).
 * Returns null when a field name is unknown (placeholder kept as-is).
 */
async function resolveFieldPath(
  segments: string[],
  fieldsByName: Map<string, CollectionField>,
  values: Record<string, string>,
  isPublished: boolean,
  getBaseUrl: SiteBaseUrlResolver,
  tenantId?: string
): Promise<string | null> {
  const field = fieldsByName.get(segments[0]);
  if (!field) return null;

  // Last segment: resolve to the field's display value (asset-aware).
  if (segments.length === 1) {
    return resolveFieldDisplayValue(field, values[field.id], isPublished, getBaseUrl, tenantId);
  }

  // Deeper segments require a single reference field to traverse.
  if (field.type !== 'reference' || !field.reference_collection_id) {
    return null;
  }

  const referencedItemId = values[field.id];
  if (!referencedItemId || typeof referencedItemId !== 'string' || !isValidUUID(referencedItemId)) {
    return '';
  }

  const { getFieldsByCollectionId } = await import('@/lib/repositories/collectionFieldRepository');
  const { getItemWithValues } = await import('@/lib/repositories/collectionItemRepository');

  const referencedItem = await getItemWithValues(referencedItemId, isPublished, tenantId);
  if (!referencedItem) return '';

  const referencedFields = await getFieldsByCollectionId(field.reference_collection_id, isPublished, undefined, tenantId);
  const referencedFieldsByName = new Map(referencedFields.map(refField => [refField.name, refField]));

  return resolveFieldPath(segments.slice(1), referencedFieldsByName, referencedItem.values, isPublished, getBaseUrl, tenantId);
}

/**
 * Resolve a single placeholder token to its value, or null to keep it as-is.
 * Supports top-level fields ({{Field}}) and reference paths ({{Ref.Field}}).
 */
async function resolvePlaceholderToken(
  token: string,
  collectionItem: CollectionItemWithValues,
  fieldsByName: Map<string, CollectionField>,
  isPublished: boolean,
  getBaseUrl: SiteBaseUrlResolver,
  tenantId?: string
): Promise<string | null> {
  const segments = token.split('.').map(segment => segment.trim());
  if (segments.some(segment => segment.length === 0)) return null;

  return resolveFieldPath(segments, fieldsByName, collectionItem.values, isPublished, getBaseUrl, tenantId);
}

/**
 * Return the item with its top-level date fields replaced by their raw stored
 * ISO values. Item date values are pre-formatted for display (e.g. "Aug 20,
 * 2026"), but custom code (JSON-LD, scripts) needs machine-readable ISO 8601.
 * Other values (including translated text) are preserved.
 */
async function withRawDateFieldValues(
  collectionItem: CollectionItemWithValues,
  fields: CollectionField[],
  isPublished: boolean,
  tenantId?: string
): Promise<CollectionItemWithValues> {
  const dateFieldIds = fields.filter(field => isDateFieldType(field.type)).map(field => field.id);
  if (dateFieldIds.length === 0) return collectionItem;

  const { getItemWithValues } = await import('@/lib/repositories/collectionItemRepository');
  const rawItem = await getItemWithValues(collectionItem.id, isPublished, tenantId);
  if (!rawItem) return collectionItem;

  const values = { ...collectionItem.values };
  for (const fieldId of dateFieldIds) {
    if (rawItem.values[fieldId] != null) values[fieldId] = rawItem.values[fieldId];
  }
  return { ...collectionItem, values };
}

/**
 * Resolve a `Globals.Name` token to the global's value, or null when no global
 * has that name. Image globals resolve to their absolute asset URL.
 */
async function resolveGlobalToken(
  token: string,
  globalsByName: Map<string, GlobalVariable>,
  isPublished: boolean,
  getBaseUrl: SiteBaseUrlResolver,
  tenantId?: string
): Promise<string | null> {
  const prefix = `${GLOBALS_TOKEN_PREFIX}.`;
  if (!token.startsWith(prefix)) return null;

  const global = globalsByName.get(token.slice(prefix.length).trim());
  if (!global) return null;

  if (global.type === 'image') {
    const url = global.value ? await resolveImageUrl(global.value, null, isPublished, tenantId) : null;
    if (!url) return '';
    return buildAbsoluteAssetUrl(await getBaseUrl(), url) ?? url;
  }

  return globalVariableCodeValue(global);
}

/**
 * Resolve {{FieldName}} and {{Globals.Name}} placeholders in custom code.
 * Asset fields resolve to their public URL and references support the
 * {{ReferenceField.NestedField}} syntax. Unknown names are left untouched.
 * Collection fields only apply when an item is given (dynamic pages).
 *
 * SERVER-ONLY: Requires collection fields and database access.
 */
export async function resolveCustomCodePlaceholders(
  code: string,
  collectionItem: CollectionItemWithValues | null | undefined,
  fields: CollectionField[],
  isPublished: boolean = false,
  options: ResolveCustomCodeOptions = {}
): Promise<string> {
  if (!code || !code.includes('{{')) return code;

  const hasItem = !!collectionItem?.values && fields.length > 0;
  let globals = options.globals ?? [];
  if (!options.globals && hasGlobalPlaceholder(code)) {
    const { getAllGlobalVariables } = await import('@/lib/repositories/globalVariableRepository');
    globals = await getAllGlobalVariables(isPublished, options.tenantId).catch(() => []);
  }
  if (!hasItem && globals.length === 0) return code;

  // Custom code emits machine-readable output, so resolve against raw ISO dates
  // rather than the display-formatted values used for on-page rendering.
  const effectiveItem = hasItem && collectionItem
    ? await withRawDateFieldValues(collectionItem, fields, isPublished, options.tenantId)
    : null;

  const fieldsByName = new Map(fields.map(field => [field.name, field]));
  const globalsByName = new Map(globals.map(global => [global.name.trim(), global]));

  // Resolve the site base URL at most once, and only when an asset placeholder
  // actually needs to be absolutized.
  let baseUrlPromise: Promise<string | null> | null = null;
  const getBaseUrl: SiteBaseUrlResolver = () => {
    if (!baseUrlPromise) baseUrlPromise = resolveSiteBaseUrl(options);
    return baseUrlPromise;
  };

  // Resolve each unique placeholder once (null = leave the placeholder untouched).
  const resolvedTokens = new Map<string, string | null>();
  for (const [, rawToken] of code.matchAll(PLACEHOLDER_REGEX)) {
    const token = rawToken.trim();
    if (resolvedTokens.has(token)) continue;
    let value = await resolveGlobalToken(token, globalsByName, isPublished, getBaseUrl, options.tenantId);
    if (value == null && effectiveItem) {
      value = await resolvePlaceholderToken(token, effectiveItem, fieldsByName, isPublished, getBaseUrl, options.tenantId);
    }
    resolvedTokens.set(token, value);
  }

  return code.replace(PLACEHOLDER_REGEX, (match, rawToken) => {
    const value = resolvedTokens.get(rawToken.trim());
    return value == null ? match : value;
  });
}

/**
 * SERVER-ONLY FUNCTIONS BELOW
 * These functions require database access and should only be imported server-side.
 * Import them conditionally or use dynamic imports in server components.
 */

/**
 * Resolve a FieldVariable to an asset URL (SERVER-ONLY)
 * Returns the public_url of the asset stored in the field, or null if not found
 *
 * SERVER-ONLY: Requires database access via getAssetById
 * @param isPublished - Whether to fetch published (true) or draft (false) asset (default: false)
 */
export async function resolveFieldVariableToAssetUrl(
  fieldVariable: FieldVariable,
  collectionItem: CollectionItemWithValues | null | undefined,
  isPublished: boolean = false,
  tenantId?: string
): Promise<string | null> {
  // Dynamic import to ensure server-only code is only loaded server-side
  const { getAssetById } = await import('@/lib/repositories/assetRepository');

  if (!collectionItem || !collectionItem.values) {
    return null;
  }

  const fieldId = fieldVariable.data.field_id;
  if (!fieldId) {
    return null;
  }
  const assetId = collectionItem.values[fieldId];

  if (!assetId || typeof assetId !== 'string') {
    return null;
  }

  // Validate that assetId is a valid UUID before attempting to fetch
  if (!isValidUUID(assetId)) {
    console.warn(`[resolveFieldVariableToAssetUrl] Invalid UUID format: ${assetId}`);
    return null;
  }

  const asset = await getAssetById(assetId, isPublished, tenantId);
  if (!asset) return null;
  return getAssetProxyUrl(asset) || asset.public_url || null;
}

/**
 * Resolve image field variable or asset ID to URL (SERVER-ONLY)
 * Handles both FieldVariable and string (asset ID) cases
 *
 * SERVER-ONLY: Requires database access via getAssetById
 * @param isPublished - Whether to fetch published (true) or draft (false) asset (default: false)
 */
export async function resolveImageUrl(
  image: string | FieldVariable | null,
  collectionItem: CollectionItemWithValues | null | undefined,
  isPublished: boolean = false,
  tenantId?: string
): Promise<string | null> {
  // Dynamic import to ensure server-only code is only loaded server-side
  const { getAssetById } = await import('@/lib/repositories/assetRepository');

  if (!image) {
    return null;
  }

  // If it's already a string (asset ID), validate UUID format before fetching
  if (typeof image === 'string') {
    // Validate that it's a valid UUID before attempting to fetch
    if (!isValidUUID(image)) {
      console.warn(`[resolveImageUrl] Invalid UUID format: ${image}`);
      return null;
    }

    const asset = await getAssetById(image, isPublished, tenantId);
    if (!asset) return null;
    return getAssetProxyUrl(asset) || asset.public_url || null;
  }

  // If it's a FieldVariable, resolve it
  if (image.type === 'field') {
    return await resolveFieldVariableToAssetUrl(image, collectionItem, isPublished, tenantId);
  }

  return null;
}
