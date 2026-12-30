import { NextRequest } from 'next/server';
import { getSupabaseAdmin } from '@/lib/supabase-server';
import { getItemsByIdsInOrder, getOrderedItemIds } from '@/lib/repositories/collectionItemRepository';
import { getValuesByItemIds } from '@/lib/repositories/collectionItemValueRepository';
import { getFieldsByCollectionId } from '@/lib/repositories/collectionFieldRepository';
import { enrichItemsWithCountValues } from '@/lib/repositories/collectionCountRepository';
import { getAllPages } from '@/lib/repositories/pageRepository';
import { getAllPageFolders } from '@/lib/repositories/pageFolderRepository';
import { renderCollectionItemsToHtml, loadTranslationsForLocale } from '@/lib/page-fetcher';
import { noCache } from '@/lib/api-response';
import { pageSortedItemIds, shuffleBySeed } from '@/lib/collection-utils';
import { resolvePublishedForCaller } from '@/lib/roles-server';
import type { Layer, CollectionItemWithValues } from '@/types';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

const IN_CHUNK_SIZE = 150;

async function chunkedQuery<T>(
  build: (chunk: string[]) => PromiseLike<{ data: T[] | null; error: unknown }>,
  itemIds: string[],
): Promise<T[]> {
  if (itemIds.length === 0) return [];
  if (itemIds.length <= IN_CHUNK_SIZE) {
    const { data } = await build(itemIds);
    return data || [];
  }
  const results: T[] = [];
  for (let i = 0; i < itemIds.length; i += IN_CHUNK_SIZE) {
    const { data } = await build(itemIds.slice(i, i + IN_CHUNK_SIZE));
    if (data) results.push(...data);
  }
  return results;
}

async function getFieldValuesForItems(
  fieldId: string,
  isPublished: boolean,
  itemIds: string[],
): Promise<Map<string, string>> {
  if (itemIds.length === 0) return new Map();
  const client = await getSupabaseAdmin();
  if (!client) throw new Error('Supabase client not configured');

  const rows = await chunkedQuery<{ item_id: string; value: string | null }>(
    chunk => client
      .from('collection_item_values')
      .select('item_id, value')
      .eq('field_id', fieldId)
      .eq('is_published', isPublished)
      .is('deleted_at', null)
      .in('item_id', chunk),
    itemIds,
  );

  const map = new Map<string, string>();
  for (const row of rows) {
    map.set(row.item_id, row.value ?? '');
  }
  return map;
}

