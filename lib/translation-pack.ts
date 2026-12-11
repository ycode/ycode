/**
 * Compact encoding of translation rows for the Next.js data cache, whose
 * entries are capped at 2 MB. Full rows of a site with thousands of CMS items
 * exceed that and are never cached, so every render reloads them. Rows are
 * grouped by locale, source type, content key and content type (CMS slugs all
 * share one group), and each row keeps only its source id, value and
 * completion flag: about a third of the size of rows trimmed to those fields.
 */

import { keyTranslations, slimTranslations } from '@/lib/locale-runtime';
import type { Page, Translation, TranslationContentType, TranslationSourceType } from '@/types';

/** `[source_id, content_value, is_completed ? 1 : 0]` */
type PackedTranslationRow = [string, string, 0 | 1];

interface PackedTranslationGroup {
  localeId: string;
  sourceType: TranslationSourceType;
  contentKey: string;
  contentType: TranslationContentType;
  rows: PackedTranslationRow[];
}

export type PackedTranslations = PackedTranslationGroup[];

/** Pack translation rows; only the fields renderers read survive. */
export function packTranslations(rows: Iterable<Translation>): PackedTranslations {
  const groups = new Map<string, PackedTranslationGroup>();
  for (const row of rows) {
    const groupKey = `${row.locale_id}|${row.source_type}|${row.content_key}|${row.content_type}`;
    let group = groups.get(groupKey);
    if (!group) {
      group = {
        localeId: row.locale_id,
        sourceType: row.source_type,
        contentKey: row.content_key,
        contentType: row.content_type,
        rows: [],
      };
      groups.set(groupKey, group);
    }
    group.rows.push([row.source_id, row.content_value, row.is_completed ? 1 : 0]);
  }
  return [...groups.values()];
}

/**
 * Restore packed rows. Bookkeeping columns (id, timestamps, publish state) are
 * not stored, so the rows are only for reading translated values.
 */
export function unpackTranslations(packed: PackedTranslations): Translation[] {
  const rows: Translation[] = [];
  for (const group of packed) {
    for (const [sourceId, contentValue, isCompleted] of group.rows) {
      rows.push({
        locale_id: group.localeId,
        source_type: group.sourceType,
        source_id: sourceId,
        content_key: group.contentKey,
        content_type: group.contentType,
        content_value: contentValue,
        is_completed: isCompleted === 1,
      } as Translation);
    }
  }
  return rows;
}

type WithTranslations = { page: Page; translations?: Record<string, Translation> };

/** Page data as stored in the data cache, with its translations packed. */
export type CachedPageData<T extends WithTranslations> = Omit<T, 'translations'> & {
  translations?: PackedTranslations;
};

/**
 * Prepare page data for the data cache. Text is already baked into the
 * layers, so only the slug and SEO rows are kept (see `slimTranslations`).
 */
export function packPageTranslations<T extends WithTranslations>(data: T): CachedPageData<T> {
  const { translations, ...rest } = data;
  const slimmed = slimTranslations(translations, { seoForPageId: data.page.id });
  return { ...rest, translations: slimmed && packTranslations(Object.values(slimmed)) };
}

/** Reverse of {@link packPageTranslations}. */
export function unpackPageTranslations<T extends WithTranslations>(data: CachedPageData<T>): T {
  // Entries cached before translations were packed hold the keyed map; the
  // data cache outlives deployments.
  const translations: PackedTranslations | Record<string, Translation> | undefined = data.translations;
  return {
    ...data,
    translations: Array.isArray(translations) ? keyTranslations(unpackTranslations(translations)) : translations,
  } as T;
}
