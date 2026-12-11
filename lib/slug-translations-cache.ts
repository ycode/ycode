/**
 * Server-only loader for the slug translations used to build localized URLs
 * (hreflang alternates, locale switcher). Kept off the repository so it can use
 * Next.js cache APIs.
 */

import 'server-only';

import { unstable_cache } from 'next/cache';
import { buildAllPagesTag, buildGlobalSettingsTag } from '@/lib/cache-tags';
import { groupTranslationsByLocale } from '@/lib/locale-runtime';
import { getSlugTranslationsForLocales } from '@/lib/repositories/translationRepository';
import { packTranslations, unpackTranslations } from '@/lib/translation-pack';
import type { Translation } from '@/types';

/**
 * Slug translations for several locales, keyed by locale id. Published reads
 * are cached per locale until the next publish (every publish purges the
 * global-settings tag), packed to stay under the 2 MB data-cache entry limit
 * on sites with thousands of CMS items. Locales missing from the cache are
 * loaded together in one query, so a cold render of a 17-locale site makes
 * one query, not 17.
 * Not cached when SKIP_SETUP is on and no tenantId is given, since the cache
 * key would not identify the site.
 */
export async function loadSlugTranslationsForLocales(
  localeIds: string[],
  isPublished: boolean,
  tenantId?: string,
): Promise<Record<string, Translation[]>> {
  const ids = [...new Set(localeIds)];
  if (ids.length === 0) return {};

  let batch: Promise<Record<string, Translation[]>> | null = null;
  const loadBatch = () => {
    batch ??= getSlugTranslationsForLocales(ids, isPublished, tenantId)
      .then((rows) => groupTranslationsByLocale(rows, ids));
    return batch;
  };

  const canCache = isPublished && (Boolean(tenantId) || process.env.SKIP_SETUP !== 'true');
  if (!canCache) return loadBatch();

  const entries = await Promise.all(ids.map(async (localeId) => {
    const packed = await unstable_cache(
      async () => packTranslations((await loadBatch())[localeId]),
      ['published-slug-translations-packed', tenantId ?? 'default', localeId],
      { tags: [buildAllPagesTag(tenantId), buildGlobalSettingsTag(tenantId)], revalidate: false },
    )();
    return [localeId, unpackTranslations(packed)] as const;
  }));

  return Object.fromEntries(entries);
}
