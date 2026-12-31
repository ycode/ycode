import { cache } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { escapeHtml } from '@/lib/escape-html';
import { getSupabaseAdmin } from '@/lib/supabase-server';
import { getKnexClient } from '@/lib/knex-client';
import { buildSlugPath, buildDynamicPageUrl, buildLocalizedDynamicPageUrl, detectLocaleFromPath, matchPageWithTranslatedSlugs, matchDynamicPageWithTranslatedSlugs, type PageRouteFields } from '@/lib/page-utils';
import { getItemWithValues, getItemValues, getItemsWithValuesByIds, getItemIdsByFieldValue, getItemsByCollectionId, getSlugsByItemIds } from '@/lib/repositories/collectionItemRepository';
import { getValuesByItemIds } from '@/lib/repositories/collectionItemValueRepository';
import { getFieldsByCollectionId } from '@/lib/repositories/collectionFieldRepository';
import { enrichItemsWithCountValues } from '@/lib/repositories/collectionCountRepository';
import { getLocaleScaffoldTranslations, getCmsTranslationsForItems, getPageTranslationsForLocale } from '@/lib/repositories/translationRepository';
import { getTranslatableKey, slimTranslations, translatePageCustomCode } from '@/lib/locale-runtime';
import { packPageTranslations, unpackPageTranslations, type CachedPageData } from '@/lib/translation-pack';
import type { Page, PageFolder, PageLayers, PageSettings, Component, ComponentVariable, CollectionItemWithValues, CollectionField, Layer, CollectionPaginationMeta, Translation, Locale } from '@/types';
import { getCollectionVariable, getClassesString, resolveFieldValue, evaluateVisibility, evaluateCondition, getLayerHtmlTag, filterDisabledSliderLayers, applyCustomAttributesToHtml, isTextContentLayer } from '@/lib/layer-utils';
import { isFieldVariable, isAssetVariable, createDynamicTextVariable, createDynamicRichTextVariable, createAssetVariable, getDynamicTextContent, getVariableStringValue, getAssetId, resolveDesignStyles } from '@/lib/variable-utils';
import { applyGridSpanBindings } from '@/lib/grid-span-binding-utils';
import { buildImageSizes, generateImageSrcset, getOptimizedImageUrl, getAssetProxyUrl, DEFAULT_ASSETS, collectLayerAssetIds, resolveInlineSvgAssetSrc, parseImageDimension, getSvgAspectRatioStyle } from '@/lib/asset-utils';
import { resolveComponents, applyComponentOverrides } from '@/lib/resolve-components';
import { createOnDemandComponentList, ensureReferencedComponents } from '@/lib/page-component-loader';
import { getComponentVariantLayers } from '@/lib/component-variant-utils';
import { isTiptapDoc, hasBlockElementsWithResolver, hasVariableNode, RESTRICTIVE_BLOCK_TAGS, getRichTextLayout, type RichTextLayout } from '@/lib/tiptap-utils';
import { castValue, createSortSeed, parseMultiReferenceValue, remapLayerIdsForCollectionItem, shuffleBySeed } from '@/lib/collection-utils';
import { isValidUUID } from '@/lib/utils';
import { DEFAULT_TEXT_STYLES, flattenTiptapParagraphs, getTextStyleClasses } from '@/lib/text-format-utils';

// Pagination context passed through to resolveCollectionLayers
export interface PaginationContext {
  // Map of layerId -> page number (defaults to 1 if not specified)
  pageNumbers?: Record<string, number>;
  // Default page number for all collection layers (from URL ?page=N)
  defaultPage?: number;
  // Public path of the current request (`/news`). Required to server-render
  // crawlable pagination links; omitted (e.g. in the editor) they stay buttons.
  basePath?: string;
  // Current query string, whose other params pagination links preserve
  queryString?: string;
}

import { resolveRefCollectionItemId, generateLinkHref, isLinkAtCollectionBoundary, isLinkToCurrentPage, parseCollectionLinkValue, extractCrossCollectionItemIds } from '@/lib/link-utils';
import type { LinkAssetLike, LinkResolutionContext } from '@/lib/link-utils';
import { getLinkSettingsFromMark } from '@/lib/tiptap-extensions/link-settings';
import { SWIPER_CLASS_MAP, SWIPER_DATA_ATTR_MAP, SLIDER_BUTTON_ARIA_LABELS, isSliderChromeButton } from '@/lib/slider-constants';
import { resolveInlineVariables, resolveInlineVariablesFromData } from '@/lib/inline-variables';
import { buildPaginationNumbers, getPaginationLayerKind, hasPaginationVariables, paginationTextVariableToTemplate, resolvePaginationTextVariable } from '@/lib/pagination-text-utils';
import { buildPaginationLinkAttrs, collectPaginationMeta, resolveCurrentPage } from '@/lib/pagination-url-utils';
import { formatFieldValue, resolveFieldFromSources } from '@/lib/cms-variables-utils';
import { buildLayerTranslationKey, getTranslationByKey, hasValidTranslationValue, getTranslationValue, injectTranslatedText, applyCmsTranslations, translateInstanceOverrides } from '@/lib/localisation-utils';
import { formatDateFieldsInItemValues } from '@/lib/date-format-utils';
import { getSettingByKey } from '@/lib/repositories/settingsRepository';
import { getAllGlobalVariables } from '@/lib/repositories/globalVariableRepository';
import { parseMultiAssetFieldValue, buildAssetVirtualValues } from '@/lib/multi-asset-utils';
import { combineBgValues, mergeStaticBgVars } from '@/lib/background-vars';
import { applyHiddenLayers, generateInitialAnimationCSS } from '@/lib/animation-utils';
import { getMapIframeProps, DEFAULT_MAP_SETTINGS } from '@/lib/map-utils';
import { getMapboxAccessToken, getGoogleMapsEmbedApiKey } from '@/lib/map-server';
import { getAssetsByIds } from '@/lib/repositories/assetRepository';
import { isVirtualAssetField, findDisplayField, hasDynamicDateRule, isDynamicDateCondition, buildGlobalsMetaMap, buildGlobalsValueMap, mergeGlobalsIntoFieldData, MULTI_ASSET_COLLECTION_ID, type GlobalFieldMeta } from '@/lib/collection-field-utils';
import { getDefaultFormatId, isFormatValidForFieldType } from '@/lib/variable-format-utils';
import type { DynamicVisibilityCondition, FieldVariable, AssetVariable, DynamicTextVariable, DynamicRichTextVariable, LinkSettings } from '@/types';
import type { DesignColorVariable, GlobalVariable } from '@/types';

// Cached map provider tokens for synchronous use inside layerToHtml.
// Set by ensureMapTokens() before HTML generation begins.
let _cachedMapboxToken: string | null = null;
let _cachedGoogleMapsEmbedKey: string | null = null;

async function ensureMapTokens(): Promise<void> {
  if (_cachedMapboxToken === null) {
    _cachedMapboxToken = (await getMapboxAccessToken()) || '';
  }
  if (_cachedGoogleMapsEmbedKey === null) {
    _cachedGoogleMapsEmbedKey = (await getGoogleMapsEmbedApiKey()) || '';
  }
}

/**
 * Create the appropriate variable for an asset field value.
 * Virtual fields (e.g., __asset_url) contain URLs directly, regular fields contain asset IDs.
 */
function createResolvedAssetVariable(
  fieldId: string,
  resolvedValue: string | null | undefined,
  fallback: FieldVariable
): FieldVariable | AssetVariable | DynamicTextVariable {
  if (!resolvedValue) return fallback;

  // A link/url field bound as a media source stores a serialized
  // CollectionLinkValue. Unwrap it to the underlying URL (literal src) or
  // asset id before building the variable; otherwise the JSON blob would be
  // treated as an asset id and fail to resolve.
  const linkValue = parseCollectionLinkValue(resolvedValue);
  if (linkValue) {
    if (linkValue.type === 'url') {
      return linkValue.url ? createDynamicTextVariable(linkValue.url) : fallback;
    }
    if (linkValue.type === 'asset') {
      return linkValue.asset?.id ? createAssetVariable(linkValue.asset.id) : fallback;
    }
    return fallback;
  }

  return isVirtualAssetField(fieldId)
    ? createDynamicTextVariable(resolvedValue)
    : createAssetVariable(resolvedValue);
}

/** Build a minimal collection item wrapper around raw field values for inline resolution. */
function buildMockCollectionItem(values: Record<string, string>): CollectionItemWithValues {
  return {
    id: 'temp',
    collection_id: 'temp',
    created_at: '',
    updated_at: '',
    deleted_at: null,
    manual_order: 0,
    is_published: true,
    is_publishable: true,
    content_hash: null,
    values,
  };
}

/**
 * Resolve inline variables inside an image alt's dynamic_text content.
 * Returns the original alt (or an empty alt) when there's nothing to resolve.
 */
function resolveImageAltVariable(
  altVar: DynamicTextVariable | undefined,
  resolveContent: (content: string) => string
): DynamicTextVariable {
  const content = altVar?.data?.content;
  if (altVar?.type === 'dynamic_text' && typeof content === 'string' && content.includes('<ycode-inline-variable>')) {
    return { type: 'dynamic_text', data: { content: resolveContent(content) } };
  }
  return altVar || createDynamicTextVariable('');
}

export interface PageData {
  page: Page;
  pageLayers: PageLayers;
  components: Component[];
  collectionItem?: CollectionItemWithValues; // For dynamic pages
  collectionFields?: CollectionField[]; // For dynamic pages
  /**
   * Ordered ids of every item in the dynamic page's collection, sorted by
   * `manual_order` ASC. Used to resolve `next-item` / `previous-item` link
   * keywords. Only set for dynamic pages.
   */
  pageCollectionSortedItemIds?: string[];
  /**
   * Map of `collection_item_id -> slug` for every item in
   * `pageCollectionSortedItemIds`. PageRenderer merges this into its slug
   * lookup so next/previous links can resolve to the correct URL even when
   * the neighbouring items are not otherwise referenced on the page.
   */
  pageCollectionSortedItemSlugs?: Record<string, string>;
  locale?: Locale | null; // Current locale (if detected from URL)
  availableLocales?: Locale[]; // All active locales for locale switcher
  translations?: Record<string, Translation>; // Translations for locale-aware URL generation
  /** Per-page CSS generated from this page's layers + resolved components. */
  generatedCss?: string | null;
}

/**
 * Strip heavy data from PageData to reduce serialized size for caching.
 * After the server-side resolution pipeline (resolveComponents → resolveCollectionLayers
 * → resolveRichTextCollections → resolveAllAssets), component layers are fully expanded
 * in the layer tree and rich-text embedded components have pre-resolved _resolvedLayers.
 * This strips component layers and pageLayers metadata that aren't needed downstream.
 */
export function slimPageData(data: PageData): PageData {
  return {
    ...data,
    pageLayers: { layers: data.pageLayers.layers || [] } as PageLayers,
    components: data.components.map(({ layers, ...rest }) => ({ ...rest, layers: [] }) as Component),
    generatedCss: data.generatedCss,
  };
}

export type PageDataCore = CachedPageData<Omit<PageData, 'pageLayers'>>;

/** Split page data into two data-cache entries, each under the 2 MB limit. */
export function splitPageData(data: PageData): { core: PageDataCore; layers: Layer[] } {
  const { pageLayers, ...rest } = slimPageData(data);
  return { core: packPageTranslations(rest), layers: pageLayers.layers || [] };
}

export function reassemblePageData(core: PageDataCore, layers: Layer[]): PageData {
  return { ...unpackPageTranslations<Omit<PageData, 'pageLayers'>>(core), pageLayers: { layers } as PageLayers };
}

/**
 * Order collection items the same way next/previous navigation should walk
 * them. When no setting is configured, falls back to the auto-generated
 * `id`-keyed field sorted ascending (1 → N) — the same default the page-
 * settings UI exposes. Field sorts compare numerically when both sides
 * parse as numbers, otherwise locale string compare.
 */
function sortItemsForNextPrevious<T extends { id: string; manual_order: number; values: Record<string, string> }>(
  items: T[],
  collectionFields: CollectionField[],
  settings?: { sort_by?: string; sort_order?: 'asc' | 'desc' }
): T[] {
  const idFieldId = collectionFields.find(f => f.key === 'id')?.id;
  const sortBy = settings?.sort_by || idFieldId || 'manual';
  const sortOrder = settings?.sort_order || 'asc';
  const direction = sortOrder === 'desc' ? -1 : 1;

  if (sortBy === 'manual') {
    return [...items].sort((a, b) => (a.manual_order - b.manual_order) * direction);
  }

  return [...items].sort((a, b) => {
    const aRaw = a.values[sortBy] ?? '';
    const bRaw = b.values[sortBy] ?? '';
    const aStr = String(aRaw);
    const bStr = String(bRaw);
    const aNum = aStr.trim() !== '' ? Number(aStr) : NaN;
    const bNum = bStr.trim() !== '' ? Number(bStr) : NaN;

    if (!isNaN(aNum) && !isNaN(bNum)) {
      return (aNum - bNum) * direction;
    }
    return aStr.localeCompare(bStr) * direction;
  });
}

/**
 * Match a URL path against a dynamic page pattern and extract the slug value
 * @param urlPath - The URL path (e.g., "/products/item-1")
 * @param patternPath - The pattern path with {slug} placeholder (e.g., "/products/{slug}")
 * @returns The extracted slug value or null if no match
 */
function matchDynamicPagePattern(urlPath: string, patternPath: string): string | null {
  // Replace {slug} with a regex capture group
  const patternRegex = patternPath.replace(/\{slug\}/g, '([^/]+)');
  const regex = new RegExp(`^${patternRegex}$`);
  const match = urlPath.match(regex);

  if (!match) {
    return null;
  }

  // Extract the slug value (first capture group)
  return match[1] || null;
}

/**
 * The locale scaffold, loaded once per request: the page data, its metadata
 * and the document head each load the locale's translations.
 */
const loadLocaleScaffold = cache(getLocaleScaffoldTranslations);

/**
 * Load translations for a locale from the database
 * @param localeCode - The locale code (e.g., "fr", "en")
 * @param isPublished - Whether to fetch published translations
 * @param knownLocales - Already-fetched locales for this publish state, to skip the locale lookup
 * @returns Map of translations keyed by translatable key (source_type:source_id:content_key)
 */
export async function loadTranslationsForLocale(
  localeCode: string,
  isPublished: boolean,
  tenantId?: string,
  knownLocales?: Locale[]
): Promise<{ locale: Locale | null; translations: Record<string, Translation> }> {
  try {
    const supabase = await getSupabaseAdmin(tenantId);

    if (!supabase) {
      return { locale: null, translations: {} };
    }

    const locale = knownLocales
      ? knownLocales.find(l => l.code === localeCode) ?? null
      : (await supabase
        .from('locales')
        .select('*')
        .eq('code', localeCode)
        .eq('is_published', isPublished)
        .is('deleted_at', null)
        .single()).data as Locale | null;

    if (!locale) {
      return { locale: null, translations: {} };
    }

    // Load the per-locale "scaffold" only: folder/component translations plus
    // page and CMS *slug* rows. This covers routing, component rendering and
    // URL generation. Page content (text, SEO, custom code) and CMS content
    // dominate large multilingual sites, so they are loaded on demand for the
    // rendered page (`ensurePageTranslations`) and items (`ensureCmsTranslations`).
    const scaffold = await loadLocaleScaffold(locale.id, isPublished, tenantId);

    const translationsMap: Record<string, Translation> = {};
    for (const translation of scaffold) {
      translationsMap[getTranslatableKey(translation)] = translation;
    }

    registerTranslationContext(translationsMap, locale.id, isPublished, tenantId);

    return { locale, translations: translationsMap };
  } catch (error) {
    console.error('Failed to load translations for locale:', localeCode, error);
    return { locale: null, translations: {} };
  }
}

// ── Scoped CMS translation augmentation ───────────────────────────────────
//
// `loadTranslationsForLocale` returns a scaffold map (no CMS *content*). Each
// server render path then augments that same map object in place with the CMS
// translations for exactly the collection items it materialises, so
// `applyCmsTranslations` finds them. The map identity is preserved as it is
// threaded through the render pipeline, so all holders observe the additions.
//
// Tracking the locale/publish/tenant + already-loaded item ids on a WeakMap
// keyed by the map object keeps render call sites free of extra plumbing.

interface TranslationLoadContext {
  localeId: string;
  isPublished: boolean;
  tenantId?: string;
  loadedItemIds: Set<string>;
  // In-flight loads keyed by item id. Concurrent resolutions of the same item
  // await the same fetch instead of skipping it before rows are merged.
  inFlight: Map<string, Promise<void>>;
  pageLoads: Map<string, Promise<void>>;
}

const translationLoadContexts = new WeakMap<object, TranslationLoadContext>();

/** Associate a freshly-built scaffold map with its locale loading context. */
function registerTranslationContext(
  translations: Record<string, Translation>,
  localeId: string,
  isPublished: boolean,
  tenantId?: string,
): void {
  translationLoadContexts.set(translations, {
    localeId,
    isPublished,
    tenantId,
    loadedItemIds: new Set(),
    inFlight: new Map(),
    pageLoads: new Map(),
  });
}

/**
 * Ensure the content translations of `pageId` (layer text, SEO, custom code)
 * are merged into a scaffold map from `loadTranslationsForLocale`. Concurrent
 * callers for the same page share one fetch. No-op without a registered context.
 */
export async function ensurePageTranslations(
  translations: Record<string, Translation> | null | undefined,
  pageId: string | null | undefined,
): Promise<void> {
  if (!translations || !pageId) return;
  const ctx = translationLoadContexts.get(translations);
  if (!ctx) return;

  let load = ctx.pageLoads.get(pageId);
  if (!load) {
    load = getPageTranslationsForLocale(ctx.localeId, ctx.isPublished, pageId, ctx.tenantId)
      .then((rows) => {
        for (const row of rows) {
          translations[getTranslatableKey(row)] = row;
        }
      })
      .catch((error) => {
        console.error('Failed to load page translations:', error);
      });
    ctx.pageLoads.set(pageId, load);
  }

  await load;
}

/**
 * Ensure CMS *content* translations for the given collection item IDs are
 * present in `translations`, fetching any that haven't been loaded yet and
 * merging them into the same map object.
 *
 * No-ops when the map has no registered context (e.g. default locale, or maps
 * built outside `loadTranslationsForLocale`) — in those cases the caller
 * either needs no translations or already holds the full set.
 */
export async function ensureCmsTranslations(
  translations: Record<string, Translation> | null | undefined,
  itemIds: Array<string | null | undefined>,
): Promise<void> {
  if (!translations) return;
  const ctx = translationLoadContexts.get(translations);
  if (!ctx) return;

  // Partition requested ids: those needing a fresh fetch vs. those already
  // being fetched by a concurrent caller (whose promise we must await).
  const toFetch: string[] = [];
  const waits: Promise<void>[] = [];
  for (const id of itemIds) {
    if (!id || ctx.loadedItemIds.has(id)) continue;
    const existing = ctx.inFlight.get(id);
    if (existing) {
      waits.push(existing);
    } else {
      toFetch.push(id);
    }
  }

  if (toFetch.length > 0) {
    // Mark loaded ids only AFTER rows are merged, so concurrent callers don't
    // run applyCmsTranslations against a map that hasn't received the rows yet.
    const loadPromise = (async () => {
      try {
        const rows = await getCmsTranslationsForItems(ctx.localeId, ctx.isPublished, toFetch, ctx.tenantId);
        for (const row of rows) {
          translations[getTranslatableKey(row)] = row;
        }
      } catch (error) {
        console.error('Failed to load scoped CMS translations:', error);
      } finally {
        for (const id of toFetch) {
          ctx.loadedItemIds.add(id);
          ctx.inFlight.delete(id);
        }
      }
    })();
    for (const id of toFetch) {
      ctx.inFlight.set(id, loadPromise);
    }
    waits.push(loadPromise);
  }

  if (waits.length > 0) {
    await Promise.all(waits);
  }
}

/**
 * Fetch collection item by slug field value (supports translated slugs)
 * @param collectionId - Collection UUID
 * @param slugFieldId - Field ID for the slug field
 * @param slugValue - The slug value to match (could be original or translated)
 * @param isPublished - Get draft (false) or published (true) version
 * @param collectionFields - Collection fields, or their pending load (needed to build translation keys)
 * @param locale - Current locale (for translated slug lookup)
 * @param translations - Translations map (for translated slug lookup)
 */
async function getCollectionItemBySlug(
  collectionId: string,
  slugFieldId: string,
  slugValue: string,
  isPublished: boolean,
  collectionFields?: CollectionField[] | Promise<CollectionField[]>,
  locale?: Locale | null,
  translations?: Record<string, Translation>,
  tenantId?: string
): Promise<CollectionItemWithValues | null> {
  try {
    const supabase = await getSupabaseAdmin(tenantId);

    if (!supabase) {
      return null;
    }

    // Verify the item belongs to the correct collection while its values load.
    // On the public path also require is_publishable so unpublished items can't resolve.
    const loadVerifiedItem = async (itemId: string): Promise<CollectionItemWithValues | null> => {
      let itemQuery = supabase
        .from('collection_items')
        .select('*')
        .eq('id', itemId)
        .eq('collection_id', collectionId)
        .eq('is_published', isPublished)
        .is('deleted_at', null);
      if (isPublished) itemQuery = itemQuery.eq('is_publishable', true);
      const [{ data: item, error: itemError }, values] = await Promise.all([
        itemQuery.single(),
        getItemValues(itemId, isPublished, tenantId),
      ]);
      if (itemError || !item) return null;
      return { ...item, values };
    };

    // Look up the original slug right away so it doesn't wait for the fields;
    // a translated match below still takes precedence.
    const originalItemIdLoad = supabase
      .from('collection_item_values')
      .select('item_id')
      .eq('field_id', slugFieldId)
      .eq('value', slugValue)
      .eq('is_published', isPublished)
      .is('deleted_at', null)
      .limit(1)
      .single()
      .then(({ data, error }) => (error || !data ? null : data.item_id as string));

    // If locale and translations are provided, try to find item by translated slug first
    if (locale && translations && collectionFields) {
      const slugField = (await collectionFields).find(f => f.id === slugFieldId);

      if (slugField) {
        // Build content_key for the slug field
        const contentKey = slugField.key
          ? `field:key:${slugField.key}`
          : `field:id:${slugField.id}`;

        // Search through translations to find which item has this translated slug
        for (const [translationKey, translation] of Object.entries(translations)) {
          // Translation key format: cms:{itemId}:{contentKey}
          if (translation.content_value === slugValue && translationKey.endsWith(contentKey)) {
            // Found the item via translation - return it with all values
            const item = await loadVerifiedItem(translation.source_id);
            if (item) return item;
          }
        }
      }
    }

    // Fall back to original slug lookup (no translation or translation not found)
    const originalItemId = await originalItemIdLoad;
    if (!originalItemId) {
      return null;
    }

    return await loadVerifiedItem(originalItemId);
  } catch (error) {
    console.error('Failed to fetch collection item by slug:', error);
    return null;
  }
}

/**
 * Fetch page by full path (including folders)
 * Works for both draft and published pages
 * Handles dynamic pages by matching URL patterns and fetching collection items
 * Supports localized URLs with translated slugs
 * @param slugPath - The URL path (may include locale prefix like "fr/products/item")
 * @param isPublished - Whether to fetch published or draft version
 * @param paginationContext - Optional pagination context with page numbers from URL
 */