/**
 * POST /ycode/api/collections/[id]/items/load-more
 * Returns pre-rendered HTML and the ids of the next page of a collection.
 * Mirrors the SSR sort (`sortBy` / `sortOrder`) so offset-based paging stays
 * consistent — otherwise a date-sorted SSR list followed by a manual-order DB
 * page yields duplicates. `published: false` (drafts) requires a signed-in user.
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id: collectionId } = await params;

    const body = await request.json();
    const {
      offset = 0,
      limit = 10,
      itemIds,
      layerTemplate,
      collectionLayerId,
      collectionLayer,
      sortBy,
      sortOrder = 'asc',
      sortSeed,
      published: requestedPublished,
      localeCode,
      collectionLayerClasses,
      collectionLayerTag,
      isPreview = false,
      pageCollectionItemId,
      pageCollectionSortedItemIds,
      maxTotal,
      baseOffset = 0,
    } = body;

    if (!layerTemplate || !Array.isArray(layerTemplate)) {
      return noCache({ error: 'layerTemplate is required and must be an array' }, 400);
    }
    if (!collectionLayerId) {
      return noCache({ error: 'collectionLayerId is required' }, 400);
    }

    const published = await resolvePublishedForCaller(requestedPublished);

    const pageOffset = Math.max(0, isNaN(offset) ? 0 : offset);
    const pageLimit = isNaN(limit) || limit < 1 ? 10 : Math.min(limit, 100);
    // Leading records the collection's `offset` skips. `pageOffset` from the
    // client is relative to the list that starts after them.
    const baseOffsetNum = Math.max(0, isNaN(Number(baseOffset)) ? 0 : Number(baseOffset));

    // Pool of candidate ids in the collection's default order: every item, or
    // only the explicit list (multi-reference or static filter). Sorting and
    // paging work on ids so just one page of items is fetched; sending the whole
    // pool back in an `.in()` filter overflows the URL on large collections.
    let sortedIds = await getOrderedItemIds(collectionId, published);
    if (Array.isArray(itemIds) && itemIds.length > 0) {
      const allowedIds = new Set(itemIds);
      sortedIds = sortedIds.filter(id => allowedIds.has(id));
    }

    // A random sort continues the server render's order through its seed. Pages
    // cached before seeds existed send none and keep the default order.
    if (sortBy === 'random' && typeof sortSeed === 'string') {
      sortedIds = shuffleBySeed(sortedIds, sortSeed, id => id);
    } else if (sortBy && !['none', 'manual', 'random'].includes(sortBy)) {
      const sortValueByItem = await getFieldValuesForItems(sortBy, published, sortedIds);
      sortedIds.sort((a, b) => {
        const aStr = String(sortValueByItem.get(a) || '');
        const bStr = String(sortValueByItem.get(b) || '');
        const aNum = aStr.trim() !== '' ? Number(aStr) : NaN;
        const bNum = bStr.trim() !== '' ? Number(bStr) : NaN;
        if (!isNaN(aNum) && !isNaN(bNum)) {
          return sortOrder === 'desc' ? bNum - aNum : aNum - bNum;
        }
        return sortOrder === 'desc' ? bStr.localeCompare(aStr) : aStr.localeCompare(bStr);
      });
    }

    // `maxTotal` is the SSR cap (`collection.limit` with pagination enabled), so
    // `hasMore` and offset-based paging stop at the same boundary.
    const { pageIds, total } = pageSortedItemIds(sortedIds, {
      offset: pageOffset,
      limit: pageLimit,
      maxTotal: typeof maxTotal === 'number' ? maxTotal : undefined,
      baseOffset: baseOffsetNum,
    });
    const pageRawItems = await getItemsByIdsInOrder(pageIds, published);

    const valuesByItem = await getValuesByItemIds(pageRawItems.map(i => i.id), published);
    const items: CollectionItemWithValues[] = pageRawItems.map(item => ({
      ...item,
      values: valuesByItem[item.id] || {},
    }));

    await enrichItemsWithCountValues(items, collectionId, published);

    const collectionItemSlugs: Record<string, string> = {};
    const collectionFields = await getFieldsByCollectionId(collectionId, published, { excludeComputed: true });
    const slugField = collectionFields.find(f => f.key === 'slug');
    if (slugField) {
      for (const item of items) {
        if (item.values[slugField.id]) {
          collectionItemSlugs[item.id] = item.values[slugField.id];
        }
      }
    }

    const [pages, folders] = await Promise.all([
      getAllPages({ is_published: published }),
      getAllPageFolders({ is_published: published }),
    ]);

    let locale = null;
    let translations: Awaited<ReturnType<typeof loadTranslationsForLocale>>['translations'] | undefined;
    if (localeCode) {
      const localeData = await loadTranslationsForLocale(localeCode, published);
      locale = localeData.locale;
      translations = localeData.translations;
    }

    const html = await renderCollectionItemsToHtml(
      items,
      layerTemplate as Layer[],
      collectionId,
      collectionLayerId,
      published,
      pages,
      folders,
      collectionItemSlugs,
      locale,
      translations,
      undefined,
      collectionLayerClasses,
      collectionLayerTag,
      {
        isPreview: Boolean(isPreview),
        pageCollectionItemId,
        pageCollectionSortedItemIds: Array.isArray(pageCollectionSortedItemIds)
          ? pageCollectionSortedItemIds
          : undefined,
      },
      collectionLayer as Omit<Layer, 'children'> | undefined,
    );

    return noCache({
      data: {
        itemIds: items.map(item => item.id),
        html,
        total,
        offset: pageOffset,
        limit: pageLimit,
        hasMore: pageOffset + items.length < total,
      }
    });
  } catch (error) {
    console.error('Error fetching collection items for load-more:', error);
    return noCache(
      { error: error instanceof Error ? error.message : 'Failed to fetch items' },
      500
    );
  }
}
