import { cache } from 'react';

/**
 * Load published/draft token records from the general-purpose Metadata
 * collection. Each row is one candidate value; repeated Name values provide
 * alternatives without requiring a delimiter or a multi-value field.
 */
export const getMetadataTokenMap = cache(async (
  isPublished: boolean,
  tenantId?: string,
): Promise<Record<string, string>> => {
  try {
    // Keep database repositories out of the pure token-replacement test/runtime path.
    const [collectionRepository, fieldRepository, itemRepository, valueRepository] = await Promise.all([
      import('@/lib/repositories/collectionRepository'),
      import('@/lib/repositories/collectionFieldRepository'),
      import('@/lib/repositories/collectionItemRepository'),
      import('@/lib/repositories/collectionItemValueRepository'),
    ]);
    const collection = await collectionRepository.getCollectionByName('Metadata', isPublished);
    if (!collection) return {};

    const fields = await fieldRepository.getFieldsByCollectionId(collection.id, isPublished, undefined, tenantId);
    const nameField = fields.find(field => field.name.trim().toLowerCase() === 'name' || field.key === 'name');
    const valueField = fields.find(field => field.name.trim().toLowerCase() === 'value' || field.key === 'value');
    if (!nameField || !valueField) {
      console.warn('[MetadataTokens] Metadata collection must contain Name and Value fields.');
      return {};
    }

    const items = await itemRepository.getAllItemsByCollectionId(collection.id, isPublished);
    if (items.length === 0) return {};

    const valuesByItem = await valueRepository.getValuesByItemIds(
      items.map(item => item.id),
      isPublished,
      { [nameField.id]: nameField.type, [valueField.id]: valueField.type },
      [nameField.id, valueField.id],
      tenantId,
    );

    const alternatives = new Map<string, string[]>();
    for (const item of items) {
      const values = valuesByItem[item.id];
      const token = String(values?.[nameField.id] ?? '').trim();
      const value = values?.[valueField.id];
      if (!token || typeof value !== 'string' || !value.trim()) continue;
      const candidates = alternatives.get(token) || [];
      candidates.push(value);
      alternatives.set(token, candidates);
    }

    const resolved: Record<string, string> = {};
    for (const [token, candidates] of alternatives) {
      // Choose once per token per render; every occurrence shares this value.
      resolved[token] = candidates[Math.floor(Math.random() * candidates.length)];
    }
    return resolved;
  } catch (error) {
    console.error('[MetadataTokens] Failed to load Metadata collection:', error);
    return {};
  }
});

const SKIP_TOKEN_KEYS = new Set(['custom_code', 'generated_css', 'css', 'script', 'scripts']);

/** Replace literal token strings in a value. Unknown tokens remain untouched. */
export function replaceMetadataTokensInValue(
  value: string,
  tokens: Record<string, string>,
): string {
  let result = value;
  for (const [token, replacement] of Object.entries(tokens)) {
    if (token) result = result.replaceAll(token, replacement);
  }
  return result;
}

/**
 * Recursively resolve tokens throughout page data (layer trees, rich-text JSON,
 * page SEO fields, CMS values, attributes, and component data). Code/CSS
 * properties are deliberately left unchanged.
 */
export function resolveMetadataTokensInObject<T>(
  input: T,
  tokens: Record<string, string>,
): T {
  if (!Object.keys(tokens).length || input == null) return input;
  if (typeof input === 'string') {
    return replaceMetadataTokensInValue(input, tokens) as T;
  }
  if (Array.isArray(input)) {
    return input.map(value => resolveMetadataTokensInObject(value, tokens)) as T;
  }
  if (typeof input !== 'object') return input;

  const output: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
    output[key] = SKIP_TOKEN_KEYS.has(key.toLowerCase())
      ? value
      : resolveMetadataTokensInObject(value, tokens);
  }
  return output as T;
}

/** Apply the Metadata collection to a complete server-fetched page data object. */
export async function resolvePageMetadataTokens<T>(
  pageData: T | null,
  isPublished: boolean,
  tenantId?: string,
): Promise<T | null> {
  if (!pageData) return pageData;
  const tokens = await getMetadataTokenMap(isPublished, tenantId);
  return resolveMetadataTokensInObject(pageData, tokens);
}