async function fetchPageByPathInternal(
  slugPath: string,
  isPublished: boolean,
  paginationContext?: PaginationContext,
  tenantId?: string,
  options?: { resolveLayers?: boolean }
): Promise<PageData | null> {
  try {
    const resolveLayers = options?.resolveLayers !== false;
    const supabase = await getSupabaseAdmin(tenantId);

    if (!supabase) {
      console.error('Supabase not configured');
      return null;
    }

    // Fetch shared page lookup data in parallel. Pages are fetched slim for
    // URL matching; the matched page's full row is loaded once it is known.
    // Timezone also formats CMS dates in dynamic page metadata.
    const [{ data: availableLocales }, pages, { data: folders }, timezoneRaw] = await Promise.all([
      supabase.from('locales').select('*').eq('is_published', isPublished).is('deleted_at', null),
      fetchPageRoutes(supabase, isPublished),
      supabase.from('page_folders').select('*').eq('is_published', isPublished).is('deleted_at', null),
      getSettingByKey('timezone'),
    ]);
    const timezone = (timezoneRaw as string | null) || 'UTC';
    // Filled with only the components the rendered layers reference
    const components = resolveLayers ? createOnDemandComponentList(isPublished, tenantId) : [];

    const validLocaleCodes = availableLocales?.map(l => l.code) || [];
    const localeDetection = detectLocaleFromPath(slugPath, validLocaleCodes);
    const pathWithoutLocale = localeDetection?.remainingPath ?? slugPath;

    let translations: Record<string, Translation> | undefined;
    let detectedLocale: Locale | null = null;

    if (localeDetection) {
      const { locale, translations: trans } = await loadTranslationsForLocale(
        localeDetection.localeCode,
        isPublished,
        tenantId,
        (availableLocales as Locale[] | null) ?? undefined
      );
      detectedLocale = locale;
      translations = trans;
    }

    if (!pages || !folders) {
      return null;
    }

    const targetPath = pathWithoutLocale;

    // If path is empty after locale detection (e.g., "/fr/" -> "fr" -> ""),
    // try to fetch the homepage
    if (targetPath === '' && detectedLocale) {
      // Pass preloaded components and translations so CMS content is translated
      const homepageData = await fetchHomepage(isPublished, paginationContext, components, tenantId, translations);
      if (homepageData) {
        // Components and collection layers are already resolved by fetchHomepage
        // Apply translations for the detected locale
        let processedLayers = homepageData.pageLayers.layers || [];
        if (translations && Object.keys(translations).length > 0) {
          processedLayers = injectTranslatedText(processedLayers, homepageData.page.id, translations, { includeIncomplete: !isPublished });
        }

        // Resolve all AssetVariables to URLs server-side (prevents client-side API calls)
        const resolved = await resolveAllAssets(processedLayers, isPublished, components);
        processedLayers = resolved.layers;

        return {
          ...homepageData,
          pageLayers: {
            ...homepageData.pageLayers,
            layers: processedLayers,
          },
          components: homepageData.components,
          locale: detectedLocale,
          availableLocales: availableLocales as Locale[] || [],
          translations,
        };
      }
      return null;
    }

    // First, try to find an exact match (non-dynamic page)
    // Use translated slug matching if translations are available
    const matchingRoute = pages.find((page) => {
      if (page.is_dynamic) return false; // Skip dynamic pages for exact match

      // If we have translations, match using translated slugs
      if (translations) {
        return matchPageWithTranslatedSlugs(targetPath, page, folders as PageFolder[], translations);
      }

      // Otherwise, use default slug matching
      const fullPath = buildSlugPath(page, folders as PageFolder[], 'page');
      return fullPath === `/${targetPath}`;
    });

    // If no exact match, try dynamic pages
    if (!matchingRoute) {
      // Find all dynamic pages and check if URL matches their pattern
      const dynamicPages = pages.filter((page) => page.is_dynamic);

      for (const dynamicPage of dynamicPages) {
        let extractedSlug: string | null = null;

        // Match using translated slugs if available
        if (translations) {
          extractedSlug = matchDynamicPageWithTranslatedSlugs(
            targetPath,
            dynamicPage,
            folders as PageFolder[],
            translations
          );
        } else {
          // Use default slug matching
          const patternPath = buildSlugPath(dynamicPage, folders as PageFolder[], 'page', '{slug}');
          extractedSlug = matchDynamicPagePattern(`/${targetPath}`, patternPath);
        }

        if (extractedSlug) {
          // Fetch the collection item by slug value (supports translated slugs)
          const cmsSettings = dynamicPage.settings?.cms;
          if (cmsSettings?.collection_id && cmsSettings?.slug_field_id) {
            const { collection_id: collectionId, slug_field_id: slugFieldId } = cmsSettings;
            const slugValue = extractedSlug;

            // The layers only depend on the page, so they load while the item is
            // looked up. Components wait for the item, so an unknown slug costs
            // one layers read rather than the whole component tree.
            const layersLoad = resolveLayers ? fetchPageLayersRow(supabase, dynamicPage.id, isPublished) : undefined;

            // Collection fields are needed for translated slug lookup (and custom
            // code placeholders); they load alongside the item.
            const fieldsLoad = getFieldsByCollectionId(collectionId, isPublished, { excludeComputed: true });
            const itemLoad = detectedLocale && translations
              ? getCollectionItemBySlug(
                collectionId, slugFieldId, slugValue, isPublished, fieldsLoad, detectedLocale, translations, tenantId
              )
              : getCollectionItemBySlug(collectionId, slugFieldId, slugValue, isPublished, undefined, null, undefined, tenantId);
            const [collectionFields, collectionItem] = await Promise.all([fieldsLoad, itemLoad]);

            if (!collectionItem) {
              // Slug doesn't belong to this dynamic page's collection — try next
              continue;
            }

            // Found the matching dynamic page. Everything below only depends on
            // the page and the item, so it all loads in parallel.
            const pageLoad = fetchPageRow(supabase, dynamicPage.id, isPublished);
            const pageTranslationsLoad = ensurePageTranslations(translations, dynamicPage.id);
            const itemTranslationsLoad = ensureCmsTranslations(translations, [collectionItem.id]);

            // Resolve reference fields in the collection item values (adds nested
            // values like "location.name" for inline variables), then translate
            const translatedItemValuesLoad = resolveReferenceFields(
              collectionItem.values,
              collectionFields,
              isPublished,
              '',
              new Set(),
              translations
            ).then(async (values) => {
              await itemTranslationsLoad;
              return applyCmsTranslations(collectionItem.id, values, collectionFields, translations, { includeIncomplete: !isPublished });
            });

            // Metadata-only mode: skip heavy layer/component resolution
            if (!resolveLayers) {
              const [matchingPage, translatedItemValues] = await Promise.all([
                pageLoad,
                translatedItemValuesLoad,
                pageTranslationsLoad,
              ]);
              if (!matchingPage) return null;

              const enhancedCollectionItem = {
                ...collectionItem,
                values: formatDateFieldsInItemValues(translatedItemValues, collectionFields, timezone),
              };

              return {
                page: matchingPage,
                pageLayers: { layers: [] } as any,
                components: [],
                collectionItem: enhancedCollectionItem,
                collectionFields,
                locale: detectedLocale,
                availableLocales: availableLocales as Locale[] || [],
                translations,
              };
            }

            const itemOrderLoad = loadCollectionItemOrder(collectionId, collectionFields, cmsSettings.next_previous, isPublished, tenantId);
            const [
              matchingPage,
              { data: pageLayers, error: layersError },
              translatedItemValues,
              [dynamicPageGlobals, dynamicPageGlobalsMeta],
            ] = await Promise.all([
              pageLoad,
              fetchPageLayersWithComponents(supabase, dynamicPage.id, isPublished, components, layersLoad),
              translatedItemValuesLoad,
              buildGlobalsMaps(isPublished),
              pageTranslationsLoad,
            ]);

            if (layersError) {
              console.error(`Failed to fetch ${isPublished ? 'published' : 'draft'} layers:`, layersError);
              return null;
            }
            if (!matchingPage) return null;

            const rawItemValues = { ...translatedItemValues };
            const enhancedItemValues = formatDateFieldsInItemValues(translatedItemValues, collectionFields, timezone);

            // Create enhanced collection item with resolved reference values and translations
            const enhancedCollectionItem = {
              ...collectionItem,
              values: enhancedItemValues,
            };

            // Translate component-instance override values first, so the translated
            // values are what `resolveComponents` propagates into the rendered tree.
            const localized = translateInstanceOverrides(
              pageLayers?.layers || [],
              matchingPage.id,
              components,
              detectedLocale ? translations : undefined,
              { includeIncomplete: !isPublished }
            );

            const layersWithComponents = resolveComponents(localized.layers, localized.components);

            // Inject dynamic page collection data into layers (including expanded component layers)
            // This resolves inline variables like "Name → Location" on the page
            const layersWithInjectedData = await Promise.all(
              layersWithComponents.map((layer: Layer) =>
                injectCollectionData(layer, enhancedItemValues, collectionFields, isPublished, undefined, rawItemValues, timezone, dynamicPageGlobals, dynamicPageGlobalsMeta)
              )
            );

            // Then resolve collection layers (nested collections will handle their own injection)
            // The isPublished parameter controls which collection items to fetch
            // Pass enhanced values so nested collections can filter based on dynamic page data
            // Pass collectionItem.id so inverse reference layers can query by parent item
            let resolvedLayers = layersWithInjectedData.length > 0
              ? await resolveCollectionLayers(layersWithInjectedData, isPublished, enhancedItemValues, paginationContext, translations, collectionItem.id, timezone, collectionItem.id)
              : [];

            // Resolve collections inside rich text embedded components
            resolvedLayers = await resolveRichTextCollections(resolvedLayers, components, isPublished, translations);

            // Apply translations (components already resolved above)
            if (detectedLocale && translations && Object.keys(translations).length > 0) {
              resolvedLayers = injectTranslatedText(resolvedLayers, matchingPage.id, translations, { includeIncomplete: !isPublished });
            }

            // Resolve all AssetVariables to URLs server-side (prevents client-side API calls)
            const resolved = await resolveAllAssets(resolvedLayers, isPublished, components);
            resolvedLayers = resolved.layers;

            const { sortedItemIds: pageCollectionSortedItemIds, sortedItemSlugs: pageCollectionSortedItemSlugs } = await itemOrderLoad;

            return {
              page: matchingPage,
              pageLayers: {
                ...pageLayers,
                layers: resolvedLayers,
              },
              components,
              collectionItem: enhancedCollectionItem,
              collectionFields,
              pageCollectionSortedItemIds,
              pageCollectionSortedItemSlugs,
              locale: detectedLocale,
              availableLocales: availableLocales as Locale[] || [],
              translations,
              generatedCss: pageLayers?.generated_css || null,
            };
          }
        }
      }

      // No matching page found (neither exact nor dynamic)
      return null;
    }

    // Handle non-dynamic page (exact match)
    const pageLoad = fetchPageRow(supabase, matchingRoute.id, isPublished);
    const pageTranslationsLoad = ensurePageTranslations(translations, matchingRoute.id);

    if (!resolveLayers) {
      const [matchingPage] = await Promise.all([pageLoad, pageTranslationsLoad]);
      if (!matchingPage) return null;
      return {
        page: matchingPage,
        pageLayers: { layers: [] } as any,
        components: [],
        locale: detectedLocale,
        availableLocales: availableLocales as Locale[] || [],
        translations,
      };
    }

    // Get the full page row and its layers
    const [matchingPage, { data: pageLayers, error: layersError }] = await Promise.all([
      pageLoad,
      fetchPageLayersWithComponents(supabase, matchingRoute.id, isPublished, components),
      pageTranslationsLoad,
    ]);

    if (layersError) {
      console.error(`Failed to fetch ${isPublished ? 'published' : 'draft'} layers:`, layersError);
      return null;
    }
    if (!matchingPage) return null;

    // Translate component-instance override values before resolving components,
    // so per-instance translations propagate correctly through the override pipeline.
    const localized = translateInstanceOverrides(
      pageLayers?.layers || [],
      matchingPage.id,
      components,
      detectedLocale ? translations : undefined,
      { includeIncomplete: !isPublished }
    );

    const layersWithComponents = resolveComponents(localized.layers, localized.components);

    let resolvedLayers = layersWithComponents.length > 0
      ? await resolveCollectionLayers(layersWithComponents, isPublished, undefined, paginationContext, translations, undefined, timezone)
      : [];

    resolvedLayers = await resolveRichTextCollections(resolvedLayers, components, isPublished, translations);

    // Apply translations (components already resolved above)
    if (detectedLocale && translations && Object.keys(translations).length > 0) {
      resolvedLayers = injectTranslatedText(resolvedLayers, matchingPage.id, translations, { includeIncomplete: !isPublished });
    }

    const resolved = await resolveAllAssets(resolvedLayers, isPublished, components);
    resolvedLayers = resolved.layers;

    return {
      page: matchingPage,
      pageLayers: {
        ...pageLayers,
        layers: resolvedLayers,
      },
      components,
      locale: detectedLocale,
      availableLocales: availableLocales as Locale[] || [],
      translations,
      generatedCss: pageLayers?.generated_css || null,
    };
  } catch (error) {
    console.error('Failed to fetch page:', error);
    return null;
  }
}

/**
 * Localize the page's custom code, then strip the bulk translation catalog from
 * resolved page data, keeping only the slug + seo rows still consumed
 * downstream (localized URLs and metadata). Text and media are already injected
 * into the layer tree, so keeping the full catalog would only bloat caches and
 * the serialized RSC payload.
 */
function withSlimTranslations(data: PageData | null): PageData | null {
  if (!data?.translations) return data;
  return {
    ...data,
    page: translatePageCustomCode(data.page, data.translations),
    translations: slimTranslations(data.translations, { seoForPageId: data.page.id }),
  };
}

export const fetchPageByPath = cache(async function fetchPageByPath(
  slugPath: string,
  isPublished: boolean,
  paginationContext?: PaginationContext,
  tenantId?: string,
): Promise<PageData | null> {
  const data = await fetchPageByPathInternal(slugPath, isPublished, paginationContext, tenantId, { resolveLayers: true });
  return withSlimTranslations(data);
});

export async function fetchPageByPathForMetadata(
  slugPath: string,
  isPublished: boolean,
  paginationContext?: PaginationContext,
  tenantId?: string,
): Promise<PageData | null> {
  const data = await fetchPageByPathInternal(slugPath, isPublished, paginationContext, tenantId, { resolveLayers: false });
  return withSlimTranslations(data);
}

/**
 * Fetch error page by error code (404, 401, 500)
 * Works for both draft and published pages
 * @param localeCode - Non-default locale to translate the error page into
 * @param options.throwOnError - Throw on lookup failures instead of returning
 * null, so callers can tell them apart from a missing error page
 */
export async function fetchErrorPage(
  errorCode: number,
  isPublished: boolean,
  tenantId?: string,
  localeCode?: string,
  options: { throwOnError?: boolean } = {}
): Promise<PageData | null> {
  try {
    const supabase = await getSupabaseAdmin(tenantId);

    if (!supabase) {
      throw new Error('Supabase not configured');
    }

    // Get all active locales and the error page
    const [{ data: availableLocales }, { data: errorPage, error: errorPageError }] = await Promise.all([
      supabase
        .from('locales')
        .select('*')
        .eq('is_published', isPublished)
        .is('deleted_at', null),
      supabase
        .from('pages')
        .select('*')
        .eq('error_page', errorCode)
        .eq('is_published', isPublished)
        .is('deleted_at', null)
        .maybeSingle(),
    ]);

    if (errorPageError) {
      throw new Error(`Failed to fetch error page: ${errorPageError.message}`);
    }

    if (!errorPage) {
      return null;
    }

    const components = createOnDemandComponentList(isPublished, tenantId);
    const translationsLoad = (async () => {
      const loaded = localeCode
        ? await loadTranslationsForLocale(localeCode, isPublished, tenantId, (availableLocales as Locale[] | null) ?? undefined)
        : { locale: null, translations: {} as Record<string, Translation> };
      await ensurePageTranslations(loaded.translations, errorPage.id);
      return loaded;
    })();

    // Get layers for the error page while its translations load
    const [{ data: pageLayers, error: layersError }, { locale, translations }] = await Promise.all([
      fetchPageLayersWithComponents(supabase, errorPage.id, isPublished, components),
      translationsLoad,
    ]);

    if (layersError) {
      throw new Error(`Failed to fetch ${isPublished ? 'published' : 'draft'} error page layers: ${layersError.message}`);
    }

    const pageTranslations = locale && Object.keys(translations).length > 0 ? translations : undefined;
    const translationOptions = { includeIncomplete: !isPublished };

    // Translate component-instance overrides before resolving components
    const localized = translateInstanceOverrides(
      pageLayers?.layers || [],
      errorPage.id,
      components,
      pageTranslations,
      translationOptions
    );

    // First, resolve components so collection layers inside components are available
    const layersWithComponents = resolveComponents(localized.layers, localized.components);

    // Resolve collection layers server-side (for both draft and published)
    // The isPublished parameter controls which collection items to fetch
    let resolvedLayers = layersWithComponents.length > 0
      ? await resolveCollectionLayers(layersWithComponents, isPublished, undefined, undefined, pageTranslations)
      : [];

    // Resolve collections inside rich text embedded components
    resolvedLayers = await resolveRichTextCollections(resolvedLayers, components, isPublished, pageTranslations);

    // Apply translations (components already resolved above)
    if (pageTranslations) {
      resolvedLayers = injectTranslatedText(resolvedLayers, errorPage.id, pageTranslations, translationOptions);
    }

    // Resolve all AssetVariables to URLs server-side (prevents client-side API calls)
    const resolved = await resolveAllAssets(resolvedLayers, isPublished, components);
    resolvedLayers = resolved.layers;

    return withSlimTranslations({
      page: errorPage,
      pageLayers: {
        ...pageLayers,
        layers: resolvedLayers,
      },
      components, // Layers are pre-resolved; components passed for rich-text embedded rendering
      locale,
      availableLocales: availableLocales as Locale[] || [],
      translations,
    });
  } catch (error) {
    if (options.throwOnError) throw error;
    console.error('Failed to fetch error page:', error);
    return null;
  }
}

type HomepageData = Pick<PageData, 'page' | 'pageLayers' | 'components' | 'locale' | 'availableLocales' | 'translations' | 'generatedCss'>;

/** PostgREST error code for a `.single()` query that matched no rows */
const NO_ROWS_ERROR_CODE = 'PGRST116';

/**
 * Fetch homepage (index page at root level)
 * Works for both draft and published pages. Returns null both when there is no
 * homepage and when the lookup fails; use `fetchHomepageOrThrow` to tell them apart.
 * @param isPublished - Whether to fetch published or draft version
 * @param paginationContext - Optional pagination context with page numbers from URL
 * @param preloadedComponents - Optional component list to fill and reuse (loaded on demand when omitted)
 */
export const fetchHomepage = cache(async function fetchHomepage(
  isPublished: boolean,
  paginationContext?: PaginationContext,
  preloadedComponents?: Component[],
  tenantId?: string,
  translations?: Record<string, Translation>
): Promise<HomepageData | null> {
  try {
    return await fetchHomepageOrThrow(isPublished, paginationContext, preloadedComponents, tenantId, translations);
  } catch {
    return null;
  }
});

/**
 * Same as `fetchHomepage`, but throws when the database cannot be read and
 * returns null only when the site has no homepage. Use it wherever the result
 * is cached, so a timeout is never stored as "this site has no homepage".
 */
export const fetchHomepageOrThrow = cache(async function fetchHomepageOrThrow(
  isPublished: boolean,
  paginationContext?: PaginationContext,
  preloadedComponents?: Component[],
  tenantId?: string,
  translations?: Record<string, Translation>
): Promise<HomepageData | null> {
  const supabase = await getSupabaseAdmin(tenantId);

  if (!supabase) {
    throw new Error('Supabase not configured');
  }

  // Fetch locales and homepage in parallel
  const [
    { data: availableLocales, error: localesError },
    { data: homepage, error: homepageError },
  ] = await Promise.all([
    supabase.from('locales').select('*').eq('is_published', isPublished).is('deleted_at', null),
    supabase.from('pages').select('*').eq('is_index', true).is('page_folder_id', null).eq('is_published', isPublished).is('deleted_at', null).limit(1).single(),
  ]);

  if (homepageError && homepageError.code !== NO_ROWS_ERROR_CODE) {
    throw new Error(`Failed to fetch homepage: ${homepageError.message}`, { cause: homepageError });
  }

  if (localesError) {
    throw new Error(`Failed to fetch locales: ${localesError.message}`);
  }

  if (!homepage) {
    return null;
  }

  const components = preloadedComponents ?? createOnDemandComponentList(isPublished, tenantId);

  // Get layers for homepage (depends on homepage.id)
  const [{ data: pageLayers, error: layersError }] = await Promise.all([
    fetchPageLayersWithComponents(supabase, homepage.id, isPublished, components),
    ensurePageTranslations(translations, homepage.id),
  ]);

  if (layersError) {
    if (layersError.code !== NO_ROWS_ERROR_CODE) {
      throw new Error(`Failed to fetch homepage layers: ${layersError.message}`);
    }
    return null;
  }

  // Translate component-instance override values before resolving components
  // so per-instance translations are applied through the override pipeline.
  const localized = translateInstanceOverrides(
    pageLayers?.layers || [],
    homepage.id,
    components,
    translations,
    { includeIncomplete: !isPublished }
  );

  const layersWithComponents = resolveComponents(localized.layers, localized.components);

  // Resolve collection layers server-side (for both draft and published)
  let resolvedLayers = layersWithComponents.length > 0
    ? await resolveCollectionLayers(layersWithComponents, isPublished, undefined, paginationContext, translations)
    : [];

  // Resolve collections inside rich text embedded components
  resolvedLayers = await resolveRichTextCollections(resolvedLayers, components, isPublished, translations);

  // Resolve all AssetVariables to URLs server-side (prevents client-side API calls)
  const resolved = await resolveAllAssets(resolvedLayers, isPublished, components);
  resolvedLayers = resolved.layers;

  return {
    page: homepage,
    pageLayers: {
      ...pageLayers,
      layers: resolvedLayers,
    },
    components,
    locale: null,
    availableLocales: availableLocales as Locale[] || [],
    translations: translations || {},
    generatedCss: pageLayers?.generated_css || null,
  };
});

/** Page columns needed to match a URL; the matched page's full row is loaded separately */
const PAGE_ROUTE_COLUMNS = 'id, slug, page_folder_id, is_index, is_dynamic, cms:settings->cms';

type PageRoute = PageRouteFields & { settings: Pick<PageSettings, 'cms'> };

/**
 * Fetch the routing fields of every page (no SEO, custom code or other settings,
 * which can add up to hundreds of KB on large sites)
 */
async function fetchPageRoutes(supabase: SupabaseClient, isPublished: boolean): Promise<PageRoute[] | null> {
  const { data } = await supabase
    .from('pages')
    .select(PAGE_ROUTE_COLUMNS)
    .eq('is_published', isPublished)
    .is('deleted_at', null);
  if (!data) return null;

  const rows = data as unknown as Array<PageRouteFields & { cms: PageSettings['cms'] | null }>;
  return rows.map(({ cms, ...route }) => ({ ...route, settings: cms ? { cms } : {} }));
}

/** Fetch a page's full row */
async function fetchPageRow(supabase: SupabaseClient, pageId: string, isPublished: boolean): Promise<Page | null> {
  const { data, error } = await supabase
    .from('pages')
    .select('*')
    .eq('id', pageId)
    .eq('is_published', isPublished)
    .is('deleted_at', null)
    .maybeSingle();
  if (error) console.error('Failed to fetch page:', error);
  return (data as Page | null) ?? null;
}

/** Fetch a page's latest layers row */
async function fetchPageLayersRow(supabase: SupabaseClient, pageId: string, isPublished: boolean) {
  return supabase
    .from('page_layers')
    .select('*')
    .eq('page_id', pageId)
    .eq('is_published', isPublished)
    .is('deleted_at', null)
    .order('created_at', { ascending: false })
    .limit(1)
    .single();
}

/**
 * Fetch a page's latest layers row (or await one already in flight), then load
 * the components those layers reference
 */
async function fetchPageLayersWithComponents(
  supabase: SupabaseClient,
  pageId: string,
  isPublished: boolean,
  components: Component[],
  layersLoad?: ReturnType<typeof fetchPageLayersRow>
) {
  const result = await (layersLoad ?? fetchPageLayersRow(supabase, pageId, isPublished));
  if (!result.error) await ensureReferencedComponents(components, result.data?.layers);
  return result;
}

/**
 * Fetch the ordered ids + slugs of a dynamic page's collection so links using
 * `next-item` / `previous-item` can resolve at render time. The sort is
 * configurable per-page (CMS settings); the default is `manual_order ASC` to
 * match other parts of the system. Slugs are needed because the neighbouring
 * items are typically not referenced anywhere else on the page, so
 * PageRenderer would otherwise have no way to resolve their URLs. Only the
 * sort field and the slug are fetched — loading every value of every item
 * made each dynamic-page render scale with the whole collection's content size.
 * Failures are non-fatal: next/previous links will simply not resolve.
 */
async function loadCollectionItemOrder(
  collectionId: string,
  collectionFields: CollectionField[],
  nextPrevious: NonNullable<PageSettings['cms']>['next_previous'],
  isPublished: boolean,
  tenantId?: string
): Promise<{ sortedItemIds?: string[]; sortedItemSlugs?: Record<string, string> }> {
  try {
    const slugFieldId = collectionFields.find(f => f.key === 'slug')?.id;
    const idFieldId = collectionFields.find(f => f.key === 'id')?.id;
    const nextPreviousSortBy = nextPrevious?.sort_by || idFieldId || 'manual';
    const neededFieldIds = [slugFieldId, nextPreviousSortBy === 'manual' ? undefined : nextPreviousSortBy]
      .filter((id): id is string => !!id);
    const fieldTypes: Record<string, string> = Object.fromEntries(collectionFields.map(f => [f.id, f.type]));
    const knownFieldTypes = neededFieldIds.every(id => id in fieldTypes) ? fieldTypes : undefined;
    const { items: collectionItems } = await getItemsByCollectionId(collectionId, isPublished, undefined, tenantId);
    const neededValues = neededFieldIds.length > 0 && collectionItems.length > 0
      ? await getValuesByItemIds(collectionItems.map(i => i.id), isPublished, knownFieldTypes, neededFieldIds, tenantId)
      : {};
    const orderedItems = sortItemsForNextPrevious(
      collectionItems.map(item => ({ ...item, values: neededValues[item.id] || {} })),
      collectionFields,
      nextPrevious
    );

    let sortedItemSlugs: Record<string, string> | undefined;
    if (slugFieldId) {
      sortedItemSlugs = {};
      for (const item of orderedItems) {
        const slug = item.values[slugFieldId];
        if (slug) sortedItemSlugs[item.id] = slug;
      }
    }
    return { sortedItemIds: orderedItems.map(i => i.id), sortedItemSlugs };
  } catch (err) {
    console.error('[fetchPageByPath] Failed to fetch collection item order:', err);
    return {};
  }
}

/**
 * Resolve reference field values by fetching referenced item data
 * Adds referenced item's fields with a prefix based on the field path
 * @param itemValues - Current item values (field_id -> value)
 * @param fields - Collection fields to check for references
 * @param isPublished - Whether to fetch published data
 * @param translations - CMS translations applied to resolved referenced values
 * @returns Enhanced item values with resolved reference data
 */
async function resolveReferenceFields(
  itemValues: Record<string, string>,
  fields: CollectionField[],
  isPublished: boolean,
  pathPrefix: string = '',
  visited: Set<string> = new Set(),
  translations?: Record<string, Translation> | null
): Promise<Record<string, string>> {
  const enhancedValues = { ...itemValues };

  // Find reference fields (single reference only - multi-reference is used for collection sources)
  const referenceFields = fields.filter(
    f => f.type === 'reference' && f.reference_collection_id
  );

  for (const field of referenceFields) {
    const refItemId = itemValues[field.id];
    if (!refItemId || !field.reference_collection_id) continue;

    // Prevent infinite loops from circular references
    const visitKey = `${field.id}:${refItemId}`;
    if (visited.has(visitKey)) continue;
    visited.add(visitKey);

    try {
      const [refItem, refFields] = await Promise.all([
        getItemWithValues(refItemId, isPublished),
        getFieldsByCollectionId(field.reference_collection_id, isPublished, { excludeComputed: true }),
      ]);
      if (!refItem) continue;

      // Translate the referenced item's values so localized pages render
      // referenced CMS content in the active locale (not the source language)
      await ensureCmsTranslations(translations, [refItem.id]);
      const refValues = applyCmsTranslations(refItem.id, refItem.values, refFields, translations, { includeIncomplete: !isPublished });

      // Build the path prefix for this level
      const currentPath = pathPrefix ? `${pathPrefix}.${field.id}` : field.id;

      // Add referenced item's values with the current path as prefix
      // e.g., if field is "Author" with id "abc123", and referenced item has "name" field with id "xyz789"
      // the value becomes accessible as "abc123.xyz789" in the values map
      for (const refField of refFields) {
        const refValue = refValues[refField.id];
        if (refValue !== undefined) {
          // Store as: parentFieldId.refFieldId for relationship path resolution
          enhancedValues[`${currentPath}.${refField.id}`] = refValue;
        }
      }

      // Recursively resolve nested reference fields
      const nestedValues = await resolveReferenceFields(
        refValues,
        refFields,
        isPublished,
        currentPath,
        visited,
        translations
      );

      // Merge nested values (they'll have the full path)
      Object.assign(enhancedValues, nestedValues);
    } catch (error) {
      console.error(`Failed to resolve reference field ${field.id}:`, error);
    }
  }

  return enhancedValues;
}

/**
 * Batch-resolve first-level reference fields for many items at once.
 * Instead of N × R individual fetches (one per item per reference field),
 * this collects all unique referenced item IDs and collection schemas
 * upfront, fetches them in 2–3 total queries, then distributes the
 * results — pure computation with no additional I/O.
 *
 * Nested references (depth > 1) are left to the per-item
 * resolveReferenceFields which handles them with low fan-out.
 */
async function batchResolveReferenceFields(
  itemsValues: Record<string, string>[],
  fields: CollectionField[],
  isPublished: boolean,
  dataCache?: CollectionDataCache,
  boundFieldPaths?: Set<string>,
  translations?: Record<string, Translation> | null,
): Promise<Record<string, string>[]> {
  let referenceFields = fields.filter(
    f => f.type === 'reference' && f.reference_collection_id
  );

  // When bound paths are known, only resolve reference fields that appear as a prefix
  if (boundFieldPaths) {
    referenceFields = referenceFields.filter(rf =>
      Array.from(boundFieldPaths).some(p => p.startsWith(rf.id + '.'))
    );
  }

  if (referenceFields.length === 0) return itemsValues;

  const allRefItemIds = new Set<string>();
  const refCollectionIds = new Set<string>();

  for (const values of itemsValues) {
    for (const field of referenceFields) {
      const refId = values[field.id];
      // Reference values are item UUIDs. Skip malformed values (e.g. a name left
      // behind by a bad import): feeding a non-UUID into the `.in('id', …)` fetch
      // errors the entire batch (`invalid input syntax for type uuid`), which
      // would break rendering for every item, not just the corrupt field.
      if (refId && isValidUUID(refId) && field.reference_collection_id) {
        allRefItemIds.add(refId);
        refCollectionIds.add(field.reference_collection_id);
      }
    }
  }

  if (allRefItemIds.size === 0) return itemsValues;

  let refItemsMap: Record<string, CollectionItemWithValues>;
  let refFieldsMap: Map<string, CollectionField[]>;

  if (dataCache) {
    // Referenced items are cached without values until something renders them.
    await dataCache.hydrate(allRefItemIds);
    refItemsMap = {};
    for (const itemId of allRefItemIds) {
      const found = dataCache.itemsById.get(itemId);
      if (found) refItemsMap[itemId] = found;
    }
    refFieldsMap = new Map();
    for (const collId of refCollectionIds) {
      const f = dataCache.fieldsByCollection.get(collId);
      if (f) refFieldsMap.set(collId, f);
    }
  } else {
    const [fetchedItems, ...fieldEntries] = await Promise.all([
      getItemsWithValuesByIds(Array.from(allRefItemIds), isPublished),
      ...Array.from(refCollectionIds).map(async (collId) => {
        const f = await getFieldsByCollectionId(collId, isPublished, { excludeComputed: true });
        return [collId, f] as const;
      }),
    ]);
    refItemsMap = fetchedItems;
    refFieldsMap = new Map<string, CollectionField[]>(fieldEntries);
  }

  // Translate each referenced item's values once (reused across all rows that
  // reference it) so localized pages render referenced CMS content in the
  // active locale instead of the source language.
  await ensureCmsTranslations(translations, Array.from(allRefItemIds));
  const translatedRefValuesById = new Map<string, Record<string, string>>();
  const getTranslatedRefValues = (refItem: CollectionItemWithValues, refFields: CollectionField[]): Record<string, string> => {
    let cached = translatedRefValuesById.get(refItem.id);
    if (!cached) {
      cached = applyCmsTranslations(refItem.id, refItem.values, refFields, translations, { includeIncomplete: !isPublished });
      translatedRefValuesById.set(refItem.id, cached);
    }
    return cached;
  };

  return itemsValues.map(values => {
    const enhanced = { ...values };

    for (const field of referenceFields) {
      const refId = values[field.id];
      if (!refId || !field.reference_collection_id) continue;

      const refItem = refItemsMap[refId];
      if (!refItem) continue;

      const refFields = refFieldsMap.get(field.reference_collection_id);
      if (!refFields) continue;

      const refValues = getTranslatedRefValues(refItem, refFields);

      for (const rf of refFields) {
        const dotKey = `${field.id}.${rf.id}`;
        if (boundFieldPaths && !boundFieldPaths.has(dotKey)) continue;
        if (refValues[rf.id] !== undefined) {
          enhanced[dotKey] = refValues[rf.id];
        }
      }
    }

    return enhanced;
  });
}

