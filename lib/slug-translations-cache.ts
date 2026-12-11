/**
 * Server-only loaders for the per-locale translations every page of a locale
 * shares: slug rows used to build localized URLs (hreflang alternates, locale
 * switcher) and the locale scaffold used to render. Kept off the repository so
 * they can use Next.js cache APIs.
 */

import 'server-only';

import { unstable_cache } from 'next/cache';
import { buildAllPagesTag, buildGlobalSettingsTag } from '@/lib/cache-tags';
import { groupTranslationsByLocale } from '@/lib/locale-runtime';
import { getLocaleScaffoldTranslations, getSlugTranslationsForLocales } from '@/lib/repositories/translationRepository';
import { packTranslations, unpackTranslations } from '@/lib/translation-pack';
import type { Translation } from '@/types';

/**
 * Published reads are cached until the next publish (every publish purges both
 * tags). Not cached when SKIP_SETUP is on and no tenantId is given, since the
 * cache key would not identify the site.
 */
function canCacheTranslations(isPublished: boolean, tenantId?: string): boolean {
  return isPublished && (Boolean(tenantId) || process.env.SKIP_SETUP !== 'true');
}

function translationCacheTags(tenantId?: string): string[] {
  return [buildAllPagesTag(tenantId), buildGlobalSettingsTag(tenantId)];
}

/**
 * Slug translations for several locales, keyed by locale id. Cached per locale;
 * locales missing from the cache are loaded together in one query, so a cold
 * render of a 17-locale site makes one query, not 17.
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

  if (!canCacheTranslations(isPublished, tenantId)) return loadBatch();

  const entries = await Promise.all(ids.map(async (localeId) => {
    const packed = await unstable_cache(
      async () => packTranslations((await loadBatch())[localeId]),
      ['published-slug-translations-packed', tenantId ?? 'default', localeId],
      { tags: translationCacheTags(tenantId), revalidate: false },
    )();
    return [localeId, unpackTranslations(packed)] as const;
  }));

  return Object.fromEntries(entries);
}

/**
 * The locale scaffold (see {@link getLocaleScaffoldTranslations}). It is the
 * same for every page of a locale, so published reads are cached per locale
 * instead of being reloaded by every page render.
 */
export async function loadLocaleScaffoldTranslations(
  localeId: string,
  isPublished: boolean,
  tenantId?: string,
): Promise<Translation[]> {
  if (!canCacheTranslations(isPublished, tenantId)) {
    return getLocaleScaffoldTranslations(localeId, isPublished, tenantId);
  }

  const packed = await unstable_cache(
    async () => packTranslations(await getLocaleScaffoldTranslations(localeId, isPublished, tenantId)),
    ['published-locale-scaffold', tenantId ?? 'default', localeId],
    { tags: translationCacheTags(tenantId), revalidate: false },
  )();
  return unpackTranslations(packed);
}