/**
 * Inject collection field values into a layer and its children
 * Recursively resolves field variables in text, images, etc.
 * @param layer - Layer to inject data into
 * @param itemValues - Collection item field values (field_id -> value)
 * @param fields - Optional collection fields (for reference field resolution)
 * @param isPublished - Whether fetching published data
 * @param layerDataMap - Map of layer ID → item data for layer-specific resolution
 * @param rawItemValues - Unformatted values (ISO dates) for applying custom format presets
 * @returns Layer with resolved field values
 */
/**
 * Build the flat `globalId -> value` map and the metadata map of site-wide
 * global variables from one query. Used to merge globals into collection/page
 * item values so global-source bindings resolve at build time (published/preview SSR).
 */
async function buildGlobalsMaps(
  isPublished: boolean,
  tenantId?: string
): Promise<[Record<string, string>, Record<string, GlobalFieldMeta>]> {
  try {
    const globals = await getAllGlobalVariables(isPublished, tenantId);
    return [buildGlobalsValueMap(globals), buildGlobalsMetaMap(globals)];
  } catch (error) {
    console.error('[page-fetcher] Failed to load global variables:', error);
    return [{}, {}];
  }
}

/** Site-wide global variables prepared for HTML output. */
export interface HtmlGlobals {
  data: Record<string, string>;
  meta: Record<string, GlobalFieldMeta>;
  timezone: string;
  /** The global variables themselves, for `{{Globals.Name}}` in custom code. */
  variables?: GlobalVariable[];
}

/** Load the global variables and site timezone used by `resolveGlobalVariablesInLayers`. */
export async function loadHtmlGlobals(isPublished: boolean, tenantId?: string): Promise<HtmlGlobals> {
  const [variables, timezone] = await Promise.all([
    getAllGlobalVariables(isPublished, tenantId).catch((error) => {
      console.error('[page-fetcher] Failed to load global variables:', error);
      return [] as GlobalVariable[];
    }),
    getSettingByKey('timezone', tenantId).catch(() => null),
  ]);
  return {
    data: buildGlobalsValueMap(variables),
    meta: buildGlobalsMetaMap(variables),
    timezone: (timezone as string | null) || 'UTC',
    variables,
  };
}

const isGlobalVariableNode = (node: any) => node.attrs?.variable?.data?.source === 'global';

/**
 * Replace global variable pills in layer text with their values. `layerToHtml`
 * renders pills as nothing; the live page resolves them in the renderer instead.
 */
export function resolveGlobalVariablesInLayers(layers: Layer[], globals: HtmlGlobals): Layer[] {
  return layers.map((layer) => {
    const children = layer.children ? resolveGlobalVariablesInLayers(layer.children, globals) : layer.children;
    const text = layer.variables?.text;
    if (text?.type === 'dynamic_rich_text' && hasVariableNode(text.data.content, isGlobalVariableNode)) {
      const content = resolveRichTextVariables(text.data.content, globals.data, undefined, undefined, globals.timezone, globals.meta);
      return { ...layer, children, variables: { ...layer.variables, text: { ...text, data: { ...text.data, content } } } };
    }
    return children === layer.children ? layer : { ...layer, children };
  });
}

async function injectCollectionData(
  layer: Layer,
  itemValues: Record<string, string>,
  fields?: CollectionField[],
  isPublished: boolean = true,
  layerDataMap?: Record<string, Record<string, string>>,
  rawItemValues?: Record<string, string>,
  timezone: string = 'UTC',
  globalsData?: Record<string, string>,
  globalsMeta?: Record<string, GlobalFieldMeta>
): Promise<Layer> {
  // Callers (resolveCollectionLayers, fetchPageByPath) already run
  // resolveReferenceFields before passing values here. Re-resolving on
  // every recursive child would fire O(N × D × R) redundant Supabase
  // queries that overwhelm the connection and hang the request.
  // Merge site-wide globals so global-source bindings inside collection
  // loops/dynamic pages resolve at build time (item values win on collision,
  // though global ids are unique UUIDs so collisions never happen). itemValues
  // is always defined here, so the merged result is never undefined.
  const enhancedValues = mergeGlobalsIntoFieldData(itemValues, globalsData)!;

  const updates: Partial<Layer> = {};
  // Start with all original variables; each section overwrites only its own key
  const resolvedVars: Record<string, unknown> = { ...layer.variables };

  // Resolve inline variables in text content
  const textVariable = layer.variables?.text;

  // Handle DynamicRichTextVariable (Tiptap JSON with dynamicVariable nodes)
  if (textVariable && textVariable.type === 'dynamic_rich_text') {
    const content = textVariable.data.content;
    if (content && typeof content === 'object') {
      const currentTag = layer.settings?.tag || layer.name || 'div';
      if (RESTRICTIVE_BLOCK_TAGS.includes(currentTag) &&
          hasBlockElementsInInlineVariables(content, enhancedValues)) {
        updates.settings = {
          ...layer.settings,
          tag: 'div',
        };
      }

      const resolvedContent = resolveRichTextVariables(content, enhancedValues, layerDataMap, rawItemValues, timezone, globalsMeta);
      resolvedVars.text = {
        type: 'dynamic_rich_text',
        data: { content: resolvedContent },
      };
    }
  }
  // Handle DynamicTextVariable (legacy string format with inline variable tags)
  else if (textVariable && textVariable.type === 'dynamic_text') {
    const textContent = textVariable.data.content;
    if (textContent.includes('<ycode-inline-variable>')) {
      const resolved = resolveInlineVariablesWithRelationships(textContent, buildMockCollectionItem(enhancedValues), timezone, rawItemValues);

      resolvedVars.text = {
        type: 'dynamic_text',
        data: { content: resolved },
      };
    }
  }

  // Image src field binding (variables structure). The alt may carry inline
  // variables (e.g. multi-asset __asset_filename), so resolve it in both the
  // field-bound and static-src cases.
  const resolveImageAlt = (alt: DynamicTextVariable | undefined) =>
    resolveImageAltVariable(alt, (content) =>
      resolveInlineVariablesWithRelationships(content, buildMockCollectionItem(enhancedValues), timezone, rawItemValues));

  const imageSrc = layer.variables?.image?.src;
  if (imageSrc && isFieldVariable(imageSrc) && imageSrc.data.field_id) {
    const resolvedValue = resolveFieldValueWithRelationships(imageSrc, enhancedValues, layerDataMap);
    resolvedVars.image = {
      src: createResolvedAssetVariable(imageSrc.data.field_id, resolvedValue, imageSrc),
      alt: resolveImageAlt(layer.variables?.image?.alt),
    };
  } else if (layer.variables?.image) {
    resolvedVars.image = {
      ...layer.variables.image,
      alt: resolveImageAlt(layer.variables.image.alt),
    };
  }

  // Video src field binding (variables structure)
  const videoSrc = layer.variables?.video?.src;
  if (videoSrc && isFieldVariable(videoSrc) && videoSrc.data.field_id) {
    const resolvedValue = resolveFieldValueWithRelationships(videoSrc, enhancedValues, layerDataMap);
    resolvedVars.video = {
      ...layer.variables?.video,
      src: createResolvedAssetVariable(videoSrc.data.field_id, resolvedValue, videoSrc),
    };
  }

  // Audio src field binding (variables structure)
  const audioSrc = layer.variables?.audio?.src;
  if (audioSrc && isFieldVariable(audioSrc) && audioSrc.data.field_id) {
    const resolvedValue = resolveFieldValueWithRelationships(audioSrc, enhancedValues, layerDataMap);
    resolvedVars.audio = {
      ...layer.variables?.audio,
      src: createResolvedAssetVariable(audioSrc.data.field_id, resolvedValue, audioSrc),
    };
  }

  // Background image src field binding (variables structure)
  const bgImageSrc = layer.variables?.backgroundImage?.src;
  if (bgImageSrc && isFieldVariable(bgImageSrc) && bgImageSrc.data.field_id) {
    const resolvedValue = resolveFieldValueWithRelationships(bgImageSrc, enhancedValues, layerDataMap);
    resolvedVars.backgroundImage = {
      src: createResolvedAssetVariable(bgImageSrc.data.field_id, resolvedValue, bgImageSrc),
    };
  }

  // Lightbox CMS field binding — resolve filesField to concrete asset IDs/URLs
  const lightboxSettings = layer.settings?.lightbox;
  if (lightboxSettings?.filesSource === 'cms' && lightboxSettings.filesField && isFieldVariable(lightboxSettings.filesField)) {
    // Multi-image fields resolve to an array (or JSON-encoded array); single-image
    // fields resolve to a plain asset ID/URL, optionally comma-separated.
    const resolvedValue = resolveFieldValueWithRelationships(lightboxSettings.filesField, enhancedValues, layerDataMap) as string | string[] | undefined;
    if (resolvedValue) {
      let resolvedFiles = parseMultiAssetFieldValue(resolvedValue);
      if (resolvedFiles.length === 0 && typeof resolvedValue === 'string') {
        resolvedFiles = resolvedValue.includes(',')
          ? resolvedValue.split(',').map(s => s.trim()).filter(Boolean)
          : [resolvedValue];
      }
      updates.settings = {
        ...layer.settings,
        ...updates.settings,
        lightbox: {
          ...lightboxSettings,
          files: resolvedFiles,
        },
      };
    }
  }

  // Link field binding — pre-resolve raw value so it survives stripSSROnlyData
  const linkVar = layer.variables?.link;
  if (linkVar?.type === 'field' && linkVar.field?.data?.field_id) {
    const resolvedValue = resolveFieldValueWithRelationships(linkVar.field, enhancedValues, layerDataMap);
    if (resolvedValue) {
      resolvedVars.link = {
        ...linkVar,
        field: {
          ...linkVar.field,
          data: {
            ...linkVar.field.data,
            _resolvedValue: resolvedValue,
          },
        },
      };
    }
  }

  // Design color field bindings → inline styles (supports solid + gradient)
  const designBindings = layer.variables?.design as Record<string, DesignColorVariable | FieldVariable> | undefined;
  if (designBindings) {
    const resolveDesignField = (fieldVar: FieldVariable) =>
      resolveFieldValueWithRelationships(fieldVar, enhancedValues, layerDataMap);
    const dynamicStyles = resolveDesignStyles(designBindings, resolveDesignField);
    if (dynamicStyles) {
      updates._dynamicStyles = dynamicStyles;
    }
    const classes = getClassesString(layer);
    const spanBoundClasses = applyGridSpanBindings(classes, layer.variables?.design, resolveDesignField);
    if (spanBoundClasses !== classes) {
      updates.classes = spanBoundClasses;
    }
  }

  // Assign all resolved variables
  updates.variables = resolvedVars as Layer['variables'];

  // Recursively process children, but SKIP collection layers
  // Collection layers will be processed by resolveCollectionLayers with their own item data
  if (layer.children) {
    const resolvedChildren = await Promise.all(
      layer.children.map(child => {
        // Skip collection layers - they'll be processed separately with correct per-item data
        if (child.variables?.collection?.id) {
          return Promise.resolve(child);
        }
        return injectCollectionData(child, enhancedValues, fields, isPublished, layerDataMap, rawItemValues, timezone, globalsData, globalsMeta);
      })
    );
    updates.children = resolvedChildren;
  }

  return {
    ...layer,
    ...updates,
  };
}

/**
 * Resolve inline variables with support for relationship paths
 * e.g., {"type":"field","data":{"field_id":"authorId","relationships":["nameFieldId"]}}
 */
function resolveInlineVariablesWithRelationships(
  text: string,
  collectionItem: CollectionItemWithValues,
  timezone: string = 'UTC',
  rawValues?: Record<string, string>
): string {
  if (!collectionItem || !collectionItem.values) {
    return text;
  }

  const regex = /<ycode-inline-variable>([\s\S]*?)<\/ycode-inline-variable>/g;
  return text.replace(regex, (match, variableContent) => {
    try {
      const parsed = JSON.parse(variableContent.trim());

      if (parsed.type === 'field' && parsed.data?.field_id) {
        const fieldId = parsed.data.field_id;
        const relationships = parsed.data.relationships || [];

        // Build the full path for relationship resolution
        const fullPath = relationships.length > 0
          ? [fieldId, ...relationships].join('.')
          : fieldId;

        const fieldValue = collectionItem.values[fullPath];
        if (parsed.data.format && fieldValue) {
          // Use raw (unformatted ISO) values for custom format presets,
          // since itemValues are pre-formatted by formatDateFieldsInItemValues
          const rawValue = rawValues?.[fullPath] ?? fieldValue;
          return formatFieldValue(rawValue, parsed.data.field_type, timezone, parsed.data.format);
        }
        return fieldValue || '';
      }
    } catch {
      // Invalid JSON or not a field variable, leave as is
    }

    return match;
  });
}

/**
 * Resolve field value with support for relationship paths and layer-specific data
 * @param fieldVariable - The field variable with field_id, relationships, and optional collection_layer_id
 * @param itemValues - Current item values
 * @param layerDataMap - Optional map of layer ID → item data for layer-specific resolution
 */
function resolveFieldValueWithRelationships(
  fieldVariable: { type: 'field'; data: { field_id: string | null; relationships?: string[]; format?: string; collection_layer_id?: string } },
  itemValues: Record<string, string>,
  layerDataMap?: Record<string, Record<string, string>>
): string | undefined {
  const { field_id, relationships = [], collection_layer_id } = fieldVariable.data;
  if (!field_id) {
    return undefined;
  }

  // Build the full path for relationship resolution
  const fullPath = relationships.length > 0
    ? [field_id, ...relationships].join('.')
    : field_id;

  // Use layer-specific data if collection_layer_id is specified
  if (collection_layer_id && layerDataMap?.[collection_layer_id]) {
    return layerDataMap[collection_layer_id][fullPath];
  }

  return itemValues[fullPath];
}

/**
 * Check if rich text content contains block elements from inline variables
 * Wrapper around shared utility that provides a resolver for page-fetcher's data format
 */
function hasBlockElementsInInlineVariables(
  content: any,
  itemValues: Record<string, string>
): boolean {
  const resolveValue = (fieldId: string, relationships?: string[]) => {
    const lookupKey = relationships && relationships.length > 0
      ? [fieldId, ...relationships].join('.')
      : fieldId;
    return itemValues[lookupKey];
  };

  return hasBlockElementsWithResolver(content, resolveValue);
}

/**
 * Resolve dynamicVariable nodes in Tiptap JSON content
 * Traverses the content tree and replaces variable nodes with resolved text
 * For rich_text fields, inline the nested Tiptap content
 * @param layerDataMap - Optional map of layer ID → item data for layer-specific resolution
 * @param rawItemValues - Unformatted values (ISO dates) for applying custom format presets
 */
function resolveRichTextVariables(
  content: any,
  itemValues: Record<string, string>,
  layerDataMap?: Record<string, Record<string, string>>,
  rawItemValues?: Record<string, string>,
  timezone: string = 'UTC',
  globalsMeta?: Record<string, GlobalFieldMeta>
): any {
  if (!content || typeof content !== 'object') {
    return content;
  }

  // Handle dynamicVariable node - replace with resolved content
  if (content.type === 'dynamicVariable') {
    const variable = content.attrs?.variable;
    if (variable?.type === 'field' && variable.data?.field_id) {
      const fieldId = variable.data.field_id;
      const globalMeta = variable.data.source === 'global' ? globalsMeta?.[fieldId] : undefined;
      const fieldType = globalMeta?.type ?? variable.data.field_type;
      const relationships = variable.data.relationships || [];
      const collectionLayerId = variable.data.collection_layer_id;

      // Build field path
      const fullPath = relationships.length > 0
        ? [fieldId, ...relationships].join('.')
        : fieldId;

      // Resolve value: use layer-specific data if collection_layer_id is specified
      let value: any;
      if (collectionLayerId && layerDataMap?.[collectionLayerId]) {
        value = layerDataMap[collectionLayerId][fullPath];
      } else {
        value = itemValues[fullPath];
      }

      // Collection rich_text values are pre-parsed into Tiptap objects by
      // castValue, but globals store their value as a raw JSON string. Parse
      // string-encoded rich_text here so global rich_text variables expand into
      // block structure instead of rendering as literal JSON.
      if (fieldType === 'rich_text' && typeof value === 'string') {
        try {
          value = JSON.parse(value);
        } catch {
          // Leave as-is; falls through to plain-text rendering below.
        }
      }

      // Handle rich_text fields - preserve block structure for proper rendering
      if (fieldType === 'rich_text' && isTiptapDoc(value)) {
        const resolvedBlocks = value.content.map((block: any) =>
          resolveRichTextVariables(block, itemValues, layerDataMap, rawItemValues, timezone, globalsMeta)
        );
        return resolvedBlocks.flat();
      }

      // Fallback for rich_text that's not a valid doc structure
      if (fieldType === 'rich_text' && value && typeof value === 'object') {
        return {
          type: 'text',
          text: JSON.stringify(value),
          marks: content.marks || [],
        };
      }

      // Apply custom format using raw (unformatted) values when available.
      // Collection date values in itemValues are pre-formatted by
      // formatDateFieldsInItemValues, so custom presets need the original ISO
      // string from rawItemValues. Globals aren't present in rawItemValues but
      // store their raw value directly, so fall back to the resolved value.
      const storedFormat = variable.data.format;
      const format = globalMeta && !isFormatValidForFieldType(storedFormat, fieldType)
        ? getDefaultFormatId(fieldType)
        : storedFormat;
      let textValue: string;
      if (format) {
        const rawValue = rawItemValues?.[fullPath] ?? value;
        textValue = rawValue != null
          ? formatFieldValue(rawValue, fieldType, timezone, format)
          : '';
      } else {
        textValue = value != null ? String(value) : '';
      }

      return {
        type: 'text',
        text: textValue,
        marks: content.marks || [],
      };
    }
    return { type: 'text', text: '', marks: content.marks || [] };
  }

  // Recursively process content array
  if (Array.isArray(content)) {
    // Flatten arrays that may contain nested arrays from rich_text expansion
    return content.flatMap(node => {
      const resolved = resolveRichTextVariables(node, itemValues, layerDataMap, rawItemValues, timezone, globalsMeta);
      return Array.isArray(resolved) ? resolved : [resolved];
    });
  }

  // Recursively process object properties
  const result: any = {};
  for (const key of Object.keys(content)) {
    if (key === 'content' && Array.isArray(content[key])) {
      // Flatten the content array in case of expanded rich_text nodes
      result[key] = content[key].flatMap((node: any) => {
        const resolved = resolveRichTextVariables(node, itemValues, layerDataMap, rawItemValues, timezone, globalsMeta);
        return Array.isArray(resolved) ? resolved : [resolved];
      });
    } else if (typeof content[key] === 'object' && content[key] !== null) {
      result[key] = resolveRichTextVariables(content[key], itemValues, layerDataMap, rawItemValues, timezone, globalsMeta);
    } else {
      result[key] = content[key];
    }
  }

  // When a rich_text variable expands inside a paragraph, the expansion
  // produces block-level nodes (paragraphs, headings, components) inside
  // the paragraph — lift them out so the parent doc gets proper blocks.
  // Any surrounding inline nodes are grouped into new paragraphs.
  if (result.type === 'paragraph' && Array.isArray(result.content)) {
    const isBlockNode = (n: any) =>
      n?.type === 'paragraph' || n?.type === 'heading' ||
      n?.type === 'bulletList' || n?.type === 'orderedList' ||
      n?.type === 'blockquote' || n?.type === 'richTextComponent' ||
      n?.type === 'richTextImage' || n?.type === 'table' ||
      n?.type === 'richTextHtmlEmbed' || n?.type === 'horizontalRule';
    const hasBlockChildren = result.content.some(isBlockNode);
    if (hasBlockChildren) {
      const lifted: any[] = [];
      let currentInline: any[] = [];
      for (const node of result.content) {
        if (isBlockNode(node)) {
          if (currentInline.length > 0) {
            lifted.push({ type: 'paragraph', content: currentInline });
            currentInline = [];
          }
          lifted.push(node);
        } else {
          currentInline.push(node);
        }
      }
      if (currentInline.length > 0) {
        lifted.push({ type: 'paragraph', content: currentInline });
      }
      return lifted;
    }
  }

  return result;
}

/**
 * Walk Tiptap JSON nodes, resolve collections inside richTextComponent nodes,
 * and store the result as `_resolvedLayers` so the renderer can use them directly.
 * Tracks ancestor component IDs to prevent infinite circular resolution.
 */
async function resolveTiptapComponentCollections(
  content: any,
  components: Component[],
  isPublished: boolean,
  translations?: Record<string, Translation>,
  ancestorComponentIds?: Set<string>,
): Promise<any> {
  if (!content || typeof content !== 'object') return content;

  if (Array.isArray(content)) {
    let changed = false;
    const result = await Promise.all(
      content.map(async (node: any) => {
        const resolved = await resolveTiptapComponentCollections(node, components, isPublished, translations, ancestorComponentIds);
        if (resolved !== node) changed = true;
        return resolved;
      })
    );
    return changed ? result : content;
  }

  let nodeChanged = false;
  let node = content;

  // Resolve richTextComponent nodes
  if (node.type === 'richTextComponent' && node.attrs?.componentId) {
    const componentId = node.attrs.componentId as string;

    // Prevent circular resolution (component embedding itself)
    if (!ancestorComponentIds?.has(componentId)) {
      const comp = components.find(c => c.id === componentId);
      // Pick the variant the rich-text node is bound to (falls back to the
      // first/Default variant when no variant is selected or the requested
      // one was deleted).
      const compVariantLayers = comp ? getComponentVariantLayers(comp, node.attrs.componentVariantId) : [];
      if (comp && compVariantLayers.length) {
        const childAncestors = new Set(ancestorComponentIds);
        childAncestors.add(componentId);

        const overrides = node.attrs.componentOverrides ?? undefined;
        const withOverrides = applyComponentOverrides(compVariantLayers, overrides, comp.variables);
        const withComponents = resolveComponents(withOverrides, components, comp.variables, overrides);
        const withCollections = await resolveCollectionLayers(withComponents, isPublished, undefined, undefined, translations);

        // Recursively resolve rich text components inside the resolved layers
        // (handles Component A → rich text → Component B → collection)
        let fullyResolved = await resolveRichTextCollections(
          withCollections, components, isPublished, translations, childAncestors,
        );

        // Translate the embedded component's layers. Component-scope
        // translations are keyed `component:<comp.id>:layer:...`, so the
        // resolved component id must be passed as the master component id —
        // otherwise the lookup falls back to page scope and never matches.
        if (translations) {
          fullyResolved = injectTranslatedText(fullyResolved, '', translations, {
            includeIncomplete: !isPublished,
            defaultMasterComponentId: comp.id,
          });
        }

        node = {
          ...node,
          attrs: { ...node.attrs, _resolvedLayers: fullyResolved },
        };
        nodeChanged = true;
      }
    }
  }

  // Recurse into content array
  if (Array.isArray(node.content)) {
    const resolvedContent = await resolveTiptapComponentCollections(node.content, components, isPublished, translations, ancestorComponentIds);
    if (resolvedContent !== node.content) {
      node = { ...node, content: resolvedContent };
      nodeChanged = true;
    }
  }

  return nodeChanged ? node : content;
}

/**
 * Pre-resolve collections inside rich text embedded components.
 * Walks all layers, finds dynamic_rich_text variables with richTextComponent nodes,
 * and resolves their collection layers server-side.
 * Tracks ancestor component IDs to prevent infinite circular resolution.
 */
export async function resolveRichTextCollections(
  layers: Layer[],
  components: Component[],
  isPublished: boolean,
  translations?: Record<string, Translation>,
  ancestorComponentIds?: Set<string>,
): Promise<Layer[]> {
  // Rich text resolved from CMS items can embed components the page itself never references
  await ensureReferencedComponents(components, layers);
  if (!components.length) return layers;

  const resolveLayer = async (layer: Layer): Promise<Layer> => {
    let updated = layer;

    // Check if this layer has rich text with potential embedded components
    const textVar = layer.variables?.text;
    if (textVar?.type === 'dynamic_rich_text' && textVar.data?.content) {
      const resolved = await resolveTiptapComponentCollections(
        textVar.data.content, components, isPublished, translations, ancestorComponentIds,
      );
      if (resolved !== textVar.data.content) {
        updated = {
          ...updated,
          variables: {
            ...updated.variables,
            text: { type: 'dynamic_rich_text', data: { content: resolved } },
          },
        };
      }
    }

    // Recurse into children
    if (updated.children?.length) {
      const resolvedChildren = await Promise.all(
        updated.children.map(child => resolveLayer(child))
      );
      if (resolvedChildren.some((c, i) => c !== updated.children![i])) {
        updated = { ...updated, children: resolvedChildren };
      }
    }

    return updated;
  };

  return Promise.all(layers.map(resolveLayer));
}

interface CollectionDataCache {
  itemsByCollection: Map<string, CollectionItemWithValues[]>;
  totalByCollection: Map<string, number>;
  fieldsByCollection: Map<string, CollectionField[]>;
  fieldTypeMap: Record<string, string>;
  itemsById: Map<string, CollectionItemWithValues>;
  /**
   * Load the bound field values for the given items (no-op for items that are
   * already hydrated). Cached items start with only the values needed to
   * filter/sort them; the full bound values are fetched here, for the items
   * that actually render, so a "latest 4 posts" widget no longer pulls every
   * value of every item in the collection.
   */
  hydrate: (itemIds: Iterable<string>) => Promise<void>;
}

/**
 * Collect, per collection, the field IDs whose values must be present on
 * EVERY item before a collection layer can decide which items to render:
 * sort fields, static filter conditions and the back-reference field of
 * inverse-reference lists. Everything else is loaded only for the rendered
 * items (see CollectionDataCache.hydrate).
 */
function collectDecisionFieldIds(layers: Layer[]): Set<string> {
  const ids = new Set<string>();
  const scan = (layer: Layer) => {
    const col = layer.variables?.collection;
    if (col?.id) {
      if (col.sort_by && col.sort_by !== 'none' && col.sort_by !== 'manual' && col.sort_by !== 'random') {
        ids.add(col.sort_by);
      }
      for (const group of col.filters?.groups || []) {
        for (const condition of group.conditions) {
          if (condition.fieldId) ids.add(condition.fieldId);
        }
      }
      if (col.source_field_type === 'inverse_reference' && col.source_field_id) {
        ids.add(col.source_field_id);
      }
    }
    if (layer.children) layer.children.forEach(scan);
  };
  layers.forEach(scan);
  return ids;
}

/**
 * Scan a collection layer's child template and return every CMS field ID
 * that is actually referenced (bound) in the subtree.
 *
 * Returns two sets:
 *  - fieldIds:  simple UUIDs (for DB-level WHERE field_id IN filtering)
 *  - fieldPaths: full dot-separated paths like "refFieldId.targetFieldId"
 *                (for filtering enhancedValues after reference expansion)
 *
 * Stops recursion at child layers that define their own collection scope.
 */
function collectBoundFieldIds(layers: Layer[]): { fieldIds: Set<string>; fieldPaths: Set<string>; pathsByLayerId: Map<string, Set<string>> } {
  const fieldIds = new Set<string>();
  const fieldPaths = new Set<string>();
  // Paths bound with an explicit collection_layer_id pointing at an ancestor
  // collection layer (e.g. a binding inside a nested collection that reads a
  // field from the enclosing collection). These must be re-attributed to that
  // ancestor so its reference paths get resolved on SSR.
  const pathsByLayerId = new Map<string, Set<string>>();

  function addFieldVariable(fv: { type: 'field'; data: { field_id: string | null; relationships?: string[]; collection_layer_id?: string } }) {
    const fid = fv.data.field_id;
    if (!fid) return;
    fieldIds.add(fid);
    const rels = fv.data.relationships || [];
    const path = rels.length > 0 ? [fid, ...rels].join('.') : fid;
    fieldPaths.add(path);

    const clid = fv.data.collection_layer_id;
    if (clid) {
      let set = pathsByLayerId.get(clid);
      if (!set) {
        set = new Set<string>();
        pathsByLayerId.set(clid, set);
      }
      set.add(path);
    }
  }

  function scanInlineVariableTags(html: string) {
    const regex = /<ycode-inline-variable>([\s\S]*?)<\/ycode-inline-variable>/g;
    let m: RegExpExecArray | null;
    while ((m = regex.exec(html)) !== null) {
      try {
        const parsed = JSON.parse(m[1].trim());
        if (parsed.type === 'field' && parsed.data?.field_id) {
          addFieldVariable(parsed);
        }
      } catch { /* skip malformed */ }
    }
  }

  function scanTiptapNode(node: any) {
    if (!node || typeof node !== 'object') return;
    if (node.type === 'dynamicVariable') {
      const v = node.attrs?.variable;
      if (v?.type === 'field' && v.data?.field_id) addFieldVariable(v);
    }
    // richTextLink marks can reference fields (attrs.field is a full FieldVariable)
    if (Array.isArray(node.marks)) {
      for (const mark of node.marks) {
        if (mark.type === 'richTextLink' && mark.attrs) {
          const fv = mark.attrs.field;
          if (fv?.type === 'field' && fv.data?.field_id) addFieldVariable(fv);
          // Also scan inline variables in url/email/phone dynamic text attrs
          for (const k of ['url', 'email', 'phone']) {
            const lv = mark.attrs[k];
            if (lv?.type === 'dynamic_text' && lv.data?.content) {
              scanInlineVariableTags(lv.data.content);
            }
          }
        }
      }
    }
    if (Array.isArray(node.content)) node.content.forEach(scanTiptapNode);
  }

  function scanDesignColorVariable(dcv: any) {
    if (!dcv || typeof dcv !== 'object') return;
    // Grid span bindings (gridColumnSpan/gridRowSpan) are a bare FieldVariable,
    // not wrapped in a `.field` like color bindings are.
    if (dcv.type === 'field' && dcv.data?.field_id) {
      addFieldVariable(dcv);
      return;
    }
    if (dcv.field?.type === 'field') addFieldVariable(dcv.field);
    for (const stops of [dcv.linear?.stops, dcv.radial?.stops]) {
      if (Array.isArray(stops)) {
        for (const stop of stops) {
          if (stop.field?.type === 'field') addFieldVariable(stop.field);
        }
      }
    }
  }

  function scanLayer(layer: Layer) {
    const vars = layer.variables;
    if (!vars) {
      if (layer.children) {
        for (const child of layer.children) {
          if (child.variables?.collection?.id) continue;
          scanLayer(child);
        }
      }
      return;
    }

    // --- text ---
    const tv = vars.text;
    if (tv?.type === 'dynamic_text') {
      scanInlineVariableTags(tv.data.content);
    } else if (tv?.type === 'dynamic_rich_text' && tv.data.content) {
      scanTiptapNode(tv.data.content);
    }

    // --- image.src / image.alt ---
    const img = vars.image;
    if (img?.src?.type === 'field') addFieldVariable(img.src as any);
    if (img?.alt?.type === 'dynamic_text') scanInlineVariableTags((img.alt as any).data.content);

    // --- video.src / video.poster ---
    if (vars.video?.src?.type === 'field') addFieldVariable(vars.video.src as any);
    if (vars.video?.poster?.type === 'field') addFieldVariable(vars.video.poster as any);

    // --- audio.src ---
    if (vars.audio?.src?.type === 'field') addFieldVariable(vars.audio.src as any);

    // --- backgroundImage.src ---
    if (vars.backgroundImage?.src?.type === 'field') addFieldVariable(vars.backgroundImage.src as any);

    // --- link.field ---
    if (vars.link?.field?.type === 'field') addFieldVariable(vars.link.field);

    // --- link.url / link.email / link.phone (dynamic text with inline vars) ---
    for (const k of ['url', 'email', 'phone'] as const) {
      const lv = (vars.link as any)?.[k];
      if (lv?.type === 'dynamic_text') scanInlineVariableTags(lv.data.content);
    }

    // --- iframe.src ---
    if (vars.iframe?.src?.type === 'dynamic_text') scanInlineVariableTags(vars.iframe.src.data.content);

    // --- lightbox filesField ---
    const lbf = layer.settings?.lightbox?.filesField;
    if (lbf?.type === 'field') addFieldVariable(lbf as any);

    // --- design color bindings ---
    if (vars.design) {
      for (const dcv of Object.values(vars.design)) {
        scanDesignColorVariable(dcv);
      }
    }

    // --- conditionalVisibility ---
    if (vars.conditionalVisibility?.groups) {
      for (const g of vars.conditionalVisibility.groups) {
        for (const c of g.conditions) {
          if (c.fieldId) {
            fieldIds.add(c.fieldId);
            fieldPaths.add(c.fieldId);
          }
        }
      }
    }

    // --- collection filters & sort (on the collection layer itself) ---
    if (vars.collection) {
      const col = vars.collection;
      if (col.filters?.groups) {
        for (const g of col.filters.groups) {
          for (const c of g.conditions) {
            if (c.fieldId) {
              fieldIds.add(c.fieldId);
              fieldPaths.add(c.fieldId);
            }
          }
        }
      }
      if (col.sort_by && col.sort_by !== 'none' && col.sort_by !== 'manual' && col.sort_by !== 'random') {
        fieldIds.add(col.sort_by);
        fieldPaths.add(col.sort_by);
      }
      if (col.source_field_id) {
        fieldIds.add(col.source_field_id);
        fieldPaths.add(col.source_field_id);
      }
    }

    // --- settings.optionsSource.sortFieldId ---
    if (layer.settings?.optionsSource?.sortFieldId) {
      fieldIds.add(layer.settings.optionsSource.sortFieldId);
      fieldPaths.add(layer.settings.optionsSource.sortFieldId);
    }

    // Recurse into children, but stop at layers that start a new collection scope
    if (layer.children) {
      for (const child of layer.children) {
        if (child.variables?.collection?.id) continue;
        scanLayer(child);
      }
    }
  }

  layers.forEach(scanLayer);
  return { fieldIds, fieldPaths, pathsByLayerId };
}

function collectAllCollectionIds(layers: Layer[]): Set<string> {
  const ids = new Set<string>();
  const scan = (layer: Layer) => {
    // Skip the virtual multi-asset collection id — it's not a real DB collection,
    // and querying it (invalid UUID) errors the whole batch item fetch, which
    // would leave every real collection on the page with no items.
    const collectionId = layer.variables?.collection?.id;
    if (collectionId && collectionId !== MULTI_ASSET_COLLECTION_ID) ids.add(collectionId);
    if (layer.settings?.optionsSource?.collectionId) ids.add(layer.settings.optionsSource.collectionId);
    if (layer.children) layer.children.forEach(scan);
  };
  layers.forEach(scan);
  return ids;
}

async function buildCollectionCache(
  collectionIds: Set<string>,
  isPublished: boolean,
  boundFieldIds?: Set<string>,
  boundFieldPaths?: Set<string>,
  boundCollectionIds?: Set<string>,
  decisionFieldIds?: Set<string>,
): Promise<CollectionDataCache> {
  const empty: CollectionDataCache = {
    itemsByCollection: new Map(), totalByCollection: new Map(),
    fieldsByCollection: new Map(), fieldTypeMap: {}, itemsById: new Map(),
    hydrate: async () => {},
  };
  if (collectionIds.size === 0) return empty;

  const client = await getSupabaseAdmin();
  if (!client) return empty;

  // Warm the direct DB connection used when the value RPC is unavailable.
  // Not awaited: values normally load through the RPC, so waiting would only
  // add the connection setup to the critical path.
  void getKnexClient()
    .then(knex => knex.raw('select 1'))
    .catch(() => null);

  const ids = Array.from(collectionIds);

  // Phase 1: Fetch fields for all collections (needed to discover reference collections).
  // Count fields are computed but their config is needed during render so layers
  // bound to a count value can resolve correctly. Other computed types (e.g.
  // status) are excluded. Count fields stay after the regular fields.
  const { data: phaseOneFields } = await client
    .from('collection_fields')
    .select('*')
    .in('collection_id', ids)
    .eq('is_published', isPublished)
    .is('deleted_at', null)
    .or('is_computed.eq.false,type.eq.count')
    .order('order', { ascending: true })
    .limit(5000);

  const fieldsData = [
    ...(phaseOneFields || []).filter(f => !f.is_computed),
    ...(phaseOneFields || []).filter(f => f.is_computed),
  ];

  // Discover referenced collections so we can pre-fetch their data too.
  // When boundFieldIds is supplied, only follow reference fields that are bound.
  const refCollectionIds: string[] = [];
  const refFieldIdToCollectionId = new Map<string, string>();
  for (const f of fieldsData || []) {
    if (f.type === 'reference' && f.reference_collection_id) {
      if (!boundFieldIds || boundFieldIds.has(f.id)) {
        // Always map the reference field to its target so relationship paths
        // (refFieldId.targetFieldId) resolve. Only schedule a separate items
        // fetch when the target isn't already a primary collection — otherwise
        // its items are loaded by the primary fetch (with target fields merged
        // into primaryFieldFilter below).
        refFieldIdToCollectionId.set(f.id, f.reference_collection_id);
        if (!collectionIds.has(f.reference_collection_id)) {
          refCollectionIds.push(f.reference_collection_id);
        }
      }
    }
  }

  // Build per-referenced-collection field filters from bound fieldPaths.
  // For a path "refFieldId.targetFieldId", targetFieldId is needed from the ref collection.
  const refCollectionBoundFieldIds = new Map<string, Set<string>>();
  if (boundFieldPaths) {
    for (const path of boundFieldPaths) {
      const parts = path.split('.');
      if (parts.length >= 2) {
        const refFieldId = parts[0];
        const targetFieldId = parts[1];
        const refCollId = refFieldIdToCollectionId.get(refFieldId);
        if (refCollId) {
          if (!refCollectionBoundFieldIds.has(refCollId)) refCollectionBoundFieldIds.set(refCollId, new Set());
          refCollectionBoundFieldIds.get(refCollId)!.add(targetFieldId);
        }
      }
    }
  }

  // Phase 2: Fetch ref collection fields + items in parallel.
  // Items are fetched per-collection because a single `.in('collection_id', [...])`
  // query is bounded by Supabase/PostgREST's `db-max-rows` setting (often 1000),
  // so a large collection can starve smaller ones in the same page.
  // We chunk via `.range()` past the 1000-row cap, stopping once we hit
  // PER_COLLECTION_LIMIT or run out of rows.
  const allCollIds = [...ids, ...refCollectionIds];
  const PER_COLLECTION_LIMIT = 5000;
  const ITEMS_PAGE_SIZE = 1000;

  const fetchItemsForCollection = async (collectionId: string) => {
    const all: any[] = [];
    for (let from = 0; from < PER_COLLECTION_LIMIT; from += ITEMS_PAGE_SIZE) {
      const to = Math.min(from + ITEMS_PAGE_SIZE - 1, PER_COLLECTION_LIMIT - 1);
      let q = client
        .from('collection_items')
        .select('*')
        .eq('collection_id', collectionId)
        .eq('is_published', isPublished)
        .is('deleted_at', null)
        .order('manual_order', { ascending: true })
        .order('created_at', { ascending: false })
        .order('id', { ascending: true }) // Same tie-break as `getOrderedItemIds`
        .range(from, to);
      if (isPublished) q = q.eq('is_publishable', true);
      const { data, error } = await q;
      if (error) throw new Error(`Failed to fetch items: ${error.message}`);
      if (!data || data.length === 0) break;
      all.push(...data);
      if (data.length < (to - from + 1)) break;
    }
    return all;
  };

  const itemsPromise = Promise.all(allCollIds.map(fetchItemsForCollection))
    .then(results => ({ data: results.flat(), error: null as unknown }))
    .catch(error => ({ data: [] as any[], error }));

  const refFieldsPromise = refCollectionIds.length > 0
    ? client.from('collection_fields').select('*')
      .in('collection_id', refCollectionIds)
      .eq('is_published', isPublished)
      .is('deleted_at', null)
      .or('is_computed.eq.false,type.eq.count')
      .order('order', { ascending: true })
      .limit(5000)
    : Promise.resolve({ data: [] as any[] });

  const [{ data: itemsData }, { data: refFieldsRaw }] = await Promise.all([itemsPromise, refFieldsPromise]);

  // Build field structures
  const allFieldsData = [...(fieldsData || []), ...(refFieldsRaw || [])];
  const fieldsByCollection = new Map<string, CollectionField[]>();
  const fieldTypeMap: Record<string, string> = {};
  for (const f of allFieldsData) {
    if (!fieldsByCollection.has(f.collection_id)) fieldsByCollection.set(f.collection_id, []);
    fieldsByCollection.get(f.collection_id)!.push(f);
    fieldTypeMap[f.id] = f.type;
  }

  // Phase 3: Fetch values — filter by bound field IDs when available
  // Partition items: bound primary (have field filter) vs unbound primary (optionsSource etc.) vs ref
  const boundPrimaryItemIds: string[] = [];
  const unboundPrimaryItemIds: string[] = [];
  const refItemIds: string[] = [];
  for (const item of itemsData || []) {
    if (!collectionIds.has(item.collection_id)) {
      refItemIds.push(item.id);
    } else if (boundCollectionIds?.has(item.collection_id)) {
      boundPrimaryItemIds.push(item.id);
    } else {
      unboundPrimaryItemIds.push(item.id);
    }
  }

  // Slug fields are always needed for URL building
  const slugFieldIds: string[] = [];
  for (const [, fields] of fieldsByCollection) {
    const slug = fields.find(f => f.key === 'slug');
    if (slug) slugFieldIds.push(slug.id);
  }

  // Build the field filter for primary collection items
  let primaryFieldFilter: string[] | undefined;
  if (boundFieldIds && boundFieldIds.size > 0) {
    const merged = new Set(boundFieldIds);
    for (const sid of slugFieldIds) merged.add(sid);
    // A primary collection can also be the target of a bound reference path
    // (e.g. a nested collection whose items are referenced by an ancestor's
    // reference field). Include those relationship target fields so the shared
    // primary fetch loads them — otherwise the ancestor's path never resolves.
    for (const [, fids] of refCollectionBoundFieldIds) {
      for (const fid of fids) merged.add(fid);
    }
    primaryFieldFilter = Array.from(merged);
  }

  // Build per-ref-collection field filter and merge into a single array for the batch call
  let refFieldFilter: string[] | undefined;
  if (refCollectionBoundFieldIds.size > 0) {
    const merged = new Set<string>();
    for (const [, fids] of refCollectionBoundFieldIds) {
      for (const fid of fids) merged.add(fid);
    }
    for (const sid of slugFieldIds) merged.add(sid);
    refFieldFilter = Array.from(merged);
  }

  // Fetch values up front only where every item needs them:
  //  - bound collections: just the decision fields (sort / static filter /
  //    inverse-reference source) so the layer can pick its items. The rest of
  //    the bound values are hydrated later for the rendered items only — this
  //    is what keeps a 4-item widget on a 1,000+ item collection cheap.
  //  - optionsSource / other collections: every item renders (select options,
  //    checkbox groups), so load all values as before.
  //  - referenced collections: nothing up front; hydrated when a rendered item
  //    actually points at them.
  const valueFetches: Promise<Record<string, Record<string, any>>>[] = [];
  const decisionFilter = decisionFieldIds && decisionFieldIds.size > 0 ? Array.from(decisionFieldIds) : undefined;
  if (boundPrimaryItemIds.length > 0 && decisionFilter) {
    valueFetches.push(getValuesByItemIds(boundPrimaryItemIds, isPublished, fieldTypeMap, decisionFilter));
  }
  if (unboundPrimaryItemIds.length > 0) {
    valueFetches.push(getValuesByItemIds(unboundPrimaryItemIds, isPublished, fieldTypeMap));
  }
  const valuesByItem: Record<string, Record<string, any>> = {};
  if (valueFetches.length > 0) {
    const results = await Promise.all(valueFetches);
    for (const r of results) Object.assign(valuesByItem, r);
  }

  // Build items-with-values grouped by collection + flat index
  const itemsByCollection = new Map<string, CollectionItemWithValues[]>();
  const totalByCollection = new Map<string, number>();
  const itemsById = new Map<string, CollectionItemWithValues>();

  for (const item of itemsData || []) {
    const withValues: CollectionItemWithValues = { ...item, values: valuesByItem[item.id] || {} };
    if (!itemsByCollection.has(item.collection_id)) {
      itemsByCollection.set(item.collection_id, []);
      totalByCollection.set(item.collection_id, 0);
    }
    itemsByCollection.get(item.collection_id)!.push(withValues);
    totalByCollection.set(item.collection_id, totalByCollection.get(item.collection_id)! + 1);
    itemsById.set(item.id, withValues);
  }

  // Ensure every requested collection has an entry
  for (const id of allCollIds) {
    if (!itemsByCollection.has(id)) { itemsByCollection.set(id, []); totalByCollection.set(id, 0); }
    if (!fieldsByCollection.has(id)) fieldsByCollection.set(id, []);
  }

  // Deferred value loading. Each item is fetched with the same field filter the
  // eager path used to apply to its class (bound primary / referenced), so the
  // values a rendered item ends up with are unchanged — only the timing moved.
  // Unbound items already carry every value.
  const hydrated = new Set<string>(unboundPrimaryItemIds);
  const inFlight = new Map<string, Promise<void>>();
  const refItemIdSet = new Set(refItemIds);

  const hydrate = async (itemIds: Iterable<string>): Promise<void> => {
    const primaryToLoad: string[] = [];
    const refToLoad: string[] = [];
    const waits: Promise<void>[] = [];
    for (const id of itemIds) {
      if (hydrated.has(id) || !itemsById.has(id)) continue;
      const pending = inFlight.get(id);
      if (pending) { waits.push(pending); continue; }
      if (refItemIdSet.has(id)) refToLoad.push(id); else primaryToLoad.push(id);
    }

    const load = async (ids: string[], fieldFilter: string[] | undefined) => {
      if (ids.length === 0) return;
      const promise = (async () => {
        try {
          const values = await getValuesByItemIds(ids, isPublished, fieldTypeMap, fieldFilter);
          for (const id of ids) {
            const item = itemsById.get(id);
            if (item) {
              // Keys already present win: decision fields hold the same stored
              // value, and count fields were computed by enrichItemsWithCountValues
              // and must not be replaced by the (empty) stored row.
              const loaded = values[id] || {};
              for (const fieldId of Object.keys(loaded)) {
                if (!(fieldId in item.values)) item.values[fieldId] = loaded[fieldId];
              }
            }
            hydrated.add(id);
          }
        } finally {
          for (const id of ids) inFlight.delete(id);
        }
      })();
      for (const id of ids) inFlight.set(id, promise);
      waits.push(promise);
    };

    await Promise.all([
      load(primaryToLoad, primaryFieldFilter),
      load(refToLoad, refFieldFilter),
    ]);
    await Promise.all(waits);
  };

  return { itemsByCollection, totalByCollection, fieldsByCollection, fieldTypeMap, itemsById, hydrate };
}

/** Return a shallow copy of `layer` without its `children`. */
function stripChildren(layer: Layer): Omit<Layer, 'children'> {
  const { children: _children, ...rest } = layer;
  return rest;
}

/**
 * Resolve collection layers server-side by fetching their data.
 * Recursively traverses the layer tree and injects collection items.
 * @param layers - Layer tree to resolve
 * @param isPublished - Whether to fetch published or draft items
 * @param parentItemValues - Optional parent item values for multi-reference filtering
 * @param paginationContext - Optional pagination context with page numbers
 * @param translations - Optional translations map for CMS field translations
 */
export async function resolveCollectionLayers(
  layers: Layer[],
  isPublished: boolean,
  parentItemValues?: Record<string, string>,
  paginationContext?: PaginationContext,
  translations?: Record<string, Translation>,
  parentCollectionItemId?: string,
  timezone?: string,
  // The dynamic page's collection item ID. Distinct from `parentCollectionItemId`
  // (which advances as nested collections recurse) because `self` filters always
  // resolve "current page item" against the outermost page item, never the
  // nearest enclosing collection.
  pageCollectionItemId?: string,
  // Seeds the internal layer-data map so bindings inside `layers` that read from
  // an ancestor collection layer (via `collection_layer_id`) resolve correctly
  // even when that ancestor isn't part of `layers`. Used by the filter render
  // path, which resolves a single collection item's children without the
  // enclosing collection layer that SSR would otherwise seed here.
  initialLayerDataMap?: Record<string, Record<string, string>>,
): Promise<Layer[]> {
  // Reuse caller-provided timezone, or fetch once for the entire tree
  if (!timezone) {
    timezone = (await getSettingByKey('timezone') as string | null) || 'UTC';
  }

  // Fetch site-wide globals once for the whole tree so global-source bindings
  // inside collection loops resolve at build time. Keyed by id (== field_id).
  const globalsLoad = buildGlobalsMaps(isPublished);

  // Scan all collection layers to determine which field IDs are actually used in templates
  const allCollectionIds = collectAllCollectionIds(layers);
  const mergedBoundFieldIds = new Set<string>();
  const mergedBoundFieldPaths = new Set<string>();
  const boundFieldPathsByLayerId = new Map<string, Set<string>>();
  const scannedCollectionIds = new Set<string>();

  function scanCollectionLayersForBounds(layerList: Layer[]) {
    for (const layer of layerList) {
      if (layer.variables?.collection?.id) {
        const { fieldIds: fids, fieldPaths: fpaths, pathsByLayerId } = collectBoundFieldIds([layer]);
        for (const fid of fids) mergedBoundFieldIds.add(fid);
        for (const fp of fpaths) mergedBoundFieldPaths.add(fp);
        boundFieldPathsByLayerId.set(layer.id, fpaths);
        scannedCollectionIds.add(layer.variables.collection.id);

        // Re-attribute bindings that target an ancestor collection layer via
        // collection_layer_id (ancestors are scanned before their descendants,
        // so the target set already exists). Without this, a field read from an
        // enclosing collection inside a nested collection never gets its
        // reference paths resolved on SSR and renders empty.
        for (const [targetLayerId, paths] of pathsByLayerId) {
          if (targetLayerId === layer.id) continue;
          let target = boundFieldPathsByLayerId.get(targetLayerId);
          if (!target) {
            target = new Set<string>();
            boundFieldPathsByLayerId.set(targetLayerId, target);
          }
          for (const p of paths) {
            target.add(p);
            mergedBoundFieldPaths.add(p);
          }
        }
      }
      if (layer.children) scanCollectionLayersForBounds(layer.children);
    }
  }
  scanCollectionLayersForBounds(layers);

  // Pre-fetch all collection data in bulk, filtered to bound fields
  const [cache, [globalsData, globalsMeta]] = await Promise.all([
    buildCollectionCache(
      allCollectionIds,
      isPublished,
      mergedBoundFieldIds.size > 0 ? mergedBoundFieldIds : undefined,
      mergedBoundFieldPaths.size > 0 ? mergedBoundFieldPaths : undefined,
      scannedCollectionIds.size > 0 ? scannedCollectionIds : undefined,
      collectDecisionFieldIds(layers),
    ),
    globalsLoad,
  ]);

  // Inject computed count field values into the cached items so layers bound
  // to a count field render the live number on SSR. Counts always reflect
  // published child items, regardless of the surrounding `isPublished` mode.
  const cachedFieldsById = new Map<string, CollectionField>();
  for (const fields of cache.fieldsByCollection.values()) {
    for (const field of fields) cachedFieldsById.set(field.id, field);
  }
  await Promise.all(
    Array.from(cache.itemsByCollection)
      .filter(([, items]) => items.length > 0)
      .map(([collId, items]) => enrichItemsWithCountValues(
        items, collId, isPublished, cache.fieldsByCollection.get(collId) ?? [], cachedFieldsById
      ))
  );

  const resolveLayer = async (
    layer: Layer,
    itemValues?: Record<string, string>,
    parentLayerDataMap?: Record<string, Record<string, string>>,
    parentItemId?: string
  ): Promise<Layer> => {
    // Merge parent's layer data map with layer's own map
    const layerDataMap = { ...parentLayerDataMap, ...(layer._layerDataMap || {}) };
    // Check if this is a collection layer
    const isCollectionLayer = !!layer.variables?.collection?.id;
    const hasOptionsSource = layer.name === 'div' && !!layer.settings?.optionsSource?.collectionId;

    if (isCollectionLayer && !hasOptionsSource) {
      const collectionVariable = getCollectionVariable(layer);

      if (collectionVariable && collectionVariable.id) {
        try {
          // Fetch collection items with layer-specific settings
          const sortBy = collectionVariable.sort_by;
          const sortOrder = collectionVariable.sort_order;
          const sourceFieldId = collectionVariable.source_field_id;
          const sourceFieldType = collectionVariable.source_field_type;
          const sourceFieldSource = collectionVariable.source_field_source;

          // Handle multi-asset collections - build virtual items from asset IDs
          if (sourceFieldType === 'multi_asset' && sourceFieldId && itemValues) {
            const fieldValue = itemValues[sourceFieldId];
            let assetIds = parseMultiAssetFieldValue(fieldValue);

            // Pagination mirrors the regular collection branch below: the asset
            // ID array is the full result set, so totalItems/maxTotal/page
            // slicing all operate on it directly.
            const multiAssetPagination = collectionVariable.pagination;
            const isMultiAssetPaginated = multiAssetPagination?.enabled
              && (multiAssetPagination?.mode === 'pages' || multiAssetPagination?.mode === 'load_more');

            // The collection's configured offset skips leading assets before
            // pagination; fold it into the page offset so it composes with
            // pagination instead of being replaced by it.
            const multiAssetBaseOffset = typeof collectionVariable.offset === 'number' && collectionVariable.offset > 0
              ? collectionVariable.offset
              : 0;

            let multiAssetLimit: number | undefined;
            let multiAssetOffset: number | undefined;
            let multiAssetCurrentPage = 1;
            if (isMultiAssetPaginated) {
              const itemsPerPage = multiAssetPagination!.items_per_page || 10;
              multiAssetCurrentPage = resolveCurrentPage(paginationContext?.pageNumbers, layer.id, multiAssetPagination!.param_name)
                ?? paginationContext?.defaultPage
                ?? 1;
              multiAssetLimit = itemsPerPage;
              multiAssetOffset = multiAssetBaseOffset + (multiAssetCurrentPage - 1) * itemsPerPage;
            } else {
              multiAssetLimit = collectionVariable.limit;
              multiAssetOffset = collectionVariable.offset;
            }

            // When paginated, `limit` is a hard cap on the total (matches the
            // regular collection branch); otherwise it acts as a per-page limit.
            const multiAssetMaxTotal = isMultiAssetPaginated
              && typeof collectionVariable.limit === 'number' && collectionVariable.limit > 0
              ? collectionVariable.limit
              : undefined;
            if (multiAssetMaxTotal != null && assetIds.length > multiAssetMaxTotal) {
              assetIds = assetIds.slice(0, multiAssetMaxTotal);
            }

            const multiAssetTotal = assetIds.length;

            if (multiAssetTotal === 0 && !isMultiAssetPaginated) {
              // No assets - return layer without children
              return { ...layer, children: [] };
            }

            // Slice to the current page (mirrors DB pagination).
            let pageAssetIds = assetIds;
            if (multiAssetLimit || multiAssetOffset) {
              const start = multiAssetOffset || 0;
              pageAssetIds = assetIds.slice(start, multiAssetLimit ? start + multiAssetLimit : undefined);
            }

            // Fetch only the assets shown on this page (returns Record<string, Asset>)
            const assetsById = await getAssetsByIds(pageAssetIds, isPublished);

            // Clone the layer for each asset (like regular collections)
            const clonedLayers: Layer[] = await Promise.all(
              pageAssetIds.map(async (assetId) => {
                const asset = assetsById[assetId];
                if (!asset) return null;

                const virtualValues = buildAssetVirtualValues(asset);

                // Build layer data map: add this layer's data to existing map
                // Must be built before resolving/injecting so children can access parent collection data
                const updatedLayerDataMap = {
                  ...layerDataMap,
                  [layer.id]: virtualValues,
                };

                // Resolve children for THIS specific asset's virtual values
                const resolvedChildren = layer.children?.length
                  ? await Promise.all(layer.children.map(child => resolveLayer(child, virtualValues, updatedLayerDataMap)))
                  : [];

                // Inject virtual field data into the resolved children
                const injectedChildren = await Promise.all(
                  resolvedChildren.map(child =>
                    injectCollectionData(child, virtualValues, undefined, isPublished, updatedLayerDataMap, undefined, timezone, globalsData, globalsMeta)
                  )
                );

                // Inject the cloned layer's OWN field variables (e.g. a slide's
                // backgroundImage bound to the virtual __asset_url field). The
                // React renderer resolves these at render time from
                // _collectionItemValues, but static HTML export expects them
                // pre-resolved — so resolve them here against this asset's values.
                // Strip children first to avoid re-injecting the already-resolved
                // per-asset children, then reattach them.
                const layerWithOwnData = await injectCollectionData(
                  {
                    ...layer,
                    variables: { ...layer.variables, collection: undefined },
                    children: [],
                  },
                  virtualValues,
                  undefined,
                  isPublished,
                  updatedLayerDataMap,
                  undefined,
                  timezone,
                  globalsData,
                  globalsMeta
                );

                // Build the cloned layer with original IDs first
                const clonedLayer: Layer = {
                  ...layerWithOwnData,
                  attributes: {
                    ...layer.attributes,
                    'data-collection-item-id': assetId,
                  } as Record<string, any>,
                  children: injectedChildren,
                  _collectionItemValues: virtualValues,
                  _collectionItemId: assetId,
                  _layerDataMap: updatedLayerDataMap,
                };

                // Remap all layer IDs in the subtree to make them unique per asset
                // This ensures animations target the correct elements for each item
                return remapLayerIdsForCollectionItem(clonedLayer, `-item-${assetId}`);
              })
            ).then(results => results.filter((item): item is Layer => item !== null));

            // Build pagination metadata so sibling pagination layers ("Total
            // items", "Page X of Y", Prev/Next) resolve against the asset count.
            let multiAssetPaginationMeta: CollectionPaginationMeta | undefined;
            if (isMultiAssetPaginated && multiAssetPagination) {
              const itemsPerPage = multiAssetPagination.items_per_page || 10;
              // Offset skips leading assets, so the paginated total excludes them.
              const multiAssetDisplayTotal = Math.max(0, multiAssetTotal - multiAssetBaseOffset);
              multiAssetPaginationMeta = {
                currentPage: multiAssetCurrentPage,
                totalPages: Math.ceil(multiAssetDisplayTotal / itemsPerPage),
                totalItems: multiAssetDisplayTotal,
                itemsPerPage,
                layerId: layer.id,
                collectionId: collectionVariable.id,
                mode: multiAssetPagination.mode,
                paramName: multiAssetPagination.param_name,
                itemIds: assetIds,
                isPublished,
                // No sort: multi-asset order is the image order in the field.
                maxTotal: multiAssetMaxTotal,
                baseOffset: multiAssetBaseOffset,
              };
            }

            // Return a fragment layer containing all cloned items
            // _fragment is a special marker that LayerRenderer and layerToHtml handle
            return {
              ...layer,
              id: `${layer.id}-fragment`,
              name: '_fragment',
              classes: [],
              design: undefined,
              attributes: {} as Record<string, any>,
              children: clonedLayers,
              variables: {
                ...layer.variables,
                collection: undefined,
              },
              _paginationMeta: multiAssetPaginationMeta,
            };
          }

          // Check if pagination is enabled (either 'pages' or 'load_more' mode)
          const paginationConfig = collectionVariable.pagination;
          const isPaginated = paginationConfig?.enabled && (paginationConfig?.mode === 'pages' || paginationConfig?.mode === 'load_more');

          // The collection's configured offset skips this many leading records
          // BEFORE pagination. It composes with pagination rather than being
          // replaced by it: page N shows records [baseOffset + (N-1)*perPage ...].
          const baseOffset = typeof collectionVariable.offset === 'number' && collectionVariable.offset > 0
            ? collectionVariable.offset
            : 0;

          // Determine limit and offset based on pagination settings
          let limit: number | undefined;
          let offset: number | undefined;
          let currentPage = 1;

          if (isPaginated) {
            const itemsPerPage = paginationConfig.items_per_page || 10;
            // Get page number from context (either specific to this layer or default)
            currentPage = resolveCurrentPage(paginationContext?.pageNumbers, layer.id, paginationConfig.param_name)
              ?? paginationContext?.defaultPage
              ?? 1;
            limit = itemsPerPage;
            // Fold the base offset into the page offset so the first record is
            // still skipped on every page (not just when pagination is off).
            offset = baseOffset + (currentPage - 1) * itemsPerPage;
          } else {
            // Use legacy limit/offset from collection variable
            limit = collectionVariable.limit;
            offset = collectionVariable.offset;
          }

          // Determine allowed item IDs for reference/inverse-reference filtering
          let allowedItemIds: string[] | undefined;
          if (sourceFieldType === 'inverse_reference' && sourceFieldId && parentItemId) {
            const cachedItems = cache.itemsByCollection.get(collectionVariable.id) || [];
            allowedItemIds = cachedItems
              .filter(item => {
                const val = item.values[sourceFieldId!];
                if (!val) return false;
                // Single reference: bare UUID string. Multi-reference: castValue already
                // JSON-parses the stored array into a JS array, so check membership
                // directly. The legacy `val.includes('"id"')` substring check is kept as
                // a fallback for any value that arrives un-parsed.
                if (Array.isArray(val)) return val.includes(parentItemId);
                if (typeof val === 'string') {
                  return val === parentItemId || val.includes(`"${parentItemId}"`);
                }
                return false;
              })
              .map(item => item.id);
          } else if (sourceFieldId && itemValues) {
            const refValue = itemValues[sourceFieldId];
            if (refValue) {
              if (sourceFieldType === 'reference') {
                allowedItemIds = Array.isArray(refValue) ? refValue : [refValue];
              } else {
                allowedItemIds = parseMultiReferenceValue(refValue);
              }
            } else {
              allowedItemIds = [];
            }
          }

          // Use pre-fetched cache instead of per-collection DB queries
          const collectionFields = cache.fieldsByCollection.get(collectionVariable.id) || [];
          let filteredItems = [...(cache.itemsByCollection.get(collectionVariable.id) || [])];

          if (allowedItemIds !== undefined) {
            const allowedSet = new Set(allowedItemIds);
            filteredItems = filteredItems.filter(i => allowedSet.has(i.id));
          }

          // Apply static collection filters early so totalItems, pagination
          // slicing, and the `itemIds` we hand off to load_more all reflect
          // the same constrained set. Input-linked conditions are skipped
          // here — they run client-side via FilterableCollection.
          const collectionFilters = collectionVariable.filters;
          const staticFilters = collectionFilters?.groups?.length ? {
            ...collectionFilters,
            groups: collectionFilters.groups.map(group => ({
              ...group,
              conditions: group.conditions.filter(c => !c.inputLayerId),
            })).filter(group => group.conditions.length > 0),
          } : null;
          const hasStaticFilters = !!staticFilters && staticFilters.groups.length > 0;

          if (hasStaticFilters) {
            filteredItems = filteredItems.filter(item =>
              evaluateVisibility(staticFilters!, {
                collectionLayerData: item.values,
                pageCollectionData: parentItemValues ?? null,
                pageCollectionCounts: {},
                currentItemId: item.id,
                pageCollectionItemId: pageCollectionItemId ?? parentCollectionItemId,
                timezone,
              })
            );
          }

          // Load more and filters reuse the seed to continue the same random order
          const sortSeed = sortBy === 'random' ? createSortSeed() : undefined;

          // Sort the FULL filtered set BEFORE capping or paginating. The
          // maxTotal cap and the page slice must operate on already-sorted
          // data; otherwise (for field sorts) the cap is applied in cache
          // order (manual_order/created_at) and can drop items that should
          // appear first after sorting, producing a scattered/incomplete
          // result that diverges from the canvas (which sorts at the DB level).
          if (sortBy && sortBy !== 'none') {
            if (sortBy === 'manual') {
              filteredItems.sort((a, b) => a.manual_order - b.manual_order);
            } else if (sortSeed) {
              filteredItems = shuffleBySeed(filteredItems, sortSeed, item => item.id);
            } else {
              filteredItems.sort((a, b) => {
                const aStr = String(a.values[sortBy] || '');
                const bStr = String(b.values[sortBy] || '');
                const aNum = aStr.trim() !== '' ? Number(aStr) : NaN;
                const bNum = bStr.trim() !== '' ? Number(bStr) : NaN;

                if (!isNaN(aNum) && !isNaN(bNum)) {
                  return sortOrder === 'desc' ? bNum - aNum : aNum - bNum;
                }

                const comparison = aStr.localeCompare(bStr);
                return sortOrder === 'desc' ? -comparison : comparison;
              });
            }
          }

          // When pagination is enabled, `collectionVariable.limit` acts as a
          // hard cap on the total — both for the displayed count and for how
          // far `load_more` can page. Without pagination, the slice below
          // applies it as a per-page limit instead.
          const maxTotal = isPaginated && typeof collectionVariable.limit === 'number' && collectionVariable.limit > 0
            ? collectionVariable.limit
            : undefined;
          if (maxTotal != null && filteredItems.length > maxTotal) {
            filteredItems = filteredItems.slice(0, maxTotal);
          }

          // Static filters shrink the candidate pool — propagate the final
          // ID list so the load_more API uses it as its candidate pool
          // (otherwise it falls back to all collection items and bypasses
          // the layer's static filters).
          if (hasStaticFilters) {
            allowedItemIds = filteredItems.map(item => item.id);
          }

          const totalItems = filteredItems.length;

          // Apply limit/offset to the sorted, capped set (mirrors DB pagination).
          let sortedItems = filteredItems;
          if (limit || offset) {
            const start = offset || 0;
            sortedItems = filteredItems.slice(start, limit ? start + limit : undefined);
          }

          // Find slug field for building collection item URLs
          const slugField = collectionFields.find(f => f.key === 'slug');

          // Only the items that made it onto this page need their full bound
          // values; load them now (cache hit for anything already hydrated).
          const sortedItemIds = sortedItems.map(item => item.id);
          await Promise.all([
            cache.hydrate(sortedItemIds),
            // Pre-process all items: translations + date formatting (pure computation)
            ensureCmsTranslations(translations, sortedItemIds),
          ]);
          const preprocessed = sortedItems.map(item => {
            let translatedValues = applyCmsTranslations(item.id, item.values, collectionFields, translations, { includeIncomplete: !isPublished });
            const rawTranslatedValues = { ...translatedValues };
            translatedValues = formatDateFieldsInItemValues(translatedValues, collectionFields, timezone);
            return { item, translatedValues, rawTranslatedValues };
          });

          const layerBoundPaths = boundFieldPathsByLayerId.get(layer.id);
          const allEnhancedValues = await batchResolveReferenceFields(
            preprocessed.map(p => p.translatedValues),
            collectionFields,
            isPublished,
            cache,
            layerBoundPaths,
            translations,
          );
          const clonedLayers: Layer[] = await Promise.all(
            preprocessed.map(async ({ item, rawTranslatedValues }, index) => {
              const enhancedValues = allEnhancedValues[index];
              const rawEnhancedValues = { ...enhancedValues, ...rawTranslatedValues };

              // Extract slug for URL building
              const itemSlug = slugField ? (enhancedValues[slugField.id] || item.values[slugField.id]) : undefined;

              // Build layer data map: add this layer's data (with resolved references) to existing map
              // Must be built before resolving/injecting so children can access parent collection data
              const updatedLayerDataMap = {
                ...layerDataMap,
                [layer.id]: enhancedValues,
              };

              // Resolve children for THIS specific item's values
              // This ensures nested collection layers filter based on this item's reference fields
              // Pass item.id so inverse reference children can query by parent item ID
              const resolvedChildren = layer.children?.length
                ? await Promise.all(layer.children.map(child => resolveLayer(child, enhancedValues, updatedLayerDataMap, item.id)))
                : [];

              // Then inject field data into the resolved children
              const injectedChildren = await Promise.all(
                resolvedChildren.map(child =>
                  injectCollectionData(child, enhancedValues, collectionFields, isPublished, updatedLayerDataMap, rawEnhancedValues, timezone, globalsData, globalsMeta)
                )
              );

              // Filter _collectionItemValues to only bound paths (reduces payload in draft/preview)
              let filteredValues = enhancedValues;
              if (layerBoundPaths && layerBoundPaths.size > 0) {
                filteredValues = {};
                for (const key of Object.keys(enhancedValues)) {
                  if (layerBoundPaths.has(key)) {
                    filteredValues[key] = enhancedValues[key];
                  }
                }
              }

              // Resolve the layer's own bindings (e.g. a background image bound
              // to the item's image field). Leaving them for render time breaks
              // published pages, which strip _collectionItemValues before the
              // client boundary. Children are already injected above.
              const layerWithOwnData = await injectCollectionData(
                {
                  ...layer,
                  variables: { ...layer.variables, collection: undefined },
                  children: [],
                },
                enhancedValues,
                collectionFields,
                isPublished,
                updatedLayerDataMap,
                rawEnhancedValues,
                timezone,
                globalsData,
                globalsMeta
              );

              // Build the cloned layer with original IDs first
              const clonedLayer: Layer = {
                ...layerWithOwnData,
                attributes: {
                  ...layer.attributes,
                  'data-collection-item-id': item.id,
                } as Record<string, any>,
                children: injectedChildren,
                _collectionItemValues: filteredValues,
                _collectionItemId: item.id,
                _collectionItemSlug: itemSlug,
                _layerDataMap: updatedLayerDataMap,
              };

              // Remap all layer IDs in the subtree to make them unique per item
              // This ensures animations target the correct elements for each collection item
              return remapLayerIdsForCollectionItem(clonedLayer, `-item-${item.id}`);
            })
          );
          // Build pagination metadata if pagination is enabled
          let paginationMeta: CollectionPaginationMeta | undefined;
          if (isPaginated && paginationConfig) {
            const itemsPerPage = paginationConfig.items_per_page || 10;
            // `totalItems` counts the capped pool; the offset skips leading
            // records, so the paginated total (and page count) is the pool
            // minus the offset.
            const displayTotal = Math.max(0, totalItems - baseOffset);
            paginationMeta = {
              currentPage,
              totalPages: Math.ceil(displayTotal / itemsPerPage),
              totalItems: displayTotal,
              itemsPerPage,
              layerId: layer.id,
              collectionId: collectionVariable.id,
              mode: paginationConfig.mode, // 'pages' or 'load_more'
              paramName: paginationConfig.param_name,
              itemIds: allowedItemIds, // For multi-reference filtering in load_more
              // Store the original layer template for load_more client-side rendering
              layerTemplate: paginationConfig.mode === 'load_more' ? layer.children : undefined,
              collectionLayer: paginationConfig.mode === 'load_more'
                ? stripChildren(layer)
                : undefined,
              isPublished,
              sortBy: collectionVariable.sort_by,
              sortOrder: collectionVariable.sort_order,
              sortSeed,
              maxTotal,
              baseOffset,
            };
          }

          // Build children array - just the cloned items
          // Pagination is now a sibling layer, not added here
          const fragmentChildren = clonedLayers;

          // Check if this collection has any runtime-linked controls (filters or sorting)
          const hasLinkedFilters = !!(
            collectionFilters?.groups?.some(g =>
              g.conditions.some(c => !!c.inputLayerId || !!c.inputLayerId2)
            ) ||
            collectionVariable.sort_by_inputLayerId ||
            collectionVariable.sort_order_inputLayerId
          );

          // Return a fragment layer - LayerRenderer will render children directly without wrapper
          return {
            ...layer,
            id: `${layer.id}-fragment`,
            name: '_fragment',  // Special marker for LayerRenderer to unwrap
            classes: [],
            design: undefined,
            attributes: {} as Record<string, any>,
            children: fragmentChildren,
            variables: {
              ...layer.variables,
              collection: undefined,
            },
            // Store pagination meta for client hydration (SSR only)
            _paginationMeta: paginationMeta,
            // Store filter config for client-side filtering (when collection has linked filter inputs)
            _filterConfig: hasLinkedFilters ? {
              collectionId: collectionVariable.id,
              collectionLayerId: layer.id,
              filters: collectionFilters || { groups: [] },
              sortBy: collectionVariable.sort_by,
              sortOrder: collectionVariable.sort_order,
              sortSeed,
              sortByInputLayerId: collectionVariable.sort_by_inputLayerId,
              sortOrderInputLayerId: collectionVariable.sort_order_inputLayerId,
              limit: isPaginated ? paginationConfig.items_per_page : collectionVariable.limit,
              maxTotal,
              baseOffset,
              paginationMode: isPaginated ? paginationConfig.mode : undefined,
              paginationParamName: isPaginated ? paginationConfig.param_name : undefined,
              layerTemplate: layer.children || [],
              collectionLayerClasses: Array.isArray(layer.classes) ? layer.classes : (layer.classes ? [layer.classes] : []),
              collectionLayerTag: layer.name || 'div',
              isPublished,
              // Full collection layer (sans children) — used to rebuild the
              // proper wrapper (link/action/attributes) when items are
              // re-rendered client-side via filter/load-more.
              collectionLayer: stripChildren(layer),
            } : undefined,
          };
        } catch (error) {
          console.error(`Failed to resolve collection layer ${layer.id}:`, error);
          return {
            ...layer,
            children: layer.children ? await Promise.all(layer.children.map(child => resolveLayer(child, itemValues, layerDataMap, parentItemId))) : undefined,
          };
        }
      }
    }

    // Collection-sourced select: replace children with options from a collection
    if (layer.name === 'select' && layer.settings?.optionsSource?.collectionId) {
      try {
        const sourceCollectionId = layer.settings.optionsSource.collectionId;
        let sourceItems = [...(cache.itemsByCollection.get(sourceCollectionId) || [])];
        const sourceFields = cache.fieldsByCollection.get(sourceCollectionId) || [];
        const opts = layer.settings.optionsSource;
        // Every option renders, so make sure the items carry their values even
        // when the same collection is also bound to a collection layer.
        await cache.hydrate(sourceItems.map(item => item.id));

        const displayField = findDisplayField(sourceFields);

        if (opts.sortFieldId) {
          const sortField = sourceFields.find(f => f.id === opts.sortFieldId);
          if (sortField) {
            const dir = opts.sortOrder === 'desc' ? -1 : 1;
            sourceItems = [...sourceItems].sort((a, b) => {
              const aVal = String(a.values[sortField.id] ?? '');
              const bVal = String(b.values[sortField.id] ?? '');
              return aVal.localeCompare(bVal, undefined, { numeric: true, sensitivity: 'base' }) * dir;
            });
          }
        }

        const defaultItemId = opts.defaultItemId;
        const hasDefault = !!(defaultItemId && sourceItems.some(i => i.id === defaultItemId));

        const existingPlaceholder = layer.children?.find(
          (c) => c.name === 'option' && c.settings?.isPlaceholder
        );
        const placeholderText = (
          existingPlaceholder?.variables?.text?.type === 'dynamic_text'
            ? existingPlaceholder.variables.text.data.content
            : null
        ) || 'All';
        const placeholderOption: Layer = {
          id: existingPlaceholder?.id || `${layer.id}-opt-placeholder`,
          name: 'option',
          classes: '',
          attributes: { value: '' },
          settings: { isPlaceholder: true },
          variables: {
            text: { type: 'dynamic_text' as const, data: { content: placeholderText } },
          },
        };

        await ensureCmsTranslations(translations, sourceItems.map(item => item.id));
        const generatedOptions: Layer[] = sourceItems.map(item => {
          const translatedValues = applyCmsTranslations(item.id, item.values, sourceFields, translations, { includeIncomplete: !isPublished });
          const label = displayField ? (translatedValues[displayField.id] || 'Untitled') : 'Untitled';
          return {
            id: `${layer.id}-opt-${item.id}`,
            name: 'option',
            classes: '',
            attributes: { value: item.id },
            variables: {
              text: { type: 'dynamic_text' as const, data: { content: String(label) } },
            },
          };
        });

        return {
          ...layer,
          attributes: {
            ...(layer.attributes || {}),
            ...(hasDefault ? { value: defaultItemId } : { value: '' }),
          },
          children: [placeholderOption, ...generatedOptions],
        };
      } catch (error) {
        console.error(`Failed to resolve collection-sourced select options for layer ${layer.id}:`, error);
      }
    }

    // Helper to find a specific input type in a layer's children tree
    const findInputByType = (children: Layer[] | undefined, type: string): Layer | undefined => {
      if (!children) return undefined;
      for (const c of children) {
        if (c.name === 'input' && c.attributes?.type === type) return c;
        if (c.children) { const found = findInputByType(c.children, type); if (found) return found; }
      }
      return undefined;
    };

    // Build a _fragment layer from a collection-sourced input group (checkbox or radio)
    const buildInputGroupFragment = (
      inputType: 'checkbox' | 'radio',
      items: { id: string; values: Record<string, string> }[],
      fields: { id: string; type: string; key?: string | null; fillable?: boolean }[],
    ): Layer => {
      const opts = layer.settings!.optionsSource!;
      const displayField = findDisplayField(fields as CollectionField[]);
      const prefix = inputType === 'checkbox' ? 'cb' : 'rb';

      if (opts.sortFieldId) {
        const sortField = fields.find(f => f.id === opts.sortFieldId);
        if (sortField) {
          const dir = opts.sortOrder === 'desc' ? -1 : 1;
          items = [...items].sort((a, b) => {
            const aVal = String(a.values[sortField.id] ?? '');
            const bVal = String(b.values[sortField.id] ?? '');
            return aVal.localeCompare(bVal, undefined, { numeric: true, sensitivity: 'base' }) * dir;
          });
        }
      }

      const templateInput = findInputByType(layer.children, inputType);
      const templateText = layer.children?.find(c => c.name === 'text');

      const inputIdPrefix = templateInput?.id || layer.id;
      const baseName = templateInput?.attributes?.name || templateInput?.settings?.id || layer.id;
      const inputName = inputType === 'checkbox'
        ? (baseName.endsWith('[]') ? baseName : `${baseName}[]`)
        : baseName;

      // Preserve template input attributes (required, disabled, etc.)
      const { type: _t, name: _n, value: _v, checked: _c, ...inheritedInputAttrs } = templateInput?.attributes || {};

      const generatedChildren: Layer[] = items.map(item => {
        const translatedValues = applyCmsTranslations(item.id, item.values, fields as CollectionField[], translations, { includeIncomplete: !isPublished });
        const label = displayField ? (translatedValues[displayField.id] || 'Untitled') : 'Untitled';
        const isDefault = inputType === 'checkbox'
          ? (opts.defaultItemIds || []).includes(item.id)
          : opts.defaultItemId === item.id;

        return {
          id: `${inputIdPrefix}-${prefix}-${item.id}`,
          name: 'div',
          settings: { tag: 'label' },
          classes: layer.classes || '',
          children: [
            {
              id: `${inputIdPrefix}-${prefix}-${item.id}-input`,
              name: 'input',
              classes: templateInput?.classes || '',
              attributes: {
                ...inheritedInputAttrs,
                type: inputType,
                name: inputName,
                value: item.id,
                ...(isDefault ? { checked: 'true' } : {}),
              },
              design: templateInput?.design,
            },
            {
              id: `${inputIdPrefix}-${prefix}-${item.id}-text`,
              name: 'text',
              classes: templateText?.classes || '',
              design: templateText?.design,
              variables: {
                text: { type: 'dynamic_text' as const, data: { content: String(label) } },
              },
            },
          ],
        } as Layer;
      });

      const { collection: _col, ...restVariables } = layer.variables || {};
      return {
        ...layer,
        id: `${layer.id}-fragment`,
        name: '_fragment',
        classes: [],
        design: undefined,
        attributes: {} as Record<string, any>,
        variables: Object.keys(restVariables).length > 0 ? restVariables : undefined,
        children: generatedChildren,
      };
    };

    // Collection-sourced checkbox/radio group: replace children with inputs from a collection
    if (layer.name === 'div' && layer.settings?.optionsSource?.collectionId) {
      const inputType = findInputByType(layer.children, 'checkbox') ? 'checkbox'
        : findInputByType(layer.children, 'radio') ? 'radio'
          : null;

      if (inputType) {
        try {
          const sourceCollectionId = layer.settings.optionsSource.collectionId;
          const items = cache.itemsByCollection.get(sourceCollectionId) || [];
          const fields = cache.fieldsByCollection.get(sourceCollectionId) || [];
          const itemIds = items.map(item => item.id);
          await Promise.all([cache.hydrate(itemIds), ensureCmsTranslations(translations, itemIds)]);
          return buildInputGroupFragment(inputType, items, fields);
        } catch (error) {
          console.error(`Failed to resolve collection-sourced ${inputType} options for layer ${layer.id}:`, error);
        }
      }
    }

    // Recursively resolve children, passing current item values and layer data map
    if (layer.children) {
      return {
        ...layer,
        children: await Promise.all(layer.children.map(child => resolveLayer(child, itemValues, layerDataMap, parentItemId))),
      };
    }

    return layer;
  };

  const result = await Promise.all(layers.map(layer => resolveLayer(layer, parentItemValues, initialLayerDataMap, parentCollectionItemId)));

  // Collect pagination metadata from all fragments
  const paginationMetaMap = collectPaginationMeta(result);

  // Update pagination sibling layers with correct meta
  function updatePaginationSiblings(layerList: Layer[]): Layer[] {
    return layerList.map(layer => {
      // Check if this is a pagination wrapper (has data-pagination-for attribute)
      const paginationFor = layer.attributes?.['data-pagination-for'];
      if (paginationFor && paginationMetaMap[paginationFor]) {
        // Update this pagination layer with the meta
        return updatePaginationLayerWithMeta(layer, paginationMetaMap[paginationFor], String(paginationFor), paginationContext);
      }

      // Recursively update children
      if (layer.children) {
        return {
          ...layer,
          children: updatePaginationSiblings(layer.children),
        };
      }

      return layer;
    });
  }

  const resultWithPagination = updatePaginationSiblings(result);

  // Third pass: Filter layers by conditional visibility
  // We need to compute collection counts first, then filter
  // parentItemValues is the page collection data for dynamic pages
  const filteredResult = filterByVisibility(resultWithPagination, undefined, parentItemValues, pageCollectionItemId ?? parentCollectionItemId, timezone);

  return filteredResult;
}

/**
 * Compute item counts for all collection layers in a layer tree
 * Used for evaluating page collection visibility conditions
 */
function computeCollectionCounts(layers: Layer[]): Record<string, number> {
  const counts: Record<string, number> = {};

  function traverse(layerList: Layer[]) {
    for (const layer of layerList) {
      // If this is a fragment containing cloned collection items, count them
      if (layer.name === '_fragment' && layer.children) {
        // Find the original layer ID (before -fragment suffix)
        const originalId = layer.id.replace('-fragment', '');
        counts[originalId] = layer.children.length;
      }

      // Also check for pre-resolved collection items
      if (layer._collectionItems) {
        counts[layer.id] = layer._collectionItems.length;
      }

      if (layer.children) {
        traverse(layer.children);
      }
    }
  }

  traverse(layers);
  return counts;
}

/**
 * Find collection layer IDs that have linked filters (_filterConfig).
 * These need special handling for conditional visibility (has_no_items etc.)
 * since filtered counts change at runtime.
 */
function findFilterableCollectionIds(layers: Layer[]): Set<string> {
  const ids = new Set<string>();
  function traverse(layerList: Layer[]) {
    for (const layer of layerList) {
      if (layer._filterConfig) {
        ids.add(layer._filterConfig.collectionLayerId);
      }
      if (layer.children) traverse(layer.children);
    }
  }
  traverse(layers);
  return ids;
}

/**
 * Check if a layer's conditional visibility references a filterable collection
 * via page_collection conditions (has_no_items, has_items, item_count).
 * Returns the collection layer ID if found, null otherwise.
 */
function getFilterableCollectionTarget(
  conditionalVisibility: import('@/types').ConditionalVisibility,
  filterableIds: Set<string>
): { collectionLayerId: string; operator: string; compareOperator?: string; compareValue?: number } | null {
  for (const group of conditionalVisibility.groups || []) {
    for (const condition of group.conditions) {
      if (
        condition.source === 'page_collection' &&
        condition.collectionLayerId &&
        filterableIds.has(condition.collectionLayerId) &&
        (condition.operator === 'has_no_items' || condition.operator === 'has_items' || condition.operator === 'item_count')
      ) {
        return {
          collectionLayerId: condition.collectionLayerId,
          operator: condition.operator,
          compareOperator: condition.compareOperator,
          compareValue: condition.compareValue,
        };
      }
    }
  }
  return null;
}

/**
 * Filter layers by conditional visibility rules
 * @param layers - Layer tree to filter
 * @param collectionLayerData - Current collection layer item values for field conditions
 * @param pageCollectionData - Page collection data for dynamic pages
 * @param pageCollectionItemId - ID of the dynamic page's collection item, when on a dynamic page
 * @returns Filtered layer tree with hidden layers removed
 */
function filterByVisibility(
  layers: Layer[],
  collectionLayerData?: Record<string, string>,
  pageCollectionData?: Record<string, string> | null,
  pageCollectionItemId?: string | null,
  timezone: string = 'UTC',
): Layer[] {
  const pageCollectionCounts = computeCollectionCounts(layers);
  const filterableCollectionIds = findFilterableCollectionIds(layers);

  function filterLayer(
    layer: Layer,
    currentCollectionLayerData?: Record<string, string>,
    currentItemId?: string,
  ): Layer | null {
    const effectiveCollectionLayerData = layer._collectionItemValues || currentCollectionLayerData;
    const effectiveCurrentItemId = layer._collectionItemId || currentItemId;

    const conditionalVisibility = layer.variables?.conditionalVisibility;
    if (conditionalVisibility && conditionalVisibility.groups?.length > 0) {
      const isVisible = evaluateVisibility(conditionalVisibility, {
        collectionLayerData: effectiveCollectionLayerData,
        pageCollectionData,
        pageCollectionCounts,
        currentItemId: effectiveCurrentItemId,
        pageCollectionItemId,
        timezone,
      });
      const filterTarget = getFilterableCollectionTarget(conditionalVisibility, filterableCollectionIds);
      if (filterTarget) {
        const attributes: Record<string, any> = {
          ...(layer.attributes || {}),
        };
        if (filterTarget.operator === 'has_no_items') {
          attributes['data-collection-empty-state'] = filterTarget.collectionLayerId;
        } else if (filterTarget.operator === 'has_items') {
          attributes['data-collection-has-items'] = filterTarget.collectionLayerId;
        } else if (filterTarget.operator === 'item_count') {
          attributes['data-collection-item-count'] = filterTarget.collectionLayerId;
          attributes['data-collection-item-count-op'] = filterTarget.compareOperator || 'eq';
          attributes['data-collection-item-count-value'] = String(filterTarget.compareValue ?? 0);
        }
        return {
          ...layer,
          _dynamicStyles: {
            ...(layer._dynamicStyles || {}),
            display: isVisible ? '' : 'none',
          },
          attributes,
          children: layer.children
            ? layer.children
              .map(child => filterLayer(child, effectiveCollectionLayerData, effectiveCurrentItemId))
              .filter((child): child is Layer => child !== null)
            : undefined,
        };
      }
      // Layers whose visibility depends on a date preset ($today, etc.)
      // are kept in the tree even when the export-time evaluation is false,
      // so the static-export client-side runtime can re-evaluate against
      // the current date and reveal/hide them as time passes. Only the
      // date-preset conditions are re-evaluated on the client; every other
      // condition (text, number, reference, presence, page_collection, …)
      // is evaluated once here and its result baked in — so the runtime
      // never has to reimplement the full visibility engine. layerToHtml
      // serializes this onto a data attribute, gated on
      // pageLinkContext.isStaticExport — live SSR sees the layer present
      // but display:none, which renders identically to a removed layer.
      if (hasDynamicDateRule(conditionalVisibility)) {
        const visibilityContext = {
          collectionLayerData: effectiveCollectionLayerData,
          pageCollectionData,
          pageCollectionCounts,
          currentItemId: effectiveCurrentItemId,
          pageCollectionItemId,
          timezone,
        };
        const groups = conditionalVisibility.groups.map(group => ({
          conditions: (group.conditions || []).map((condition): DynamicVisibilityCondition => {
            if (isDynamicDateCondition(condition) && condition.fieldId) {
              const v = resolveFieldFromSources(
                condition.fieldId,
                undefined,
                effectiveCollectionLayerData,
                pageCollectionData,
              );
              return {
                dynamic: true,
                operator: condition.operator,
                value: String(condition.value ?? ''),
                fieldValue: String(v ?? ''),
                dateOnly: condition.fieldType === 'date_only',
              };
            }
            return {
              dynamic: false,
              result: evaluateCondition(condition, visibilityContext),
            };
          }),
        }));
        return {
          ...layer,
          _dynamicStyles: {
            ...(layer._dynamicStyles || {}),
            display: isVisible ? '' : 'none',
          },
          _dynamicVisibilityRule: { timezone, groups },
          children: layer.children
            ? layer.children
              .map(child => filterLayer(child, effectiveCollectionLayerData, effectiveCurrentItemId))
              .filter((child): child is Layer => child !== null)
            : undefined,
        };
      }
      if (!isVisible) {
        return null;
      }
    }

    if (layer.children) {
      const filteredChildren = layer.children
        .map(child => filterLayer(child, effectiveCollectionLayerData, effectiveCurrentItemId))
        .filter((child): child is Layer => child !== null);

      return {
        ...layer,
        children: filteredChildren,
      };
    }

    return layer;
  }

  return layers
    .map(layer => filterLayer(layer, collectionLayerData, pageCollectionItemId ?? undefined))
    .filter((layer): layer is Layer => layer !== null);
}

/**
 * Update a pagination layer with dynamic meta (page info text, button states)
 * @param layer - The pagination layer to update
 * @param meta - Pagination metadata
 * @param collectionLayerId - Collection the controls paginate
 * @param paginationContext - Request context supplying the URL to link to
 * @returns Updated layer with dynamic content
 */
function updatePaginationLayerWithMeta(
  layer: Layer,
  meta: CollectionPaginationMeta,
  collectionLayerId: string,
  paginationContext?: PaginationContext,
): Layer {
  const { currentPage, totalPages, totalItems, itemsPerPage, mode } = meta;

  // Deep clone to avoid mutation
  const updatedLayer: Layer = JSON.parse(JSON.stringify(layer));

  // No results: hide the entire pagination wrapper rather than rendering
  // controls with empty/zero text.
  if (totalItems <= 0) {
    updatedLayer.classes = Array.isArray(updatedLayer.classes)
      ? [...updatedLayer.classes, 'hidden']
      : `${updatedLayer.classes || ''} hidden`.trim();
  }

  const numbers = buildPaginationNumbers(meta);

  /**
   * Render a prev/next control as a real `<a href>` so crawlers can follow it.
   * The client runtime still intercepts plain clicks for the loading state.
   */
  function applyPaginationLink(l: Layer, direction: 'prev' | 'next'): void {
    const link = buildPaginationLinkAttrs({
      direction,
      meta,
      collectionLayerId,
      basePath: paginationContext?.basePath,
      queryString: paginationContext?.queryString,
    });

    if (!link) return;

    l.settings = { ...l.settings, tag: link.tag };
    l.attributes = l.attributes || {};
    l.attributes.href = link.href;
    l.attributes.rel = link.rel;
  }

  // Helper to recursively update layers
  function updateLayerRecursive(l: Layer): void {
    if (l.id?.endsWith('-pagination-info')) {
      // Modern templates embed `pagination` inline variables — stash the numbers
      // so renderers (and the translated template) resolve them at display time.
      // Legacy content without chips keeps the hardcoded replacement.
      if (hasPaginationVariables(l.variables?.text)) {
        l._paginationNumbers = numbers;
      } else {
        l.variables = {
          ...l.variables,
          text: { type: 'dynamic_text', data: { content: `Page ${currentPage} of ${totalPages}` } }
        };
      }
    }

    if (l.id?.endsWith('-pagination-count')) {
      if (hasPaginationVariables(l.variables?.text)) {
        l._paginationNumbers = numbers;
      } else {
        const shownItems = Math.min(itemsPerPage, totalItems);
        l.variables = {
          ...l.variables,
          text: { type: 'dynamic_text', data: { content: `Showing ${shownItems} of ${totalItems}` } }
        };
      }
    }

    // Update previous button state
    if (l.id?.endsWith('-pagination-prev')) {
      const isFirstPage = currentPage <= 1;
      l.attributes = l.attributes || {};
      l.attributes['data-current-page'] = String(currentPage);
      if (isFirstPage) {
        l.attributes.disabled = true;
        l.classes = Array.isArray(l.classes)
          ? [...l.classes, 'opacity-50', 'cursor-not-allowed']
          : `${l.classes || ''} opacity-50 cursor-not-allowed`;
      } else {
        applyPaginationLink(l, 'prev');
      }
    }

    // Update next button state
    if (l.id?.endsWith('-pagination-next')) {
      const isLastPage = currentPage >= totalPages;
      l.attributes = l.attributes || {};
      l.attributes['data-current-page'] = String(currentPage);
      if (isLastPage) {
        l.attributes.disabled = true;
        l.classes = Array.isArray(l.classes)
          ? [...l.classes, 'opacity-50', 'cursor-not-allowed']
          : `${l.classes || ''} opacity-50 cursor-not-allowed`;
      } else {
        applyPaginationLink(l, 'next');
      }
    }

    // Hide load more button when all items shown (in load_more mode)
    if (l.id?.endsWith('-pagination-loadmore')) {
      const allItemsShown = itemsPerPage >= totalItems;
      if (allItemsShown) {
        l.classes = Array.isArray(l.classes)
          ? [...l.classes, 'hidden']
          : `${l.classes || ''} hidden`;
      }
    }

    // Recursively update children
    if (l.children) {
      l.children.forEach(updateLayerRecursive);
    }
  }

  updateLayerRecursive(updatedLayer);
  return updatedLayer;
}

/**
 * Generate a pagination wrapper layer with Previous/Next buttons
 * This is injected as a sibling after the collection fragment
 * @param collectionLayerId - Original collection layer ID
 * @param paginationMeta - Pagination metadata
 * @returns Layer structure for pagination controls
 */
export function generatePaginationWrapper(
  collectionLayerId: string,
  paginationMeta: CollectionPaginationMeta
): Layer {
  const { currentPage, totalPages } = paginationMeta;
  const isFirstPage = currentPage <= 1;
  const isLastPage = currentPage >= totalPages;

  return {
    id: `${collectionLayerId}-pagination`,
    name: 'div',
    classes: 'flex items-center justify-center gap-4 mt-4',
    children: [
      // Previous Button
      {
        id: `${collectionLayerId}-pagination-prev`,
        name: 'button',
        classes: `px-4 py-2 rounded bg-[#e5e7eb] hover:bg-[#d1d5db] transition-colors ${isFirstPage ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'}`,
        settings: {
          tag: 'button',
        },
        attributes: {
          'data-pagination-action': 'prev',
          'data-collection-layer-id': collectionLayerId,
          'data-current-page': String(currentPage),
          ...(isFirstPage ? { disabled: true } : {}),
        } as Record<string, any>,
        children: [
          {
            id: `${collectionLayerId}-pagination-prev-text`,
            name: 'text',
            settings: { tag: 'span' },
            classes: '',
            restrictions: { editText: true },
            variables: {
              text: {
                type: 'dynamic_text',
                data: { content: 'Previous' }
              }
            }
          } as Layer,
        ],
      } as Layer,
      // Page indicator
      {
        id: `${collectionLayerId}-pagination-info`,
        name: 'text',
        settings: { tag: 'span' },
        classes: 'text-sm text-[#4b5563]',
        restrictions: { editText: true },
        variables: {
          text: {
            type: 'dynamic_text',
            data: { content: `Page ${currentPage} of ${totalPages}` }
          }
        }
      } as Layer,
      // Next Button
      {
        id: `${collectionLayerId}-pagination-next`,
        name: 'button',
        classes: `px-4 py-2 rounded bg-[#e5e7eb] hover:bg-[#d1d5db] transition-colors ${isLastPage ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'}`,
        settings: {
          tag: 'button',
        },
        attributes: {
          'data-pagination-action': 'next',
          'data-collection-layer-id': collectionLayerId,
          'data-current-page': String(currentPage),
          ...(isLastPage ? { disabled: true } : {}),
        } as Record<string, any>,
        children: [
          {
            id: `${collectionLayerId}-pagination-next-text`,
            name: 'text',
            settings: { tag: 'span' },
            classes: '',
            restrictions: { editText: true },
            variables: {
              text: {
                type: 'dynamic_text',
                data: { content: 'Next' }
              }
            }
          } as Layer,
        ],
      } as Layer,
    ],
    attributes: {
      'data-pagination-wrapper': 'true',
      'data-collection-layer-id': collectionLayerId,
    } as Record<string, any>,
  } as Layer;
}

/**
 * Fetch slugs for collection items referenced by link field values in other collections.
 * Enriches the provided slugs map in-place.
 */
async function enrichSlugsFromLinkFields(
  items: CollectionItemWithValues[],
  collectionFields: CollectionField[],
  existingSlugs: Record<string, string>,
  isPublished: boolean,
): Promise<void> {
  const linkFieldIds = collectionFields.filter(f => f.type === 'link').map(f => f.id);
  if (linkFieldIds.length === 0) return;

  const missingItemIds = extractCrossCollectionItemIds(items, linkFieldIds, existingSlugs);
  if (missingItemIds.length === 0) return;

  const refSlugs = await getSlugsByItemIds(missingItemIds, isPublished);
  Object.assign(existingSlugs, refSlugs);
}

/**
 * Render collection items to HTML string for "Load More" pagination
 * Takes the original layer template and renders each item with injected data
 * @param items - Collection items with values
 * @param layerTemplate - The original layer template (children of the collection layer)
 * @param collectionId - Collection ID for fetching fields
 * @param collectionLayerId - The collection layer ID (for unique item IDs)
 * @param isPublished - Whether to fetch published data
 * @param locale - Optional locale for URL generation
 * @param translations - Optional translations for URL generation
 * @returns HTML string of rendered items
 */
export async function renderCollectionItemsToHtml(
  items: CollectionItemWithValues[],
  layerTemplate: Layer[],
  collectionId: string,
  collectionLayerId: string,
  isPublished: boolean,
  pages?: Page[],
  folders?: PageFolder[],
  collectionItemSlugs?: Record<string, string>,
  locale?: Locale | null,
  translations?: Record<string, Translation>,
  tenantId?: string,
  collectionLayerClasses?: string[],
  collectionLayerTag?: string,
  pageLinkContext?: PageLinkContext,
  // When provided, items are rendered as full clones of the collection layer
  // (matching SSR exactly), so link/action wrappers and layer-level
  // attributes are preserved. Falls back to a generic wrapper otherwise.
  collectionLayer?: Omit<Layer, 'children'>,
): Promise<string> {
  // Fetch collection fields, timezone, map tokens, and globals in parallel
  const [collectionFields, timezoneRaw, , [globalsData, globalsMeta]] = await Promise.all([
    getFieldsByCollectionId(collectionId, isPublished, { excludeComputed: true }),
    getSettingByKey('timezone'),
    ensureMapTokens(),
    buildGlobalsMaps(isPublished),
  ]);
  const htmlTimezone = (timezoneRaw as string | null) || 'UTC';

  // Augment the scoped translation map with CMS content for the items being
  // rendered so `applyCmsTranslations` (here and in nested resolution) finds
  // them — the map arrives as a per-locale scaffold without bulk CMS content.
  await ensureCmsTranslations(translations, items.map(item => item.id));

  // Enrich slugs with cross-collection link field references
  const enrichedSlugs = { ...collectionItemSlugs };
  await enrichSlugsFromLinkFields(items, collectionFields, enrichedSlugs, isPublished);

  // Filled with the components embedded in the items' rich text; shared by all items
  const components = createOnDemandComponentList(isPublished, tenantId);

  // Pre-process: translations + date formatting (pure computation)
  const preprocessed = items.map(item => {
    const rawValues = { ...item.values };
    const formattedValues = formatDateFieldsInItemValues(item.values, collectionFields, htmlTimezone);
    return { item, rawValues, formattedValues };
  });

  // Scope reference resolution to the fields actually bound in this template,
  // mirroring SSR (`resolveCollectionLayers`). Resolving every reference field
  // regardless of use pulls in unrelated fields — and a single corrupt value
  // (e.g. a non-UUID stored on an unused reference field) would otherwise error
  // the whole batch item fetch and 500 the filter request.
  //
  // `collectBoundFieldIds` stops descending at nested collection boundaries, so
  // a single scan of the root misses bindings that live *inside* a nested
  // collection layer but read from this (ancestor) collection — e.g. a State
  // reference name shown inside a nested States collection. Scan every collection
  // layer scope separately and union their paths, exactly like SSR's
  // `scanCollectionLayersForBounds` re-attribution, so those cross-scope
  // reference dot-paths (`<refField>.<name>`) are resolved and don't render empty.
  const scanRoot: Layer = collectionLayer
    ? ({ ...collectionLayer, children: layerTemplate } as Layer)
    : ({ id: collectionLayerId, name: 'div', children: layerTemplate } as unknown as Layer);
  const templateBoundPaths = new Set<string>();
  const collectScopedBoundPaths = (layerList: Layer[]) => {
    for (const layer of layerList) {
      if (layer.variables?.collection?.id) {
        const { fieldPaths } = collectBoundFieldIds([layer]);
        for (const p of fieldPaths) templateBoundPaths.add(p);
      }
      if (layer.children) collectScopedBoundPaths(layer.children);
    }
  };
  collectScopedBoundPaths([scanRoot]);
  // `scanRoot` may be a synthetic wrapper without a collection variable; ensure
  // its own scope is captured regardless.
  for (const p of collectBoundFieldIds([scanRoot]).fieldPaths) templateBoundPaths.add(p);

  // Batch-resolve reference fields for ALL items (2–3 queries total)
  const allEnhancedValues = await batchResolveReferenceFields(
    preprocessed.map(p => p.formattedValues),
    collectionFields,
    isPublished,
    undefined,
    templateBoundPaths.size > 0 ? templateBoundPaths : undefined,
    translations,
  );

  // Render each item using the template
  const renderedItems = await Promise.all(
    preprocessed.map(async ({ item, rawValues }, index) => {
      const enhancedValues = allEnhancedValues[index];

      // Deep clone the template for each item. ID remapping is deferred:
      // - When `collectionLayer` is provided (preferred path), we'll rebuild
      //   the full layer first and remap the entire subtree once at the end,
      //   so SSR-equivalent wrappers are generated and IDs aren't doubled.
      // - Otherwise we pre-remap children with the `-fc-${itemId}` suffix
      //   used by the legacy generic-wrapper path. The `-fc-` namespace
      //   prevents collisions with SSR clones (which use `-item-`).
      const idSuffix = `-fc-${item.id}`;
      const clonedTemplateRaw: Layer[] = JSON.parse(JSON.stringify(layerTemplate)) as Layer[];
      const clonedTemplate: Layer[] = collectionLayer
        ? clonedTemplateRaw
        : clonedTemplateRaw.map(layer => remapLayerIdsForCollectionItem(layer, idSuffix));

      // Inject collection data into each layer of the template (text, images, etc.)
      const injectedLayers = await Promise.all(
        clonedTemplate.map((layer: Layer) =>
          injectCollectionDataForHtml(layer, enhancedValues, collectionFields, isPublished, rawValues, htmlTimezone, globalsData, globalsMeta)
        )
      );

      // Resolve nested collection layers (sub-collections like "shades" inside "colors")
      // Pass item.values so nested collections can filter based on parent item's field values.
      // Seed the layer-data map with this (parent) collection layer's resolved
      // values so bindings inside a nested collection that read from the parent
      // via `collection_layer_id` (e.g. a State reference name shown inside a
      // nested States collection) resolve instead of rendering empty — SSR seeds
      // this when it resolves the enclosing collection layer, which the filter
      // render path strips.
      let resolvedLayers = await resolveCollectionLayers(
        injectedLayers,
        isPublished,
        item.values,
        undefined,
        undefined,
        item.id,
        htmlTimezone,
        pageLinkContext?.pageCollectionItemId,
        { [collectionLayerId]: enhancedValues },
      );

      resolvedLayers = await resolveRichTextCollections(resolvedLayers, components, isPublished, translations);

      // Resolve all AssetVariables to URLs server-side
      const resolved = await resolveAllAssets(resolvedLayers, isPublished, components);
      resolvedLayers = resolved.layers;
      let assetMap = resolved.assetMap;

      // Build anchor map for O(1) anchor resolution
      const anchorMap = buildAnchorMap(resolvedLayers);

      // Collect asset IDs from field links in layers that have asset field_type stored
      const assetFieldTypes = ['image', 'video', 'audio', 'document'];
      const collectFieldLinkAssetIds = (layers: Layer[]): string[] => {
        const assetIds: string[] = [];
        const scan = (layer: Layer) => {
          const fieldType = layer.variables?.link?.field?.data?.field_type;
          const fieldId = layer.variables?.link?.field?.data?.field_id;
          if (fieldType && fieldId) {
            if (assetFieldTypes.includes(fieldType)) {
              const assetId = item.values[fieldId];
              if (assetId && !assetMap[assetId]) {
                assetIds.push(assetId);
              }
            } else if (fieldType === 'link') {
              const rawValue = item.values[fieldId];
              if (rawValue) {
                const linkValue = parseCollectionLinkValue(rawValue);
                if (linkValue?.type === 'asset' && linkValue.asset?.id && !assetMap[linkValue.asset.id]) {
                  assetIds.push(linkValue.asset.id);
                }
              }
            }
          }
          layer.children?.forEach(scan);
        };
        layers.forEach(scan);
        return assetIds;
      };

      const missingAssetIds = collectFieldLinkAssetIds(resolvedLayers);

      // Fetch any missing assets from field links
      if (missingAssetIds.length > 0) {
        const { getAssetsByIds } = await import('@/lib/repositories/assetRepository');
        const additionalAssets = await getAssetsByIds(missingAssetIds, isPublished);
        for (const asset of Object.values(additionalAssets)) {
          const proxyUrl = getAssetProxyUrl(asset);
          if (proxyUrl) {
            asset.public_url = proxyUrl;
          }
        }
        assetMap = { ...assetMap, ...additionalAssets };
      }

      // Apply conditional visibility based on this item's field values
      resolvedLayers = filterByVisibility(resolvedLayers, item.values, undefined, pageLinkContext?.pageCollectionItemId, htmlTimezone);

      // Preferred path: rebuild a full clone of the collection layer just
      // like SSR does (link/action/attributes preserved). Renders one HTML
      // node via layerToHtml so wrappers like <a> are emitted properly.
      // IDs aren't pre-remapped (see clonedTemplate above), so the whole
      // subtree gets a single remap pass here.
      if (collectionLayer) {
        const slugField = collectionFields.find(f => f.key === 'slug');
        const itemSlug = slugField ? (rawValues[slugField.id] || item.values[slugField.id]) : undefined;

        const clonedLayer: Layer = {
          ...collectionLayer,
          attributes: {
            ...(collectionLayer.attributes || {}),
            'data-collection-item-id': item.id,
          },
          variables: {
            ...(collectionLayer.variables || {}),
            collection: undefined,
          },
          children: resolvedLayers,
          _collectionItemValues: enhancedValues,
          _collectionItemId: item.id,
          _collectionItemSlug: itemSlug,
        };

        // The whole item is passed so a hidden layer revealed by its own card stays
        const remapped = applyHiddenLayers([remapLayerIdsForCollectionItem(clonedLayer, idSuffix)]);
        return remapped
          .map((layer) => layerToHtml(layer, item.id, pages, folders, enrichedSlugs, locale, translations, anchorMap, item.values, undefined, assetMap, undefined, components, undefined, undefined, pageLinkContext))
          .join('');
      }

      // Fallback: render children and wrap with a generic container. Used
      // when the caller didn't pass the full collection layer (older API
      // contracts). Loses link/action wrappers but keeps content rendering.
      const itemHtml = applyHiddenLayers(resolvedLayers)
        .map((layer) =>
          layerToHtml(layer, item.id, pages, folders, enrichedSlugs, locale, translations, anchorMap, item.values, undefined, assetMap, undefined, components, undefined, undefined, pageLinkContext)
        )
        .join('');

      const itemWrapperId = `${collectionLayerId}-fc-${item.id}`;
      const wrapperTag = collectionLayerTag || 'div';
      const wrapperClassStr = Array.isArray(collectionLayerClasses) && collectionLayerClasses.length > 0
        ? ` class="${collectionLayerClasses.join(' ')}"`
        : '';
      return `<${wrapperTag} data-layer-id="${itemWrapperId}" data-collection-item-id="${item.id}"${wrapperClassStr}>${itemHtml}</${wrapperTag}>`;
    })
  );

  return renderedItems.join('');
}

/**
 * Inject collection data into a layer for HTML rendering
 * Similar to injectCollectionData but simplified for HTML output
 */
async function injectCollectionDataForHtml(
  layer: Layer,
  itemValues: Record<string, string>,
  fields: CollectionField[],
  isPublished: boolean,
  rawItemValues?: Record<string, string>,
  timezone: string = 'UTC',
  globalsData?: Record<string, string>,
  globalsMeta?: Record<string, GlobalFieldMeta>
): Promise<Layer> {
  // Nested collection layers are resolved separately by resolveCollectionLayers,
  // which clones them per referenced item and injects each item's own values.
  // Injecting here with the parent item's values would resolve their inner
  // variables against the wrong context and clobber them (emptying nested fields).
  if (layer.variables?.collection?.id) {
    return layer;
  }

  // Reference fields are resolved once per item by the caller
  // (renderCollectionItemsToHtml). Re-resolving on every recursive
  // child would cause redundant Supabase queries.
  const enhancedValues = mergeGlobalsIntoFieldData(itemValues, globalsData)!;

  const updates: Partial<Layer> = {};
  const resolvedVars: Record<string, unknown> = { ...layer.variables };

  // Resolve inline variables in text content
  const textVariable = layer.variables?.text;

  // Handle DynamicRichTextVariable (Tiptap JSON with dynamicVariable nodes)
  if (textVariable && textVariable.type === 'dynamic_rich_text') {
    const content = textVariable.data.content;
    if (content && typeof content === 'object') {
      const currentTag = layer.settings?.tag || layer.name || 'div';
      if (RESTRICTIVE_BLOCK_TAGS.includes(currentTag) &&
          hasBlockElementsInInlineVariables(content, enhancedValues)) {
        updates.settings = {
          ...layer.settings,
          tag: 'div',
        };
      }

      const resolvedContent = resolveRichTextVariables(content, enhancedValues, undefined, rawItemValues, timezone, globalsMeta);
      resolvedVars.text = {
        type: 'dynamic_rich_text',
        data: { content: resolvedContent },
      };
    }
  }
  // Handle DynamicTextVariable (legacy string format with inline variable tags)
  else if (textVariable && textVariable.type === 'dynamic_text') {
    const textContent = textVariable.data.content;
    if (textContent.includes('<ycode-inline-variable>')) {
      const resolved = resolveInlineVariables(textContent, buildMockCollectionItem(enhancedValues), timezone, rawItemValues);
      resolvedVars.text = {
        type: 'dynamic_text',
        data: { content: resolved },
      };
    }
  }

  // Helper to resolve field value with relationship path
  const resolveFieldPath = (fieldVar: FieldVariable): string => {
    const fieldId = fieldVar.data.field_id!;
    const relationships = fieldVar.data.relationships || [];
    const fullPath = relationships.length > 0
      ? [fieldId, ...relationships].join('.')
      : fieldId;
    return enhancedValues[fullPath] || '';
  };

  // Image src field binding (variables structure). The alt may carry inline
  // variables (e.g. multi-asset __asset_filename), so resolve it in both the
  // field-bound and static-src cases.
  const resolveImageAlt = (alt: DynamicTextVariable | undefined) =>
    resolveImageAltVariable(alt, (content) =>
      resolveInlineVariables(content, buildMockCollectionItem(enhancedValues), timezone, rawItemValues));

  const imageSrc = layer.variables?.image?.src;
  if (imageSrc && isFieldVariable(imageSrc) && imageSrc.data.field_id) {
    const resolvedValue = resolveFieldPath(imageSrc);
    resolvedVars.image = {
      src: createResolvedAssetVariable(imageSrc.data.field_id, resolvedValue, imageSrc),
      alt: resolveImageAlt(layer.variables?.image?.alt),
    };
  } else if (layer.variables?.image) {
    resolvedVars.image = {
      ...layer.variables.image,
      alt: resolveImageAlt(layer.variables.image.alt),
    };
  }

  // Video src field binding (variables structure)
  const videoSrc = layer.variables?.video?.src;
  if (videoSrc && isFieldVariable(videoSrc) && videoSrc.data.field_id) {
    const resolvedValue = resolveFieldPath(videoSrc);
    resolvedVars.video = {
      ...layer.variables?.video,
      src: createResolvedAssetVariable(videoSrc.data.field_id, resolvedValue, videoSrc),
    };
  }

  // Audio src field binding (variables structure)
  const audioSrc = layer.variables?.audio?.src;
  if (audioSrc && isFieldVariable(audioSrc) && audioSrc.data.field_id) {
    const resolvedValue = resolveFieldPath(audioSrc);
    resolvedVars.audio = {
      ...layer.variables?.audio,
      src: createResolvedAssetVariable(audioSrc.data.field_id, resolvedValue, audioSrc),
    };
  }

  // Background image src field binding (variables structure)
  const bgImageSrc = layer.variables?.backgroundImage?.src;
  if (bgImageSrc && isFieldVariable(bgImageSrc) && bgImageSrc.data.field_id) {
    const resolvedValue = resolveFieldPath(bgImageSrc);
    resolvedVars.backgroundImage = {
      src: createResolvedAssetVariable(bgImageSrc.data.field_id, resolvedValue, bgImageSrc),
    };
  }

  // Design color field bindings → inline styles (supports solid + gradient)
  const designBindingsHtml = layer.variables?.design as Record<string, DesignColorVariable | FieldVariable> | undefined;
  if (designBindingsHtml) {
    const dynamicStyles = resolveDesignStyles(designBindingsHtml, resolveFieldPath);
    if (dynamicStyles) {
      updates._dynamicStyles = dynamicStyles;
    }
    const classes = getClassesString(layer);
    const spanBoundClasses = applyGridSpanBindings(classes, layer.variables?.design, resolveFieldPath);
    if (spanBoundClasses !== classes) {
      updates.classes = spanBoundClasses;
    }
  }

  // Assign all resolved variables
  updates.variables = resolvedVars as Layer['variables'];

  // Recursively process children
  if (layer.children) {
    const resolvedChildren = await Promise.all(
      layer.children.map(child =>
        injectCollectionDataForHtml(child, enhancedValues, fields, isPublished, rawItemValues, timezone, globalsData, globalsMeta)
      )
    );
    updates.children = resolvedChildren;
  }

  return {
    ...layer,
    ...updates,
  };
}

/**
 * Asset fields needed to resolve a layer's asset variables to URLs. `id`,
 * `filename` and `content_hash` let inline-SVG assets route through the
 * `/a/` proxy instead of being embedded as data URIs.
 */
export type AssetMapEntry = {
  id?: string;
  filename?: string;
  public_url: string | null;
  content?: string | null;
  content_hash?: string | null;
  width?: number | null;
  height?: number | null;
};

/**
 * Resolve all AssetVariables in layer tree to DynamicTextVariables with public URLs
 * This ensures assets are resolved server-side before rendering
 * Should be called after all other layer processing (collections, components, etc.)
 * @param isPublished - Whether to fetch published (true) or draft (false) assets
 * @param components - Available components, needed to resolve assets from rich-text embedded components
 */
export async function resolveAllAssets(
  layers: Layer[],
  isPublished: boolean = true,
  components?: Component[],
): Promise<{ layers: Layer[]; assetMap: Record<string, AssetMapEntry> }> {
  const { getAssetsByIds } = await import('@/lib/repositories/assetRepository');

  // Step 1: Collect all asset IDs from the layer tree
  const assetIds = collectLayerAssetIds(layers, components || []);

  // Step 2: Fetch all assets in a single query
  const assetMap = await getAssetsByIds(Array.from(assetIds), isPublished);

  // Step 2.5: Override public_url with SEO-friendly proxy URLs where available
  for (const asset of Object.values(assetMap)) {
    const proxyUrl = getAssetProxyUrl(asset);
    if (proxyUrl) {
      asset.public_url = proxyUrl;
    }
  }

  // Step 3: Resolve layer URLs using the fetched asset map
  return { layers: layers.map(l => resolveLayerAssets(l, assetMap)), assetMap };
}

/**
 * Synchronously resolve AssetVariables on a layer tree using an already-fetched assetMap.
 * Replaces AssetVariable refs with DynamicTextVariable containing the resolved URL.
 * Used by resolveAllAssets (upfront) and the componentRenderer in layerToHtml (at render time).
 */
function resolveLayerAssets(
  layer: Layer,
  assetMap: Record<string, AssetMapEntry>,
): Layer {
  const variableUpdates: Partial<Layer['variables']> = {};

  let attributeUpdates: Record<string, any> | undefined;

  const imageSrc = layer.variables?.image?.src;
  if (imageSrc && isAssetVariable(imageSrc)) {
    const assetId = getAssetId(imageSrc);
    if (assetId) {
      const asset = assetMap[assetId];
      const resolvedUrl = asset?.public_url || (asset && resolveInlineSvgAssetSrc(asset)) || '';
      variableUpdates.image = {
        src: createDynamicTextVariable(resolvedUrl),
        alt: layer.variables?.image?.alt || createDynamicTextVariable(''),
      };

      // Store intrinsic dimensions from asset for CLS prevention
      if (asset?.width && asset?.height) {
        attributeUpdates = {
          ...(layer.attributes || {}),
          ...(!layer.attributes?.width && { width: String(asset.width) }),
          ...(!layer.attributes?.height && { height: String(asset.height) }),
        };
      }
    }
  }

  const videoSrc = layer.variables?.video?.src;
  const videoPoster = layer.variables?.video?.poster;
  const videoUpdates: { src?: any; poster?: any } = {};
  if (videoSrc && isAssetVariable(videoSrc)) {
    const assetId = getAssetId(videoSrc);
    if (assetId) {
      const asset = assetMap[assetId];
      videoUpdates.src = createDynamicTextVariable(asset?.public_url || '');
    }
  }
  if (videoPoster && isAssetVariable(videoPoster)) {
    const assetId = getAssetId(videoPoster);
    if (assetId) {
      const asset = assetMap[assetId];
      videoUpdates.poster = createDynamicTextVariable(asset?.public_url || '');
    }
  }
  if (Object.keys(videoUpdates).length > 0) {
    variableUpdates.video = { ...layer.variables?.video, ...videoUpdates };
  }

  const audioSrc = layer.variables?.audio?.src;
  if (audioSrc && isAssetVariable(audioSrc)) {
    const assetId = getAssetId(audioSrc);
    if (assetId) {
      const asset = assetMap[assetId];
      variableUpdates.audio = { src: createDynamicTextVariable(asset?.public_url || '') };
    }
  }

  const bgImageSrc = layer.variables?.backgroundImage?.src;
  if (bgImageSrc && isAssetVariable(bgImageSrc)) {
    const assetId = getAssetId(bgImageSrc);
    let resolvedUrl = '';
    if (assetId) {
      const asset = assetMap[assetId];
      resolvedUrl = asset?.public_url || (asset && resolveInlineSvgAssetSrc(asset)) || '';
    } else {
      resolvedUrl = DEFAULT_ASSETS.IMAGE;
    }
    if (resolvedUrl) {
      variableUpdates.backgroundImage = { src: createDynamicTextVariable(resolvedUrl) };
    }
  }

  const iconSrc = layer.variables?.icon?.src;
  if (iconSrc && isAssetVariable(iconSrc)) {
    const assetId = getAssetId(iconSrc);
    if (assetId) {
      const asset = assetMap[assetId];
      variableUpdates.icon = {
        src: { type: 'static_text' as const, data: { content: asset?.content || '' } },
      };
    }
  }

  // Resolve richTextImage src URLs inside Tiptap content. The value is read
  // from persisted layer JSON, so guard against a primitive before probing it.
  const textVar = layer.variables?.text;
  if (textVar && typeof textVar === 'object' && 'type' in textVar && textVar.type === 'dynamic_rich_text') {
    const resolvedContent = resolveRichTextImageAssets((textVar as any).data?.content, assetMap);
    if (resolvedContent !== (textVar as any).data?.content) {
      variableUpdates.text = {
        ...textVar,
        data: { ...(textVar as any).data, content: resolvedContent },
      } as any;
    }
  }

  const updates: Partial<Layer> = {};
  if (Object.keys(variableUpdates).length > 0) {
    updates.variables = { ...layer.variables, ...variableUpdates };
  }
  if (attributeUpdates) {
    updates.attributes = attributeUpdates;
  }
  if (layer.children) {
    updates.children = layer.children.map(child => resolveLayerAssets(child, assetMap));
  }

  return Object.keys(updates).length > 0 ? { ...layer, ...updates } : layer;
}

/** Recursively resolve richTextImage asset URLs in Tiptap JSON content. */
function resolveRichTextImageAssets(
  node: any,
  assetMap: Record<string, { public_url: string | null; content?: string | null }>,
): any {
  if (!node || typeof node !== 'object') return node;

  if (node.type === 'richTextImage' && node.attrs?.assetId) {
    const asset = assetMap[node.attrs.assetId];
    if (asset?.public_url) {
      return { ...node, attrs: { ...node.attrs, src: asset.public_url } };
    }
  }

  if (Array.isArray(node.content)) {
    let changed = false;
    const newContent = node.content.map((child: any) => {
      const resolved = resolveRichTextImageAssets(child, assetMap);
      if (resolved !== child) changed = true;
      return resolved;
    });
    if (changed) return { ...node, content: newContent };
  }

  return node;
}

/**
 * Build a map of layerId -> anchor value (the element's HTML id) for O(1) anchor resolution
 */
export function buildAnchorMap(layers: Layer[]): Record<string, string> {
  const map: Record<string, string> = {};

  const traverse = (layerList: Layer[]) => {
    for (const layer of layerList) {
      // Same precedence as the rendered id attribute
      const htmlId = layer.settings?.id || layer.attributes?.id;
      if (htmlId) {
        map[layer.id] = htmlId;
      }
      if (layer.children) {
        traverse(layer.children);
      }
    }
  };

  traverse(layers);
  return map;
}

/**
 * Render Tiptap JSON content to HTML string
 * Handles text nodes, marks (bold, italic, etc.), and paragraphs
 */
/**
 * Callback for rendering an embedded component inside rich-text to HTML.
 * @param componentId - The component ID
 * @param overrides - Component variable overrides
 * @returns HTML string of the rendered component
 */
type RenderComponentHtmlFn = (
  componentId: string,
  overrides: Layer['componentOverrides'],
  preResolvedLayers?: Layer[],
) => string;

function renderTiptapToHtml(
  content: any,
  textStyles?: Record<string, any>,
  renderComponentHtml?: RenderComponentHtmlFn,
  linkContext?: LinkResolutionContext,
  parentRowIdx = 0,
  useSpanForParagraphs = true,
): string {
  if (!content || typeof content !== 'object') {
    return '';
  }

  const renderChildren = (nodes: any[] | undefined): string =>
    (nodes || []).map((node: any) => renderTiptapToHtml(node, textStyles, renderComponentHtml, linkContext, 0, useSpanForParagraphs)).join('');

  // Handle text node
  if (content.type === 'text') {
    let text = escapeHtml(content.text || '');

    // Apply marks in reverse order (innermost to outermost)
    if (content.marks && Array.isArray(content.marks)) {
      for (let i = content.marks.length - 1; i >= 0; i--) {
        const mark = content.marks[i];
        const markClass = textStyles?.[mark.type]?.classes || '';
        const classAttr = markClass ? ` class="${escapeHtml(markClass)}"` : '';

        switch (mark.type) {
          case 'bold':
            text = `<strong${classAttr}>${text}</strong>`;
            break;
          case 'italic':
            text = `<em${classAttr}>${text}</em>`;
            break;
          case 'underline':
            text = `<u${classAttr}>${text}</u>`;
            break;
          case 'strike':
            text = `<s${classAttr}>${text}</s>`;
            break;
          case 'subscript':
            text = `<sub${classAttr}>${text}</sub>`;
            break;
          case 'superscript':
            text = `<sup${classAttr}>${text}</sup>`;
            break;
          case 'link':
            if (mark.attrs?.href) {
              const target = mark.attrs.target ? ` target="${escapeHtml(mark.attrs.target)}"` : '';
              const rel = mark.attrs.rel ? ` rel="${escapeHtml(mark.attrs.rel)}"` : (mark.attrs.target === '_blank' ? ' rel="noopener noreferrer"' : '');
              text = `<a href="${escapeHtml(mark.attrs.href)}"${target}${rel}${classAttr}>${text}</a>`;
            }
            break;
          case 'richTextLink': {
            const rtLinkSettings = getLinkSettingsFromMark(mark.attrs || {});
            if (rtLinkSettings.type && linkContext) {
              const href = generateLinkHref(rtLinkSettings, linkContext);
              if (href) {
                const target = mark.attrs.target ? ` target="${escapeHtml(mark.attrs.target)}"` : '';
                const rel = mark.attrs.rel
                  ? ` rel="${escapeHtml(mark.attrs.rel)}"`
                  : (mark.attrs.target === '_blank' ? ' rel="noopener noreferrer"' : '');
                const download = mark.attrs.download ? ' download' : '';
                text = `<a href="${escapeHtml(href)}"${target}${rel}${download}${classAttr}>${text}</a>`;
              }
            }
            break;
          }
          case 'dynamicStyle': {
            // Handle dynamic styles (headings, paragraphs, custom styles)
            const styleKeys: string[] = mark.attrs?.styleKeys || [];
            // Backwards compatibility: single styleKey
            if (styleKeys.length === 0 && mark.attrs?.styleKey) {
              styleKeys.push(mark.attrs.styleKey);
            }
            // Merge layer textStyles with defaults
            const mergedStyles = { ...DEFAULT_TEXT_STYLES, ...textStyles };
            const classes = styleKeys
              .map(k => mergedStyles[k]?.classes || '')
              .filter(Boolean)
              .join(' ');
            if (classes) {
              text = `<span class="${escapeHtml(classes)}">${text}</span>`;
            }
            break;
          }
        }
      }
    }
    return text;
  }

  // Handle paragraph (<span> inside tags that can't hold a <p>)
  if (content.type === 'paragraph') {
    const paragraphClass = escapeHtml(getTextStyleClasses(textStyles, 'paragraph'));
    const inlineTag = useSpanForParagraphs ? 'span' : 'p';
    // Empty paragraphs use non-breaking space to preserve the empty line
    if (!content.content || content.content.length === 0) {
      return `<${inlineTag} class="${paragraphClass}">\u00A0</${inlineTag}>`;
    }
    const hasBlockContent = content.content.some((node: any) =>
      (node.type === 'dynamicVariable' && node.attrs?.variable?.data?.field_type === 'rich_text') ||
      node.type === 'richTextComponent'
    );
    const tag = hasBlockContent ? 'div' : inlineTag;
    return `<${tag} class="${paragraphClass}">${renderChildren(content.content)}</${tag}>`;
  }

  // Handle heading (<span> inside tags that can't hold an <h*>)
  if (content.type === 'heading') {
    const level = content.attrs?.level || 1;
    const styleKey = `h${level}`;
    const headingClass = getTextStyleClasses(textStyles, styleKey);
    // Empty headings use non-breaking space to preserve the empty line
    const innerHtml = content.content && content.content.length > 0
      ? renderChildren(content.content)
      : '\u00A0';
    const tag = useSpanForParagraphs ? 'span' : styleKey;
    return `<${tag} class="${escapeHtml(headingClass)}">${innerHtml}</${tag}>`;
  }

  // Handle doc (root)
  if (content.type === 'doc' && Array.isArray(content.content)) {
    return renderChildren(content.content);
  }

  // Handle bullet list
  if (content.type === 'bulletList') {
    const listClass = getTextStyleClasses(textStyles, 'bulletList');
    const classAttr = listClass ? ` class="${escapeHtml(listClass)}"` : '';
    return `<ul${classAttr}>${renderChildren(content.content)}</ul>`;
  }

  // Handle ordered list
  if (content.type === 'orderedList') {
    const listClass = getTextStyleClasses(textStyles, 'orderedList');
    const classAttr = listClass ? ` class="${escapeHtml(listClass)}"` : '';
    return `<ol${classAttr}>${renderChildren(content.content)}</ol>`;
  }

  // Handle list item: paragraphs render inline, like the page renderer
  if (content.type === 'listItem') {
    const innerHtml = (content.content || [])
      .map((node: any) => (node.type === 'paragraph'
        ? renderChildren(node.content)
        : renderTiptapToHtml(node, textStyles, renderComponentHtml, linkContext, 0, false)))
      .join('');
    const listItemClass = getTextStyleClasses(textStyles, 'listItem');
    const classAttr = listItemClass ? ` class="${escapeHtml(listItemClass)}"` : '';
    return `<li${classAttr}>${innerHtml}</li>`;
  }

  // Handle hardBreak
  if (content.type === 'hardBreak') {
    return '<br>';
  }

  // Handle rich-text images (optionally wrapped in a link)
  if (content.type === 'richTextImage') {
    const src = content.attrs?.src ? escapeHtml(content.attrs.src) : '';
    const alt = content.attrs?.alt ? escapeHtml(content.attrs.alt) : '';
    const imgClass = textStyles?.richTextImage?.classes || '';
    const classAttr = imgClass ? ` class="${escapeHtml(imgClass)}"` : '';
    const imgTag = `<img src="${src}" alt="${alt}"${classAttr} />`;

    const storedLink = content.attrs?.link as LinkSettings | null;
    if (storedLink?.type && linkContext) {
      const resolvedHref = generateLinkHref(storedLink, linkContext);
      if (resolvedHref) {
        const href = escapeHtml(resolvedHref);
        const target = storedLink.target ? ` target="${escapeHtml(storedLink.target)}"` : '';
        const rel = storedLink.target === '_blank' ? ' rel="noopener noreferrer"' : '';
        const download = storedLink.download ? ' download' : '';
        return `<a href="${href}"${target}${rel}${download}>${imgTag}</a>`;
      }
    }

    return imgTag;
  }

  // Handle horizontal rules (separator)
  if (content.type === 'horizontalRule') {
    const mergedStyles = { ...DEFAULT_TEXT_STYLES, ...textStyles };
    const hrClass = mergedStyles?.horizontalRule?.classes || '';
    const classAttr = hrClass ? ` class="${escapeHtml(hrClass)}"` : '';
    return `<hr${classAttr} />`;
  }

  // Handle embedded component blocks
  if (content.type === 'richTextComponent' && content.attrs?.componentId) {
    if (renderComponentHtml) {
      return renderComponentHtml(
        content.attrs.componentId,
        content.attrs.componentOverrides ?? undefined,
        content.attrs._resolvedLayers,
      );
    }
    return `<div data-component-id="${escapeHtml(content.attrs.componentId)}"></div>`;
  }

  if (content.type === 'table') {
    const rows = (content.content || [])
      .map((row: any, rowIdx: number) => renderTiptapToHtml(row, textStyles, renderComponentHtml, linkContext, rowIdx, useSpanForParagraphs))
      .join('');

    const mergedStyles = { ...DEFAULT_TEXT_STYLES, ...textStyles };
    const tableClass = mergedStyles?.table?.classes || '';
    const classAttr = tableClass ? ` class="${escapeHtml(tableClass)}"` : '';

    return `<div class="overflow-x-auto max-w-full"><table${classAttr}><tbody>${rows}</tbody></table></div>`;
  }

  if (content.type === 'tableRow') {
    const mergedStyles = { ...DEFAULT_TEXT_STYLES, ...textStyles };
    const rowClass = mergedStyles?.tableRow?.classes || '';
    const rowClassAttr = rowClass ? ` class="${escapeHtml(rowClass)}"` : '';
    const cells = (content.content || [])
      .map((node: any, cellIdx: number) => {
        if (node.type !== 'tableCell' && node.type !== 'tableHeader') {
          return renderTiptapToHtml(node, textStyles, renderComponentHtml, linkContext, parentRowIdx, useSpanForParagraphs);
        }
        const tag = node.type === 'tableHeader' ? 'th' : 'td';
        const cellStyleKey = node.type === 'tableHeader' ? 'tableHeader' : 'tableCell';
        let cellClass = mergedStyles?.[cellStyleKey]?.classes || '';
        const borders: string[] = [];
        if (parentRowIdx > 0) borders.push('border-t-[1px]');
        if (cellIdx > 0) borders.push('border-l-[1px]');
        if (borders.length > 0) {
          const borderClasses = `${borders.join(' ')} border-solid border-[#000000]/10`;
          cellClass = cellClass ? `${cellClass} ${borderClasses}` : borderClasses;
        }
        const attrs: string[] = [];
        if (cellClass) attrs.push(`class="${escapeHtml(cellClass)}"`);
        if (node.attrs?.colspan && node.attrs.colspan > 1) attrs.push(`colspan="${node.attrs.colspan}"`);
        if (node.attrs?.rowspan && node.attrs.rowspan > 1) attrs.push(`rowspan="${node.attrs.rowspan}"`);
        const attrStr = attrs.length > 0 ? ' ' + attrs.join(' ') : '';
        const cellContent = renderChildren(node.content);
        return `<${tag}${attrStr}>${cellContent}</${tag}>`;
      })
      .join('');
    return `<tr${rowClassAttr}>${cells}</tr>`;
  }

  // Handle HTML embed blocks — render empty placeholder;
  // HtmlEmbedRenderer injects the code client-side via useEffect
  if (content.type === 'richTextHtmlEmbed') {
    return '';
  }

  // Fallback: recursively process content
  if (Array.isArray(content.content)) {
    return renderChildren(content.content);
  }

  return '';
}

/** Renders a rich text layer's document; a single paragraph renders inline or in one wrapper, as on the page. */
function renderRichTextDocToHtml(
  doc: any,
  layout: RichTextLayout,
  textStyles?: Record<string, any>,
  renderComponentHtml?: RenderComponentHtmlFn,
  linkContext?: LinkResolutionContext,
): string {
  const content = layout.flatten ? flattenTiptapParagraphs(doc) : doc;
  if (content?.type !== 'doc' || !Array.isArray(content.content)) {
    return '';
  }

  const blocks = content.content;
  if (blocks.length === 1 && blocks[0].type === 'paragraph') {
    const paragraph = blocks[0];
    if (!paragraph.content?.length) {
      return '';
    }
    const inlineHtml = renderTiptapToHtml(
      { type: 'doc', content: paragraph.content }, textStyles, renderComponentHtml, linkContext, 0, layout.useSpanForParagraphs,
    );
    if (layout.flatten) {
      return inlineHtml;
    }
    const tag = layout.useSpanForParagraphs ? 'span' : 'p';
    const paragraphClass = getTextStyleClasses(textStyles, 'paragraph');
    const classAttr = paragraphClass ? ` class="${escapeHtml(paragraphClass)}"` : '';
    return `<${tag}${classAttr}>${inlineHtml}</${tag}>`;
  }

  return renderTiptapToHtml(content, textStyles, renderComponentHtml, linkContext, 0, layout.useSpanForParagraphs);
}

/**
 * Page-level link resolution context passed through `layerToHtml`. Bundles
 * data that's specific to the dynamic page being rendered (rather than to the
 * cloned collection layer or current item), so layer-level link resolution
 * can produce next/previous-style URLs and respect preview prefixes.
 */
export interface PageLinkContext {
  pageCollectionItemId?: string;
  pageCollectionSortedItemIds?: string[];
  isPreview?: boolean;
  /**
   * ID of the page being rendered. Links that target this page receive
   * `aria-current="page"`, which activates their `current:` styles — the
   * "active page" indicator used in navigation menus.
   */
  currentPageId?: string;
  /**
   * Set by the static export to opt out of the iframe-wrapped htmlEmbed
   * SSR fallback. The live site relies on React hydration to replace the
   * SSR iframe with an inline `HtmlEmbedRenderer`; the static export has
   * no hydration, so an iframe with no `height` clips the user's content.
   */
  isStaticExport?: boolean;
  /** Immediate parent layer name — used to coerce slider nav children to span. */
  parentLayerName?: string;
}

/** Build an `assetMap`-backed `getAsset` callback compatible with `generateLinkHref`. */
function makeAssetMapResolver(
  assetMap?: Record<string, AssetMapEntry>
): ((id: string) => LinkAssetLike | null) | undefined {
  if (!assetMap) return undefined;
  return (id: string) => assetMap[id] ?? null;
}

/**
 * Convert a Layer to HTML string
 * Handles common layer types and their attributes
 */
export function layerToHtml(
  layer: Layer,
  collectionItemId?: string,
  pages?: Page[],
  folders?: PageFolder[],
  collectionItemSlugs?: Record<string, string>,
  locale?: Locale | null,
  translations?: Record<string, Translation>,
  anchorMap?: Record<string, string>,
  collectionItemData?: Record<string, string>,
  pageCollectionItemData?: Record<string, string>,
  assetMap?: Record<string, AssetMapEntry>,
  layerDataMap?: Record<string, Record<string, string>>,
  components?: Component[],
  ancestorComponentIds?: Set<string>,
  isSlideChild?: boolean,
  pageLinkContext?: PageLinkContext,
): string {
  // Handle fragment layers (created by resolveCollectionLayers for nested collections)
  // Fragments render their children directly without a wrapper element
  if (layer.name === '_fragment' && layer.children) {
    return layer.children
      .map((child) =>
        layerToHtml(child, collectionItemId, pages, folders, collectionItemSlugs, locale, translations, anchorMap, collectionItemData, pageCollectionItemData, assetMap, layerDataMap, components, ancestorComponentIds, isSlideChild, pageLinkContext)
      )
      .join('');
  }

  // Use stored item values from cloned collection layers if available (multi-asset/nested collections)
  // This ensures layers inside collection items have access to the correct item values
  const effectiveCollectionItemData = layer._collectionItemValues || collectionItemData;
  const effectiveCollectionItemId = layer._collectionItemId || collectionItemId;

  // Build layer data map with stored collection layer data
  const effectiveLayerDataMap = layer._layerDataMap || layerDataMap;

  // A link targeting the page currently being rendered is marked with
  // `aria-current="page"` so its `current:` styles apply (active-page state).
  // Uses the same resolution context as `generateLinkHref` so page, url and CMS
  // (field) links are all matched correctly.
  const isCurrentPageLink = !!pageLinkContext?.currentPageId
    && isLinkToCurrentPage(layer.variables?.link, {
      pages,
      folders,
      collectionItemSlugs,
      collectionItemId: effectiveCollectionItemId,
      pageCollectionItemId: pageLinkContext.pageCollectionItemId,
      collectionItemData: effectiveCollectionItemData,
      pageCollectionItemData,
      isPreview: pageLinkContext.isPreview,
      locale,
      translations,
      getAsset: makeAssetMapResolver(assetMap),
      anchorMap,
      layerDataMap: effectiveLayerDataMap,
      pageCollectionSortedItemIds: pageLinkContext.pageCollectionSortedItemIds,
      pageId: pageLinkContext.currentPageId,
    });

  // Get the HTML tag
  let tag = getLayerHtmlTag(layer, pageLinkContext?.parentLayerName);

  const richTextLayout: RichTextLayout = layer.variables?.text?.type === 'dynamic_rich_text'
    ? getRichTextLayout(layer.variables.text.data.content, tag, isTextContentLayer(layer))
    : { tag, useSpanForParagraphs: false, flatten: false };
  tag = richTextLayout.tag;

  // Buttons with link settings render as <a> directly instead of being
  // wrapped in <a><button></button></a> which is invalid HTML
  const buttonLinkSettings = layer.variables?.link;
  const isButtonWithLink = layer.name === 'button' && buttonLinkSettings && buttonLinkSettings.type;
  if (isButtonWithLink) {
    tag = 'a';
  }

  // Divs with link settings render as <a> directly instead of being
  // wrapped in <a class="contents"><div>…</div></a>.
  // Only match actual div layers (layer.name === 'div'), not other layers
  // whose tag was forced to 'div' by earlier overrides (e.g. headings with lists).
  const isDivWithLink = !isButtonWithLink
    && layer.name === 'div'
    && tag === 'div'
    && layer.id !== 'body'
    && buttonLinkSettings && buttonLinkSettings.type;
  if (isDivWithLink) {
    tag = 'a';
  }

  // Build classes string
  let classesStr = '';
  if (Array.isArray(layer.classes)) {
    classesStr = layer.classes.join(' ');
  } else if (typeof layer.classes === 'string') {
    classesStr = layer.classes;
  }

  // <a> with display:flex is block-level (full width) unlike <button> which
  // shrink-wraps. Add w-fit to match button sizing unless width is explicit.
  if (isButtonWithLink) {
    const cls = Array.isArray(layer.classes) ? layer.classes : (layer.classes || '').split(' ');
    const hasWidth = cls.some((c: string) => /^w-/.test(c.split(':').pop() || ''));
    if (!hasWidth) {
      classesStr = classesStr ? `${classesStr} w-fit` : 'w-fit';
    }
  }

  // Rich text kept in a <p> gets the paragraph style on the element itself
  if (!isTextContentLayer(layer) && tag === 'p' && layer.variables?.text) {
    const paragraphClasses = getTextStyleClasses(layer.textStyles, 'paragraph');
    if (paragraphClasses) {
      classesStr = classesStr ? `${classesStr} ${paragraphClasses}` : paragraphClasses;
    }
  }

  // Add Swiper-specific classes for slider layers
  if (SWIPER_CLASS_MAP[layer.name]) {
    classesStr = classesStr
      ? `${classesStr} ${SWIPER_CLASS_MAP[layer.name]}`
      : SWIPER_CLASS_MAP[layer.name];
  }

  if (isSlideChild) {
    classesStr = classesStr ? `${classesStr} swiper-slide` : 'swiper-slide';
  }

  // Build attributes
  const attrs: string[] = [];

  if (layer.id) {
    attrs.push(`data-layer-id="${escapeHtml(layer.id)}"`);
  }

  // Serialize a date-preset visibility rule for the static-export
  // client-side runtime. Live SSR ignores this entirely — the layer just
  // renders with its `_dynamicStyles.display` (none / unset) as usual.
  if (pageLinkContext?.isStaticExport && layer._dynamicVisibilityRule) {
    attrs.push(
      `data-ycode-vis-rule="${escapeHtml(JSON.stringify(layer._dynamicVisibilityRule))}"`,
    );
  }

  // Add data attributes for slider nav/pagination elements (used by SliderInitializer)
  if (SWIPER_DATA_ATTR_MAP[layer.name]) {
    attrs.push(SWIPER_DATA_ATTR_MAP[layer.name]);
  }

  if (isSliderChromeButton(layer.name)) {
    attrs.push('type="button"');
    if (!layer.settings?.customAttributes?.['aria-label']) {
      attrs.push(`aria-label="${escapeHtml(SLIDER_BUTTON_ARIA_LABELS[layer.name])}"`);
    }
  }

  // Add slider settings as data attribute on the root slider layer
  if (layer.name === 'slider' && layer.settings?.slider) {
    attrs.push(`data-slider-id="${escapeHtml(layer.id)}"`);
    attrs.push(`data-slider-settings="${escapeHtml(JSON.stringify(layer.settings.slider))}"`);
  }

  // Add lightbox data attributes for the lightbox layer
  if (layer.name === 'lightbox' && layer.settings?.lightbox) {
    const lbSettings = layer.settings.lightbox;
    const triggerId = lbSettings.groupId || layer.id;
    attrs.push(`data-lightbox-id="${escapeHtml(triggerId)}"`);
    // Strip builder-only fields from serialized settings
    const { filesField: _ff, filesSource: _fs, ...runtimeSettings } = lbSettings;
    attrs.push(`data-lightbox-settings="${escapeHtml(JSON.stringify(runtimeSettings))}"`);
    // Resolve lightbox file asset IDs to URLs
    const resolvedFiles = lbSettings.files
      .map((fileId: string) => {
        if (fileId.startsWith('http') || fileId.startsWith('/')) return fileId;
        const asset = assetMap?.[fileId];
        return asset?.public_url ?? null;
      })
      .filter(Boolean) as string[];
    if (resolvedFiles.length) {
      attrs.push(`data-lightbox-files="${escapeHtml(resolvedFiles.join(','))}"`);
    }
    // For grouped lightboxes, set which image to open to
    if (lbSettings.groupId && resolvedFiles.length > 0) {
      attrs.push(`data-lightbox-open-to="${escapeHtml(resolvedFiles[0])}"`);
    }
  }

  // Render filter-dependent conditional visibility data attributes
  if (layer.attributes?.['data-collection-empty-state']) {
    attrs.push(`data-collection-empty-state="${escapeHtml(layer.attributes['data-collection-empty-state'])}"`);
  }
  if (layer.attributes?.['data-collection-has-items']) {
    attrs.push(`data-collection-has-items="${escapeHtml(layer.attributes['data-collection-has-items'])}"`);
  }

  if (classesStr) {
    attrs.push(`class="${escapeHtml(classesStr)}"`);
  }

  if (layer.attributes?.id) {
    attrs.push(`id="${escapeHtml(layer.attributes.id)}"`);
  }

  const custom = applyCustomAttributesToHtml(attrs, layer.settings?.customAttributes || {});
  attrs.splice(0, attrs.length, ...custom.attrs);

  // Hide elements marked as hiddenGenerated. Scoped to alerts only: the flag is
  // meant for form success/error alerts, whose reveal path clears inline display.
  // Non-alert layers (e.g. animated dropdowns) manage visibility via
  // data-gsap-hidden and must not be pinned to display:none here.
  if (layer.hiddenGenerated && layer.alertType) {
    const existingDynamic = layer._dynamicStyles || {};
    layer = { ...layer, _dynamicStyles: { ...existingDynamic, display: 'none' } };
  }

  // Hide bullet pagination template until Swiper initializes and generates the real bullets
  if (layer.name === 'slideBullets') {
    const existingDynamic = layer._dynamicStyles || {};
    layer = { ...layer, _dynamicStyles: { ...existingDynamic, visibility: 'hidden' } };
  }

  // Build inline styles from dynamic sources (CMS color bindings + background image variable)
  // Route CMS-bound gradients through --bg-img variable instead of 'background'
  const rawDynamic = layer._dynamicStyles || {};
  const cmsGradient = rawDynamic.background?.includes('gradient(') ? rawDynamic.background : undefined;
  const inlineStyles: Record<string, string> = cmsGradient
    ? Object.fromEntries(Object.entries(rawDynamic).filter(([k]) => k !== 'background'))
    : { ...rawDynamic };

  // Combine static bgImageVars + bgGradientVars per CSS variable key
  const bgImageVars = layer.design?.backgrounds?.bgImageVars;
  const bgGradientVars = layer.design?.backgrounds?.bgGradientVars;
  Object.assign(inlineStyles, mergeStaticBgVars(bgImageVars, bgGradientVars));

  // Resolve background image from variable → set --bg-img CSS custom property (combined with gradient)
  const bgImageSrc = layer.variables?.backgroundImage?.src;
  if (bgImageSrc && bgImageSrc.type === 'dynamic_text') {
    const bgUrl = bgImageSrc.data.content;
    if (bgUrl && bgUrl.trim()) {
      const cssUrl = bgUrl.startsWith('url(') ? bgUrl : `url(${bgUrl})`;
      inlineStyles['--bg-img'] = combineBgValues(cssUrl, bgGradientVars?.['--bg-img']);
    }
  }

  // CMS-bound gradient routes through --bg-img variable
  if (cmsGradient) {
    const existingImg = inlineStyles['--bg-img']?.split(', ').find(v => v.startsWith('url(')) || bgImageVars?.['--bg-img'];
    inlineStyles['--bg-img'] = combineBgValues(existingImg, cmsGradient);
  }

  // Icons render their SVG at 100% of the container, so an icon with only one
  // of width/height set collapses on the other (auto) axis. Derive an
  // aspect-ratio from the icon's viewBox so the missing axis resolves to the
  // icon's true proportions. It stays inert when both dimensions are set.
  if (layer.name === 'icon' && !inlineStyles['aspect-ratio'] && !inlineStyles['aspectRatio']) {
    const iconSrcForAspect = layer.variables?.icon?.src;
    const iconContentForAspect = iconSrcForAspect ? (getVariableStringValue(iconSrcForAspect) || '') : '';
    const iconAspectRatio = getSvgAspectRatioStyle(iconContentForAspect || DEFAULT_ASSETS.ICON);
    if (iconAspectRatio) {
      inlineStyles['aspect-ratio'] = iconAspectRatio;
    }
  }

  Object.assign(inlineStyles, custom.styles);

  if (Object.keys(inlineStyles).length > 0) {
    const styleStr = Object.entries(inlineStyles)
      .map(([prop, val]) => {
        // Convert camelCase to kebab-case for CSS (except CSS variables)
        const cssProp = prop.startsWith('--') ? prop : prop.replace(/([A-Z])/g, '-$1').toLowerCase();
        return `${cssProp}:${val}`;
      })
      .join(';');
    attrs.push(`style="${escapeHtml(styleStr)}"`);
  }

  // Handle images (variables structure)
  if (tag === 'img') {
    const imageSrc = layer.variables?.image?.src;
    let resolvedSrcValue: string | undefined;
    if (imageSrc) {
      if (imageSrc.type === 'dynamic_text') {
        resolvedSrcValue = imageSrc.data.content || undefined;
      } else if (imageSrc.type === 'asset') {
        resolvedSrcValue = undefined;
      }
    }

    // Resolve intrinsic width/height up front: needed both for the width/
    // height attributes (CLS prevention) and to cap srcset descriptors so
    // they don't exceed the source's natural size.
    let imgWidth = layer.attributes?.width as string | undefined;
    let imgHeight = layer.attributes?.height as string | undefined;
    if ((!imgWidth || !imgHeight) && resolvedSrcValue && assetMap) {
      const matchedAsset = Object.values(assetMap).find(a => a.public_url === resolvedSrcValue);
      if (matchedAsset?.width && matchedAsset?.height) {
        if (!imgWidth) imgWidth = String(matchedAsset.width);
        if (!imgHeight) imgHeight = String(matchedAsset.height);
      }
    }

    const intrinsicWidth = parseImageDimension(imgWidth);
    const intrinsicHeight = parseImageDimension(imgHeight);

    if (resolvedSrcValue && resolvedSrcValue.trim()) {
      const optimizedSrc = getOptimizedImageUrl(resolvedSrcValue, 1920, 85);
      attrs.push(`src="${escapeHtml(optimizedSrc)}"`);

      const srcset = generateImageSrcset(resolvedSrcValue, undefined, undefined, intrinsicWidth);
      if (srcset) {
        attrs.push(`srcset="${escapeHtml(srcset)}"`);
        attrs.push(`sizes="${escapeHtml(buildImageSizes(intrinsicWidth))}"`);
      }
    }
    attrs.push('data-layer-type="image"');

    const imageAlt = layer.variables?.image?.alt;
    let resolvedAlt = '';
    if (imageAlt && imageAlt.type === 'dynamic_text') {
      resolvedAlt = resolveInlineVariablesFromData(imageAlt.data.content, effectiveCollectionItemData, pageCollectionItemData, 'UTC', effectiveLayerDataMap);
    }
    attrs.push(`alt="${escapeHtml(resolvedAlt)}"`);

    if (intrinsicWidth) attrs.push(`width="${intrinsicWidth}"`);
    if (intrinsicHeight) attrs.push(`height="${intrinsicHeight}"`);

    const imgLoadingAttr = layer.attributes?.loading;
    if (imgLoadingAttr) attrs.push(`loading="${escapeHtml(String(imgLoadingAttr))}"`);
  }

  // Handle YouTube video (VideoVariable with provider='youtube') - render as iframe
  if (layer.name === 'video') {
    const videoSrc = layer.variables?.video?.src;
    if (videoSrc && videoSrc.type === 'video' && 'provider' in videoSrc.data && videoSrc.data.provider === 'youtube') {
      const rawVideoId = videoSrc.data.video_id || '';
      // Resolve inline variables in video ID (supports CMS binding)
      const videoId = resolveInlineVariablesFromData(rawVideoId, effectiveCollectionItemData, pageCollectionItemData, 'UTC', effectiveLayerDataMap);
      const privacyMode = layer.attributes?.youtubePrivacyMode === true;
      const domain = privacyMode ? 'youtube-nocookie.com' : 'youtube.com';

      // Build YouTube embed URL with parameters
      const params: string[] = [];
      if (layer.attributes?.autoplay === true) params.push('autoplay=1');
      if (layer.attributes?.muted === true) params.push('mute=1');
      if (layer.attributes?.loop === true) params.push(`loop=1&playlist=${videoId}`);
      if (layer.attributes?.controls !== true) params.push('controls=0');

      const embedUrl = `https://www.${domain}/embed/${videoId}${params.length > 0 ? '?' + params.join('&') : ''}`;

      attrs.push(`src="${escapeHtml(embedUrl)}"`);
      attrs.push('title="YouTube video"');
      attrs.push('loading="lazy"');
      attrs.push('allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"');
      attrs.push('allowfullscreen');
      attrs.push('data-layer-type="video"');

      const attrsStr = attrs.length > 0 ? ' ' + attrs.join(' ') : '';
      const childrenHtml = layer.children
        ? layer.children
          .map((child) =>
            layerToHtml(child, effectiveCollectionItemId, pages, folders, collectionItemSlugs, locale, translations, anchorMap, effectiveCollectionItemData, pageCollectionItemData, assetMap, effectiveLayerDataMap, components, ancestorComponentIds, layer.name === 'slides', pageLinkContext)
          )
          .join('')
        : '';
      return `<iframe${attrsStr}>${childrenHtml}</iframe>`;
    }
  }

  // Handle Map layers — provider-aware iframe
  if (layer.name === 'map') {
    const mapSettings = {
      ...DEFAULT_MAP_SETTINGS,
      ...layer.settings?.map,
      mapbox: { ...DEFAULT_MAP_SETTINGS.mapbox, ...layer.settings?.map?.mapbox },
      google: { ...DEFAULT_MAP_SETTINGS.google, ...layer.settings?.map?.google },
    };
    const mapToken = mapSettings.provider === 'google'
      ? _cachedGoogleMapsEmbedKey
      : _cachedMapboxToken;

    if (mapToken) {
      const iframeProps = getMapIframeProps(mapSettings, mapToken);
      const attrsStr = attrs.length > 0 ? ' ' + attrs.join(' ') : '';
      if (iframeProps.type === 'src') {
        return `<div${attrsStr}><iframe src="${escapeHtml(iframeProps.src)}" referrerpolicy="no-referrer-when-downgrade" loading="lazy" style="width:100%;height:100%;border:none;display:block" title="Map"></iframe></div>`;
      }
      const escapedSrcdoc = escapeHtml(iframeProps.srcDoc);
      return `<div${attrsStr}><iframe srcdoc="${escapedSrcdoc}" sandbox="allow-scripts allow-same-origin" loading="lazy" style="width:100%;height:100%;border:none;display:block" title="Map"></iframe></div>`;
    }

    const attrsStr = attrs.length > 0 ? ' ' + attrs.join(' ') : '';
    return `<div${attrsStr}></div>`;
  }

  // Handle video (variables structure)
  if (tag === 'video') {
    const videoSrc = layer.variables?.video?.src;
    if (videoSrc) {
      // Extract string value from variable (should be DynamicTextVariable after resolution)
      let srcValue: string | undefined = undefined;
      if (videoSrc.type === 'dynamic_text') {
        srcValue = videoSrc.data.content || undefined;
      } else if (videoSrc.type === 'asset') {
        // AssetVariable should have been resolved, but if not, skip
        srcValue = undefined;
      }
      if (srcValue && srcValue.trim()) {
        attrs.push(`src="${escapeHtml(srcValue)}"`);
      }
    }
    // Handle video poster
    const videoPoster = layer.variables?.video?.poster;
    if (videoPoster) {
      let posterValue: string | undefined = undefined;
      // After resolveAllAssets, poster should be DynamicTextVariable
      if ((videoPoster as any).type === 'dynamic_text') {
        posterValue = (videoPoster as any).data?.content || undefined;
      }
      if (posterValue && posterValue.trim()) {
        attrs.push(`poster="${escapeHtml(posterValue)}"`);
      }
    }
    attrs.push('data-layer-type="video"');
  }

  // Handle audio (variables structure)
  if (tag === 'audio') {
    const audioSrc = layer.variables?.audio?.src;
    if (audioSrc) {
      // Extract string value from variable (should be DynamicTextVariable after resolution)
      let srcValue: string | undefined = undefined;
      if (audioSrc.type === 'dynamic_text') {
        srcValue = audioSrc.data.content || undefined;
      } else if (audioSrc.type === 'asset') {
        // AssetVariable should have been resolved, but if not, skip
        srcValue = undefined;
      }
      if (srcValue && srcValue.trim()) {
        attrs.push(`src="${escapeHtml(srcValue)}"`);
      }
    }
    attrs.push('data-layer-type="audio"');
  }

  // Handle icons (variables structure)
  let iconHtml = '';
  if (layer.name === 'icon') {
    const iconSrc = layer.variables?.icon?.src;
    if (iconSrc) {
      iconHtml = getVariableStringValue(iconSrc) || '';
    }
    // Add data-icon attribute to trigger CSS styling
    attrs.push('data-icon="true"');
    const iconAttrs = layer.settings?.customAttributes;
    if (!iconAttrs?.['aria-hidden'] && !iconAttrs?.['aria-label']) {
      attrs.push('aria-hidden="true"');
    }
  }

  // Handle Code Embed layers - render as iframe for SSR
  if (layer.name === 'htmlEmbed') {
    const htmlEmbedCode = layer.settings?.htmlEmbed?.code || '<div>Add your custom code here</div>';

    // Static export has no React hydration to replace the SSR iframe with
    // an inline HtmlEmbedRenderer mount, and iframes default to ~150px
    // tall with no `height` set — clipping the user's content. Emit the
    // code inline so it renders at natural height, matching the editor.
    // <script> tags in initial document HTML are executed by the browser,
    // so user-pasted scripts run exactly as authored.
    if (pageLinkContext?.isStaticExport) {
      attrs.push('data-html-embed="true"');
      const inlineAttrsStr = attrs.length > 0 ? ' ' + attrs.join(' ') : '';
      return `<div${inlineAttrsStr}>${htmlEmbedCode}</div>`;
    }

    // Create a complete HTML document for iframe srcdoc
    const iframeContent = `<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <style>
    body {
      margin: 0;
      padding: 0;
      overflow: hidden;
    }
  </style>
</head>
<body>
  ${htmlEmbedCode}
</body>
</html>`;

    // Escape the HTML for srcdoc attribute
    const escapedIframeContent = iframeContent
      .replace(/&/g, '&amp;')
      .replace(/"/g, '&quot;');

    attrs.push('data-html-embed="true"');
    attrs.push(`srcdoc="${escapedIframeContent}"`);
    attrs.push('sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-modals"');
    attrs.push('style="width: 100%; border: none; display: block;"');
    attrs.push('title="Code embed"');
    attrs.push('loading="lazy"');

    const attrsStr = attrs.length > 0 ? ' ' + attrs.join(' ') : '';
    return `<iframe${attrsStr}></iframe>`;
  }

  // Handle links (variables structure).
  // All link types share the same resolver as React rendering — `generateLinkHref` —
  // so behaviour stays consistent between SSR HTML output and client/published rendering.
  if (tag === 'a') {
    const linkSettings = layer.variables?.link;
    if (linkSettings) {
      const hrefValue = generateLinkHref(linkSettings, {
        pages,
        folders,
        collectionItemSlugs,
        collectionItemId: effectiveCollectionItemId,
        pageCollectionItemId: pageLinkContext?.pageCollectionItemId,
        collectionItemData: effectiveCollectionItemData,
        pageCollectionItemData,
        isPreview: pageLinkContext?.isPreview,
        locale,
        translations,
        getAsset: makeAssetMapResolver(assetMap),
        anchorMap,
        layerDataMap: effectiveLayerDataMap,
        pageCollectionSortedItemIds: pageLinkContext?.pageCollectionSortedItemIds,
      });

      if (hrefValue) {
        attrs.push(`href="${escapeHtml(hrefValue)}"`);
        if (isCurrentPageLink) {
          attrs.push('aria-current="page"');
        }
      } else if (isLinkAtCollectionBoundary(linkSettings, {
        pageCollectionItemId: pageLinkContext?.pageCollectionItemId,
        pageCollectionSortedItemIds: pageLinkContext?.pageCollectionSortedItemIds,
      })) {
        // First/last item in the collection: render as a non-navigable, accessible
        // disabled affordance instead of a bare `<a>` with no href.
        attrs.push('aria-disabled="true"');
        attrs.push('data-link-disabled="true"');
      }

      // Link behavior attributes from linkSettings
      const linkTarget = linkSettings.target;
      if (linkTarget) {
        attrs.push(`target="${escapeHtml(linkTarget)}"`);
      }
      const linkRel = linkSettings.rel || (linkTarget === '_blank' ? 'noopener noreferrer' : '');
      if (linkRel) {
        attrs.push(`rel="${escapeHtml(linkRel)}"`);
      }
      if (linkSettings.download) {
        attrs.push('download');
      }
    }
  }

  // Add custom attributes
  // Map JSX attribute names back to HTML equivalents for published output
  const jsxToHtmlAttrMap: Record<string, string> = {
    'htmlFor': 'for',
    'className': 'class',
    'autoFocus': 'autofocus',
  };
  if (layer.attributes) {
    for (const [key, value] of Object.entries(layer.attributes)) {
      // Skip type attribute for elements converted to <a>
      if ((isButtonWithLink || isDivWithLink) && key === 'type') continue;
      if (value !== undefined && value !== null) {
        const htmlKey = jsxToHtmlAttrMap[key] || key;
        // Boolean HTML attributes should be rendered without a value
        if (value === true) {
          attrs.push(escapeHtml(htmlKey));
        } else if (value !== false) {
          attrs.push(`${escapeHtml(htmlKey)}="${escapeHtml(String(value))}"`);
        }
      }
    }
  }

  if (layer.name === 'option' && layer.settings?.isPlaceholder) {
    attrs.push('selected');
  }

  // Pagination count/info layers: expose the (translated) template so the
  // client runtime can re-resolve the numbers after load-more/filter/page nav.
  if (getPaginationLayerKind(layer.id) && layer._paginationNumbers) {
    const template = paginationTextVariableToTemplate(layer.variables?.text);
    if (template) attrs.push(`data-pagination-template="${escapeHtml(template)}"`);
  }

  // Buttons rendered as <a> get a button role. The href and other link
  // attributes are already emitted by the shared `generateLinkHref` path above
  // (buttons/divs with links force `tag = 'a'`), so no separate resolution here —
  // this keeps `{slug}` and other CMS variables resolved consistently.
  if (isButtonWithLink) {
    attrs.push('role="button"');
  }

  // For slider layers, strip inactive pagination/navigation children from the tree
  const effectiveChildren = (layer.name === 'slider' && layer.children)
    ? filterDisabledSliderLayers(layer.children, layer.settings)
    : layer.children;

  // Render children
  const childLinkContext: PageLinkContext = { ...pageLinkContext, parentLayerName: layer.name };
  const childrenHtml = effectiveChildren
    ? effectiveChildren
      .map((child) =>
        layerToHtml(child, effectiveCollectionItemId, pages, folders, collectionItemSlugs, locale, translations, anchorMap, effectiveCollectionItemData, pageCollectionItemData, assetMap, effectiveLayerDataMap, components, ancestorComponentIds, layer.name === 'slides', childLinkContext)
      )
      .join('')
    : '';

  // Get text content from variables.text. For pagination count/info layers,
  // resolve the `pagination` inline variables to live numbers first.
  let textVariable = layer.variables?.text;
  if (textVariable && layer._paginationNumbers && getPaginationLayerKind(layer.id)) {
    textVariable = resolvePaginationTextVariable(
      textVariable as DynamicTextVariable | DynamicRichTextVariable,
      layer._paginationNumbers,
    );
  }
  let textContent = '';
  let isRichText = false;

  if (textVariable) {
    if (textVariable.type === 'dynamic_text') {
      textContent = textVariable.data.content || '';
    } else if (textVariable.type === 'dynamic_rich_text') {
      // Build component renderer with circular reference prevention
      const componentRenderer: RenderComponentHtmlFn | undefined = components?.length
        ? (componentId, overrides, preResolvedLayers) => {
          if (ancestorComponentIds?.has(componentId)) return '';
          const comp = components.find(c => c.id === componentId);
          if (!comp) return '';
          const childAncestors = new Set(ancestorComponentIds);
          childAncestors.add(componentId);
          // Use pre-resolved layers (with collections) when available from resolveRichTextCollections
          let resolved: Layer[];
          if (preResolvedLayers) {
            resolved = preResolvedLayers;
          } else if (comp.layers?.length) {
            resolved = resolveComponents(
              applyComponentOverrides(comp.layers, overrides, comp.variables),
              components, comp.variables, overrides,
            );
          } else {
            return '';
          }
          const withAssets = applyHiddenLayers(
            assetMap ? resolved.map(l => resolveLayerAssets(l, assetMap)) : resolved
          );
          // Generate initial animation CSS for embedded component layers
          const { css: rtcAnimCSS } = generateInitialAnimationCSS(withAssets);
          const rtcStyleTag = rtcAnimCSS ? `<style>${rtcAnimCSS}</style>` : '';
          return rtcStyleTag + withAssets
            .map(l => layerToHtml(l, effectiveCollectionItemId, pages, folders, collectionItemSlugs, locale, translations, anchorMap, effectiveCollectionItemData, pageCollectionItemData, assetMap, effectiveLayerDataMap, components, childAncestors, layer.name === 'slides', pageLinkContext))
            .join('');
        }
        : undefined;
      const richTextLinkContext: LinkResolutionContext = {
        pages,
        folders,
        collectionItemSlugs,
        collectionItemId: effectiveCollectionItemId,
        pageCollectionItemId: pageLinkContext?.pageCollectionItemId,
        collectionItemData: effectiveCollectionItemData,
        pageCollectionItemData,
        isPreview: pageLinkContext?.isPreview,
        locale,
        translations,
        getAsset: makeAssetMapResolver(assetMap),
        anchorMap,
        layerDataMap: effectiveLayerDataMap,
        pageCollectionSortedItemIds: pageLinkContext?.pageCollectionSortedItemIds,
      };
      textContent = renderRichTextDocToHtml(textVariable.data.content, richTextLayout, layer.textStyles, componentRenderer, richTextLinkContext);
      isRichText = true;
    }
  }

  // Handle self-closing tags
  const selfClosingTags = ['img', 'br', 'hr', 'input', 'meta', 'link'];
  if (selfClosingTags.includes(tag)) {
    let selfClosingHtml = `<${tag} ${attrs.join(' ')} />`;

    // Wrap with link if layer has link settings.
    // Reuse `generateLinkHref` so all link types — including dynamic-page
    // collection_item_id keywords like `current-page` and `next-item` — work
    // identically to layer `<a>` tags and React rendering.
    const linkSettings = layer.variables?.link;
    if (linkSettings && linkSettings.type) {
      const linkHref = generateLinkHref(linkSettings, {
        pages,
        folders,
        collectionItemSlugs,
        collectionItemId: effectiveCollectionItemId,
        pageCollectionItemId: pageLinkContext?.pageCollectionItemId,
        collectionItemData: effectiveCollectionItemData,
        pageCollectionItemData,
        isPreview: pageLinkContext?.isPreview,
        locale,
        translations,
        getAsset: makeAssetMapResolver(assetMap),
        anchorMap,
        layerDataMap: effectiveLayerDataMap,
        pageCollectionSortedItemIds: pageLinkContext?.pageCollectionSortedItemIds,
      });

      const atBoundary = !linkHref && isLinkAtCollectionBoundary(linkSettings, {
        pageCollectionItemId: pageLinkContext?.pageCollectionItemId,
        pageCollectionSortedItemIds: pageLinkContext?.pageCollectionSortedItemIds,
      });

      if (linkHref || atBoundary) {
        const linkAttrs: string[] = [];
        if (linkHref) {
          linkAttrs.push(`href="${escapeHtml(linkHref)}"`);
          if (isCurrentPageLink) {
            linkAttrs.push('aria-current="page"');
          }
        } else {
          linkAttrs.push('aria-disabled="true"', 'data-link-disabled="true"');
        }
        const linkTarget = linkSettings.target;
        if (linkTarget) {
          linkAttrs.push(`target="${escapeHtml(linkTarget)}"`);
        }
        const linkRel = linkSettings.rel || (linkTarget === '_blank' ? 'noopener noreferrer' : '');
        if (linkRel) {
          linkAttrs.push(`rel="${escapeHtml(linkRel)}"`);
        }
        if (linkSettings.download) {
          linkAttrs.push('download');
        }
        selfClosingHtml = `<a ${linkAttrs.join(' ')}>${selfClosingHtml}</a>`;
      }
    }

    return selfClosingHtml;
  }

  // Render the element
  const attrsStr = attrs.length > 0 ? ' ' + attrs.join(' ') : '';

  // For icon layers, use raw iconHtml (don't escape SVG content)
  // For rich text, content is already HTML-safe (escaped during Tiptap rendering)
  let elementHtml = '';
  if (layer.name === 'icon' && iconHtml) {
    elementHtml = `<${tag}${attrsStr}>${iconHtml}${childrenHtml}</${tag}>`;
  } else if (isRichText) {
    // Rich text content is already rendered to HTML, don't escape
    elementHtml = `<${tag}${attrsStr}>${textContent}${childrenHtml}</${tag}>`;
  } else {
    elementHtml = `<${tag}${attrsStr}>${escapeHtml(textContent)}${childrenHtml}</${tag}>`;
  }

  // Wrap with link if layer has link settings (but is not already an <a> tag).
  // Reuse `generateLinkHref` so all link types — including dynamic-page
  // collection_item_id keywords and `{slug}` substitution — resolve identically
  // to layer `<a>` tags, self-closing wraps and React rendering.
  const linkSettings = layer.variables?.link;
  if (tag !== 'a' && linkSettings && linkSettings.type) {
    const linkHref = generateLinkHref(linkSettings, {
      pages,
      folders,
      collectionItemSlugs,
      collectionItemId: effectiveCollectionItemId,
      pageCollectionItemId: pageLinkContext?.pageCollectionItemId,
      collectionItemData: effectiveCollectionItemData,
      pageCollectionItemData,
      isPreview: pageLinkContext?.isPreview,
      locale,
      translations,
      getAsset: makeAssetMapResolver(assetMap),
      anchorMap,
      layerDataMap: effectiveLayerDataMap,
      pageCollectionSortedItemIds: pageLinkContext?.pageCollectionSortedItemIds,
    });

    const atBoundary = !linkHref && isLinkAtCollectionBoundary(linkSettings, {
      pageCollectionItemId: pageLinkContext?.pageCollectionItemId,
      pageCollectionSortedItemIds: pageLinkContext?.pageCollectionSortedItemIds,
    });

    // Wrap content in <a> tag if we have a valid href (or a disabled boundary link)
    if (linkHref || atBoundary) {
      const linkAttrs: string[] = [];
      if (linkHref) {
        linkAttrs.push(`href="${escapeHtml(linkHref)}"`);
        if (isCurrentPageLink) {
          linkAttrs.push('aria-current="page"');
        }
      } else {
        linkAttrs.push('aria-disabled="true"', 'data-link-disabled="true"');
      }

      if (linkSettings.target) {
        linkAttrs.push(`target="${escapeHtml(linkSettings.target)}"`);
      }

      const linkRel = linkSettings.rel || (linkSettings.target === '_blank' ? 'noopener noreferrer' : '');
      if (linkRel) {
        linkAttrs.push(`rel="${escapeHtml(linkRel)}"`);
      }

      if (linkSettings.download) {
        linkAttrs.push('download');
      }

      linkAttrs.push('class="contents"');

      elementHtml = `<a ${linkAttrs.join(' ')}>${elementHtml}</a>`;
    }
  }

  return elementHtml;
}
