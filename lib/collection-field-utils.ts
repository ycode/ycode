/**
 * Collection Field Utils
 *
 * Centralized utilities for collection field types and operators.
 * Used across CMS components for consistent field type handling.
 */

import type { IconProps } from '@/components/ui/icon';
import type {
  Asset,
  AssetCategory,
  AssetCategoryFilter,
  CollectionField,
  CollectionFieldType,
  CollectionItemWithValues,
  CollectionVariable,
  GlobalVariable,
  Layer,
  VisibilityOperator,
} from '@/types';
import { ASSET_CATEGORIES, isAssetOfType } from '@/lib/asset-utils';
import { findAllParentCollectionLayers, findLayerById, getCollectionVariable } from '@/lib/layer-utils';

// =============================================================================
// Field Types Configuration
// =============================================================================

type FieldOption = { id: string; name: string };

/**
 * Item values of option fields store the trimmed option name. Accepts an
 * option id or name and returns the name; unknown values pass through.
 */
export function resolveOptionValue(options: FieldOption[] | undefined, value: unknown): unknown {
  if (typeof value !== 'string' || !options?.length) return value;
  if (options.some((o) => o.name.trim() === value)) return value;
  const byId = options.find((o) => o.id === value);
  return byId ? byId.name.trim() : value;
}

/**
 * Compares option lists by stable id. Item values store the option name, so
 * renamed options need their values rewritten and removed ones cleared.
 */
export function diffFieldOptions(
  previous: FieldOption[] | undefined,
  next: FieldOption[],
): { renames: { oldName: string; newName: string }[]; removedNames: string[] } {
  const previousOptions = previous ?? [];
  const nextIds = new Set(next.map((o) => o.id));
  const previousById = new Map(previousOptions.map((o) => [o.id, o.name]));

  const renames: { oldName: string; newName: string }[] = [];
  for (const option of next) {
    const oldName = previousById.get(option.id);
    const newName = (option.name ?? '').trim();
    if (typeof oldName === 'string' && oldName !== newName) renames.push({ oldName, newName });
  }
  const removedNames = previousOptions.filter((o) => !nextIds.has(o.id)).map((o) => o.name);
  return { renames, removedNames };
}

/** Check if a field type stores date/datetime values (date or date_only) */
export function isDateFieldType(type: CollectionFieldType | string | null | undefined): boolean {
  return type === 'date' || type === 'date_only';
}

/** Field type category for grouping in the type selector */
export type FieldTypeCategory = 'basic' | 'contact' | 'asset' | 'relation';

export const FIELD_TYPE_CATEGORIES: { id: FieldTypeCategory; label: string }[] = [
  { id: 'basic', label: 'Basic' },
  { id: 'contact', label: 'Contact' },
  { id: 'asset', label: 'Assets' },
  { id: 'relation', label: 'Relations' },
];

export const FIELD_TYPES = [
  { value: 'text', label: 'Text', icon: 'text', category: 'basic', hasDefault: true },
  { value: 'rich_text', label: 'Rich text', icon: 'rich-text', category: 'basic', hasDefault: true },
  { value: 'number', label: 'Number', icon: 'hash', category: 'basic', hasDefault: true },
  { value: 'boolean', label: 'Boolean', icon: 'check', category: 'basic', hasDefault: true },
  { value: 'date', label: 'Date & Time', icon: 'calendar', category: 'basic', hasDefault: true },
  { value: 'date_only', label: 'Date', icon: 'calendar', category: 'basic', hasDefault: true },
  { value: 'color', label: 'Color', icon: 'droplet', category: 'basic', hasDefault: true },
  { value: 'option', label: 'Option', icon: 'select', category: 'basic', hasDefault: true },
  { value: 'email', label: 'Email', icon: 'email', category: 'contact', hasDefault: true },
  { value: 'phone', label: 'Phone', icon: 'phone', category: 'contact', hasDefault: true },
  { value: 'link', label: 'Link', icon: 'link', category: 'contact', hasDefault: true },
  { value: 'image', label: 'Image', icon: 'image', category: 'asset', hasDefault: true },
  { value: 'audio', label: 'Audio', icon: 'audio', category: 'asset', hasDefault: true },
  { value: 'video', label: 'Video', icon: 'video', category: 'asset', hasDefault: true },
  { value: 'document', label: 'Document', icon: 'file-text', category: 'asset', hasDefault: true },
  { value: 'reference', label: 'Reference', icon: 'database', category: 'relation', hasDefault: false },
  { value: 'multi_reference', label: 'Multi-reference', icon: 'database', category: 'relation', hasDefault: false },
  { value: 'count', label: 'Count', icon: 'hash', category: 'relation', hasDefault: false },
] as const satisfies readonly { value: string; label: string; icon: string; category: FieldTypeCategory; hasDefault: boolean }[];

export type FieldType = (typeof FIELD_TYPES)[number]['value'];

/** Field types grouped by category (preserves order from FIELD_TYPE_CATEGORIES) */
export const FIELD_TYPES_BY_CATEGORY = FIELD_TYPE_CATEGORIES.map(cat => ({
  ...cat,
  types: FIELD_TYPES.filter(t => t.category === cat.id),
}));

/** Valid field type values for API validation (includes system types like 'status') */
export const VALID_FIELD_TYPES: readonly string[] = [...FIELD_TYPES.map((t) => t.value), 'status'];

/** Check if a field type supports setting a default value */
export function supportsDefaultValue(fieldType: CollectionFieldType | undefined): boolean {
  return FIELD_TYPES.some(t => t.value === fieldType && t.hasDefault);
}

/** Field types that can be displayed in variable selectors (excludes multi_reference) */
export const DISPLAYABLE_FIELD_TYPES: CollectionFieldType[] = FIELD_TYPES
  .filter(t => t.value !== 'multi_reference')
  .map(t => t.value) as CollectionFieldType[];

/** Check if a string is a valid field type */
export function isValidFieldType(type: string): type is FieldType {
  return VALID_FIELD_TYPES.includes(type);
}

const FIELD_TYPES_BY_VALUE: Record<FieldType, (typeof FIELD_TYPES)[number]> =
  Object.fromEntries(FIELD_TYPES.map((t) => [t.value, t])) as Record<
    FieldType,
    (typeof FIELD_TYPES)[number]
  >;

/** Get icon name for field type. Returns `defaultIcon` for invalid field types. */
export function getFieldIcon(
  fieldType: CollectionFieldType | undefined,
  defaultIcon: IconProps['name'] = 'text'
): IconProps['name'] {
  if (!fieldType) return defaultIcon;
  return FIELD_TYPES_BY_VALUE[fieldType as FieldType]?.icon ?? defaultIcon;
}

/** Get human-readable label for a field type (e.g. 'date_only' → 'Date') */
export function getFieldTypeLabel(fieldType: CollectionFieldType | string): string {
  return FIELD_TYPES_BY_VALUE[fieldType as FieldType]?.label ?? fieldType;
}

// =============================================================================
// Field Operators Configuration
// =============================================================================

export interface OperatorOption {
  value: VisibilityOperator;
  label: string;
}

export const TEXT_OPERATORS: OperatorOption[] = [
  { value: 'is', label: 'is' },
  { value: 'is_not', label: 'is not' },
  { value: 'contains', label: 'contains' },
  { value: 'does_not_contain', label: 'does not contain' },
  { value: 'is_present', label: 'is present' },
  { value: 'is_empty', label: 'is empty' },
];

export const NUMBER_OPERATORS: OperatorOption[] = [
  { value: 'is', label: 'is' },
  { value: 'is_not', label: 'is not' },
  { value: 'lt', label: 'is less than' },
  { value: 'lte', label: 'is less than or equal to' },
  { value: 'gt', label: 'is more than' },
  { value: 'gte', label: 'is more than or equal to' },
];

export const DATE_OPERATORS: OperatorOption[] = [
  { value: 'is', label: 'is' },
  { value: 'is_before', label: 'is before' },
  { value: 'is_after', label: 'is after' },
  { value: 'is_between', label: 'is between' },
  { value: 'is_empty', label: 'is empty' },
  { value: 'is_not_empty', label: 'is not empty' },
];

export const BOOLEAN_OPERATORS: OperatorOption[] = [{ value: 'is', label: 'is' }];

export const REFERENCE_OPERATORS: OperatorOption[] = [
  { value: 'is_one_of', label: 'is one of' },
  { value: 'is_not_one_of', label: 'is not one of' },
  { value: 'exists', label: 'exists' },
  { value: 'does_not_exist', label: 'does not exist' },
];

export const MULTI_REFERENCE_OPERATORS: OperatorOption[] = [
  { value: 'is_one_of', label: 'is one of' },
  { value: 'is_not_one_of', label: 'is not one of' },
  { value: 'contains_all_of', label: 'contains all of' },
  { value: 'contains_exactly', label: 'contains exactly' },
  { value: 'item_count', label: 'item count' },
  { value: 'has_items', label: 'has items' },
  { value: 'has_no_items', label: 'has no items' },
];

export const PAGE_COLLECTION_OPERATORS: OperatorOption[] = [
  { value: 'item_count', label: 'item count' },
  { value: 'has_items', label: 'has items' },
  { value: 'has_no_items', label: 'has no items' },
];

/** Operators available when filtering an item against its own ID (source: 'self'). */
export const SELF_OPERATORS: OperatorOption[] = [
  { value: 'is_one_of', label: 'is one of' },
  { value: 'is_not_one_of', label: 'is not one of' },
];

export const COMPARE_OPERATORS: { value: string; label: string }[] = [
  { value: 'eq', label: 'equals' },
  { value: 'lt', label: 'less than' },
  { value: 'lte', label: 'less than or equal' },
  { value: 'gt', label: 'greater than' },
  { value: 'gte', label: 'greater than or equal' },
];

/** Get operators available for a given field type */
export function getOperatorsForFieldType(
  fieldType: CollectionFieldType | undefined
): OperatorOption[] {
  switch (fieldType) {
    case 'number':
    case 'count':
      return NUMBER_OPERATORS;
    case 'date':
    case 'date_only':
      return DATE_OPERATORS;
    case 'boolean':
      return BOOLEAN_OPERATORS;
    case 'reference':
    case 'image':
    case 'audio':
    case 'video':
    case 'document':
      return REFERENCE_OPERATORS;
    case 'multi_reference':
      return MULTI_REFERENCE_OPERATORS;
    case 'color':
    case 'text':
    case 'rich_text':
    case 'email':
    case 'phone':
    default:
      return TEXT_OPERATORS;
  }
}

/** Check if operator requires a value input */
export function operatorRequiresValue(operator: VisibilityOperator): boolean {
  return ![
    'is_present',
    'is_empty',
    'is_not_empty',
    'has_items',
    'has_no_items',
    'exists',
    'does_not_exist',
  ].includes(operator);
}

/** Check if operator requires collection item selection */
export function operatorRequiresItemSelection(operator: VisibilityOperator): boolean {
  return ['is_one_of', 'is_not_one_of', 'contains_all_of', 'contains_exactly'].includes(
    operator
  );
}

/**
 * Parse a JSON-stringified array of item IDs (used by reference / self conditions).
 * Returns an empty array for unset, malformed, or non-array values so callers
 * can always `for…of` the result without extra guards.
 */
export function parseItemIdList(value: string | undefined | null): string[] {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

/** Check if operator requires a second value (for date ranges) */
export function operatorRequiresSecondValue(operator: VisibilityOperator): boolean {
  return operator === 'is_between';
}

// =============================================================================
// Date Filter Presets
// =============================================================================

export interface DatePresetOption {
  value: string;
  label: string;
}

export const DATE_PRESET_OPTIONS: DatePresetOption[] = [
  { value: '$today', label: 'Today' },
  { value: '$this_week', label: 'This week' },
  { value: '$this_month', label: 'This month' },
  { value: '$this_year', label: 'This year' },
  { value: '$past_week', label: 'In the past week' },
  { value: '$past_month', label: 'In the past month' },
  { value: '$past_year', label: 'In the past year' },
];

export function isDatePreset(value: string | undefined): boolean {
  return !!value && value.startsWith('$');
}

/**
 * Calendar year/month/day (1-based month) of an instant as it appears in a
 * timezone. Falls back to the UTC components if the timezone is invalid.
 */
export function getDatePartsInTimezone(
  date: Date,
  timezone: string = 'UTC',
): { year: number; month: number; day: number } {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(date);
    const get = (t: string) => Number(parts.find(p => p.type === t)?.value);
    return { year: get('year'), month: get('month'), day: get('day') };
  } catch {
    return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate() };
  }
}

/**
 * UTC epoch milliseconds for a wall-clock time interpreted in the given
 * timezone. Single-pass offset correction — accurate except within the rare
 * ~1h DST overlap, which is acceptable for day-boundary filtering.
 */
export function zonedTimeToUtcMs(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second: number,
  ms: number,
  timezone: string = 'UTC',
): number {
  const utcGuess = Date.UTC(year, month - 1, day, hour, minute, second, ms);
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    }).formatToParts(new Date(utcGuess));
    const get = (t: string) => Number(parts.find(p => p.type === t)?.value);
    const wallAsUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'));
    return utcGuess - (wallAsUtc - utcGuess);
  } catch {
    return utcGuess;
  }
}

/**
 * Resolve a date preset string to a concrete YYYY-MM-DD date (or date pair for
 * range presets), relative to the current date in the project `timezone`.
 * Returns `null` for non-preset values.
 */
export function resolveDatePreset(
  preset: string,
  timezone: string = 'UTC',
): { start: string; end: string } | null {
  const { year: yyyy, month, day: dd } = getDatePartsInTimezone(new Date(), timezone);
  const mm = month - 1;

  // Format calendar Y/M/D as YYYY-MM-DD using UTC purely as a calendar
  // calculator (constructed and read in UTC, so no timezone shift).
  const fmt = (y: number, m0: number, d: number) =>
    new Date(Date.UTC(y, m0, d)).toISOString().slice(0, 10);

  switch (preset) {
    case '$today':
      return { start: fmt(yyyy, mm, dd), end: fmt(yyyy, mm, dd) };
    case '$this_week': {
      const dow = new Date(Date.UTC(yyyy, mm, dd)).getUTCDay();
      const mondayOffset = (dow + 6) % 7;
      return { start: fmt(yyyy, mm, dd - mondayOffset), end: fmt(yyyy, mm, dd - mondayOffset + 6) };
    }
    case '$this_month':
      return { start: fmt(yyyy, mm, 1), end: fmt(yyyy, mm + 1, 0) };
    case '$this_year':
      return { start: fmt(yyyy, 0, 1), end: fmt(yyyy, 11, 31) };
    case '$past_week':
      return { start: fmt(yyyy, mm, dd - 7), end: fmt(yyyy, mm, dd) };
    case '$past_month':
      return { start: fmt(yyyy, mm - 1, dd), end: fmt(yyyy, mm, dd) };
    case '$past_year':
      return { start: fmt(yyyy - 1, mm, dd), end: fmt(yyyy, mm, dd) };
    default:
      return null;
  }
}

/**
 * Resolve a filter value that may be a date preset into operator + concrete
 * value(s) suitable for the filter API. Presets always widen to `is_between`
 * so the full day(s) are captured; plain values are returned as-is.
 */
export function resolveDateFilterValue(
  operator: string,
  value: string | undefined,
  value2: string | undefined,
  timezone: string = 'UTC',
): { operator: string; value: string; value2?: string } | null {
  if (!value) return null;
  if (!isDatePreset(value)) return { operator, value, value2 };
  const range = resolveDatePreset(value, timezone);
  if (!range) return { operator, value, value2 };

  switch (operator) {
    case 'is':
    case 'is_between':
      return { operator: 'is_between', value: range.start, value2: range.end };
    case 'is_before':
      return { operator: 'is_before', value: range.start };
    case 'is_after':
      return { operator: 'is_after', value: range.end };
    default:
      return { operator: 'is_between', value: range.start, value2: range.end };
  }
}

/**
 * True if a single condition compares a date field against a date preset
 * (e.g. `$today`). Such conditions resolve relative to the current date, so
 * the static export re-evaluates them client-side instead of baking the result.
 */
export function isDynamicDateCondition(
  condition: { source?: string; fieldType?: string; value?: string },
): boolean {
  if (condition.source !== 'collection_field') return false;
  if (!condition.fieldType || !isDateFieldType(condition.fieldType as CollectionFieldType)) return false;
  return isDatePreset(condition.value);
}

/**
 * True if a ConditionalVisibility expression contains any date-preset condition.
 * Used by the static export to detect rules that need client-side re-evaluation.
 */
export function hasDynamicDateRule(
  visibility:
    | { groups?: Array<{ conditions?: Array<{ source?: string; fieldType?: string; value?: string }> }> }
    | undefined
    | null,
): boolean {
  if (!visibility?.groups) return false;
  for (const group of visibility.groups) {
    if (!group.conditions) continue;
    for (const condition of group.conditions) {
      if (isDynamicDateCondition(condition)) return true;
    }
  }
  return false;
}

/** Match `YYYY-MM-DD` (the format emitted by `<input type="date">` and date presets). */
const DATE_ONLY_REGEX = /^\d{4}-\d{2}-\d{2}$/;

export function isDateOnlyString(value: string | undefined | null): boolean {
  return !!value && DATE_ONLY_REGEX.test(value);
}

/**
 * Convert a filter date string to start/end-of-day UTC timestamps.
 *
 * For datetime (`date`) fields, a `YYYY-MM-DD` input spans the day in the
 * project `timezone` (converted to the matching UTC instants) so filters align
 * with what the user sees. For `date_only` fields (`dateOnly = true`) the day
 * spans UTC, since those values are timezone-neutral calendar dates. Other
 * inputs collapse to a single parsed instant. Returns `null` if unparseable.
 */
export function dateStringToDayBounds(
  value: string | undefined | null,
  timezone: string = 'UTC',
  dateOnly: boolean = false,
): { start: number; end: number } | null {
  if (!value) return null;
  if (isDateOnlyString(value)) {
    if (dateOnly) {
      const start = Date.parse(`${value}T00:00:00.000Z`);
      const end = Date.parse(`${value}T23:59:59.999Z`);
      if (isNaN(start) || isNaN(end)) return null;
      return { start, end };
    }
    const [y, m, d] = value.split('-').map(Number);
    const start = zonedTimeToUtcMs(y, m, d, 0, 0, 0, 0, timezone);
    const end = zonedTimeToUtcMs(y, m, d, 23, 59, 59, 999, timezone);
    if (isNaN(start) || isNaN(end)) return null;
    return { start, end };
  }
  const ts = Date.parse(value);
  return isNaN(ts) ? null : { start: ts, end: ts };
}

/**
 * Compare a stored date/datetime value against a filter value using day-aware
 * semantics (so `is today` matches any timestamp on today's date). Day bounds
 * are resolved in the project `timezone` for datetime fields; `dateOnly` fields
 * compare in UTC. Returns `false` if either value cannot be parsed.
 */
export function compareDateFilter(
  storedValue: string,
  operator: 'is' | 'is_before' | 'is_after' | 'is_between',
  filterValue: string,
  filterValue2?: string,
  timezone: string = 'UTC',
  dateOnly: boolean = false,
): boolean {
  const valueTs = Date.parse(storedValue);
  if (isNaN(valueTs)) return false;
  const bounds = dateStringToDayBounds(filterValue, timezone, dateOnly);
  if (!bounds) return false;

  switch (operator) {
    case 'is':
      return valueTs >= bounds.start && valueTs <= bounds.end;
    case 'is_before':
      return valueTs < bounds.start;
    case 'is_after':
      return valueTs > bounds.end;
    case 'is_between': {
      const bounds2 = dateStringToDayBounds(filterValue2, timezone, dateOnly);
      if (!bounds2) return false;
      return valueTs >= bounds.start && valueTs <= bounds2.end;
    }
  }
}

// =============================================================================
// Built-in Fields
// =============================================================================

/** A system field every collection gets; its `key` locks it from editing and deletion. */
export interface BuiltInFieldDefinition {
  name: string;
  key: string;
  type: CollectionFieldType;
  fillable: boolean;
  hidden: boolean;
  is_computed?: boolean;
}

/** Built-in fields placed before custom fields. */
export const BUILT_IN_FIELDS_START: BuiltInFieldDefinition[] = [
  { name: 'ID', key: 'id', type: 'number', fillable: false, hidden: false },
  { name: 'Status', key: 'status', type: 'status', fillable: false, hidden: false, is_computed: true },
  { name: 'Name', key: 'name', type: 'text', fillable: true, hidden: false },
  { name: 'Slug', key: 'slug', type: 'text', fillable: true, hidden: false },
];

/** Built-in fields kept after custom fields. */
export const BUILT_IN_FIELDS_END: BuiltInFieldDefinition[] = [
  { name: 'Created Date', key: 'created_at', type: 'date', fillable: false, hidden: false },
  { name: 'Updated Date', key: 'updated_at', type: 'date', fillable: false, hidden: false },
];

/** Built-in fields of a new collection, ordered sequentially. */
export function getNewCollectionBuiltInFields(): Array<BuiltInFieldDefinition & { order: number }> {
  return [...BUILT_IN_FIELDS_START, ...BUILT_IN_FIELDS_END].map((field, order) => ({ ...field, order }));
}

// =============================================================================
// Field Lookup Utilities
// =============================================================================

/** Find a field by ID from an array of fields */
export function findFieldById(
  fields: CollectionField[],
  fieldId: string
): CollectionField | undefined {
  return fields.find((f) => f.id === fieldId);
}

/** Get field name by ID. Returns 'Unknown field' if not found. */
export function getFieldName(fields: CollectionField[], fieldId: string): string {
  return findFieldById(fields, fieldId)?.name ?? 'Unknown field';
}

/** Find the computed status field ID for a collection's fields */
export function findStatusFieldId(fields: CollectionField[]): string | null {
  return fields.find(f => f.type === 'status' && f.is_computed)?.id ?? null;
}

/** Action types for changing an item's publish status */
export type StatusAction = 'draft' | 'stage' | 'publish';

/** Serialize a status value object to JSON for storage in item values */
export function buildStatusValue(isPublishable: boolean, isPublished: boolean, isModified = false): string {
  return JSON.stringify({ is_publishable: isPublishable, is_published: isPublished, is_modified: isModified });
}

/** Derive optimistic is_publishable/is_published flags from a status action */
export function getStatusFlagsFromAction(action: StatusAction): { isPublishable: boolean; isPublished: boolean } {
  return {
    isPublishable: action !== 'draft',
    isPublished: action === 'publish',
  };
}

/** Get field type by ID. Returns undefined if not found. */
export function getFieldType(
  fields: CollectionField[],
  fieldId: string
): CollectionFieldType | undefined {
  return findFieldById(fields, fieldId)?.type;
}

/** Check if field type is a reference type */
export function isReferenceType(fieldType: CollectionFieldType | undefined): boolean {
  return fieldType === 'reference' || fieldType === 'multi_reference';
}

/** Validate field value. Returns null if valid, error message if invalid. Only email and phone have validation. */
export function validateFieldValue(
  fieldType: CollectionFieldType,
  value: string
): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;

  switch (fieldType) {
    case 'email': {
      const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
      return emailRegex.test(trimmed) ? null : 'Invalid email format';
    }
    case 'phone': {
      const phoneRegex = /^[\d\s-()+.']*$/;
      const digitCount = (trimmed.match(/\d/g) || []).length;
      if (!phoneRegex.test(trimmed) || digitCount < 7) {
        return 'Phone must contain at least 7 digits';
      }
      return null;
    }
    default:
      return null;
  }
}

// =============================================================================
// Display Field Utilities
// =============================================================================

/**
 * Find the best display field for a collection.
 * Priority: 'title' key → 'name' key → first fillable text field → first field
 */
export function findDisplayField(
  fields: CollectionField[]
): CollectionField | null {
  const titleField = fields.find((f) => f.key === 'title');
  if (titleField) return titleField;

  const nameField = fields.find((f) => f.key === 'name');
  if (nameField) return nameField;

  const textField = fields.find(
    (f) => (f.type === 'text' || f.type === 'email' || f.type === 'phone') && f.fillable
  );
  if (textField) return textField;

  return fields[0] ?? null;
}

/** Get display name for a collection item using the display field */
export function getItemDisplayName(
  item: CollectionItemWithValues,
  displayField: CollectionField | null
): string {
  if (!displayField) return 'Untitled';
  return item.values[displayField.id] || 'Untitled';
}

// =============================================================================
// Field Groups Utilities
// =============================================================================

/** Source of field data: 'page' for dynamic page data, 'collection' for collection layer data, 'global' for a site-wide global variable */
export type FieldSourceType = 'page' | 'collection' | 'global';

/** Sentinel collection id assigned to global-variable pseudo-fields. */
export const GLOBALS_COLLECTION_ID = '__globals__';

/** Prefix of global variable placeholders in custom code (`{{Globals.Name}}`). */
export const GLOBALS_TOKEN_PREFIX = 'Globals';

/**
 * Shape a global variable as a pseudo `CollectionField` so it can flow through
 * the existing field-group / selector / resolution machinery. The field id is
 * the global id (resolution keys on it via globalsData).
 */
export function globalToPseudoField(global: GlobalVariable): CollectionField {
  return {
    id: global.id,
    name: global.name,
    key: global.key,
    type: global.type,
    default: null,
    fillable: true,
    order: global.order,
    collection_id: GLOBALS_COLLECTION_ID,
    reference_collection_id: null,
    created_at: global.created_at,
    updated_at: global.updated_at,
    deleted_at: null,
    hidden: false,
    is_computed: false,
    data: global.data ?? {},
    is_published: global.is_published,
  };
}

/**
 * Build a flat `globalId -> value` map from global variables. This map is
 * merged into the collection/page item values consumed by field resolution so
 * global-source bindings resolve anywhere (global ids are unique UUIDs, so they
 * never collide with collection field ids). Shared by the builder canvas,
 * published SSR, and build-time injection so the keying stays consistent.
 */
export function buildGlobalsValueMap(globals: GlobalVariable[]): Record<string, string> {
  return Object.fromEntries(globals.map((g) => [g.id, g.value ?? '']));
}

/** Live metadata for a global variable, keyed by id (the pill's stable identifier). */
export interface GlobalFieldMeta {
  type: string;
  name: string;
}

/**
 * Build an `globalId -> { type, name }` map from global variables. Pills store
 * only the global id; renderers use this map to resolve the *current* type and
 * label at render time instead of trusting the snapshot baked into the pill, so
 * a global's type/name change is reflected everywhere without re-saving layers.
 */
export function buildGlobalsMetaMap(globals: GlobalVariable[]): Record<string, GlobalFieldMeta> {
  return Object.fromEntries(globals.map((g) => [g.id, { type: g.type, name: g.name }]));
}

/**
 * Merge a globals value map into a collection/page field-data map for field
 * resolution. Collection/page values win on collision (global ids are unique
 * UUIDs, so collisions never actually happen) — the precedence is fixed here so
 * the builder canvas and published SSR stay consistent.
 *
 * Allocation-conscious: this runs once per layer across the whole tree, so it
 * avoids copying the globals map when it doesn't have to.
 *  - No globals          → return the base untouched.
 *  - No collection/page  → return the *shared* globals reference (no copy).
 *    context (base empty)   On published pages collection values are pre-resolved
 *                           and stripped, so this is the case for nearly every
 *                           layer; returning the reference keeps it zero-alloc.
 *  - Both present        → allocate a merged map (only collection-context layers).
 */
export function mergeGlobalsIntoFieldData(
  base: Record<string, string> | undefined,
  globalsData: Record<string, string> | undefined
): Record<string, string> | undefined {
  if (!globalsData || Object.keys(globalsData).length === 0) return base;
  if (!base || Object.keys(base).length === 0) return globalsData;
  return { ...globalsData, ...base };
}

/** A group of fields with a source, label, optional detail (e.g. collection name), and optional layer ID */
export interface FieldGroup {
  fields: CollectionField[];
  label?: string;
  /** Optional right-aligned detail (e.g. collection name) shown as shortcut style */
  detail?: string;
  source?: FieldSourceType;
  /** ID of the collection layer these fields belong to */
  layerId?: string;
}

/** Parent collection layer info for field groups */
export interface ParentCollectionLayer {
  layerId: string;
  collectionId: string;
}

/** Configuration for building field groups */
export interface BuildFieldGroupsConfig {
  /** Parent collection layers ordered by closest first (immediate parent → ancestors) */
  parentCollectionLayers: ParentCollectionLayer[];
  /** Current page (for dynamic page collection) */
  page?: { is_dynamic?: boolean; settings?: { cms?: { collection_id?: string } } } | null;
  /** All collection fields keyed by collection ID */
  fieldsByCollectionId: Record<string, CollectionField[]>;
  /** All collections for looking up names */
  collections: { id: string; name: string }[];
  /** Multi-asset collection context (when inside a multi-asset nested collection) */
  multiAssetContext?: { sourceFieldId: string; source: FieldSourceType } | null;
  /** Site-wide global variables (always available regardless of layer context) */
  globals?: GlobalVariable[];
}

/**
 * Build field groups for multi-source field selection.
 * Returns groups for collection layer fields and/or page collection fields.
 */
export function buildFieldGroups(config: BuildFieldGroupsConfig): FieldGroup[] | undefined {
  const { parentCollectionLayers, page, fieldsByCollectionId, collections, multiAssetContext, globals } = config;
  const groups: FieldGroup[] = [];
  const addedCollectionIds = new Set<string>();

  // Add multi-asset virtual fields if inside a multi-asset collection context.
  // Virtual asset field values live in the per-iteration item data only
  // (never in pageCollectionItemData), so always use 'collection' source —
  // even when the parent multi-image field itself is page-bound.
  if (multiAssetContext) {
    groups.push({
      fields: buildMultiAssetVirtualFields(),
      label: 'File fields',
      source: 'collection',
    });
  }

  // Add collection fields in order (closest first)
  for (let i = 0; i < parentCollectionLayers.length; i++) {
    const { layerId, collectionId } = parentCollectionLayers[i];
    // Skip multi-asset virtual collection and duplicates
    if (collectionId === MULTI_ASSET_COLLECTION_ID || addedCollectionIds.has(collectionId)) {
      continue;
    }

    const collectionFields = fieldsByCollectionId[collectionId] || [];
    const collection = collections.find(c => c.id === collectionId);
    if (collectionFields.length > 0) {
      const isClosest = i === 0;
      groups.push({
        fields: collectionFields,
        label: collection?.name ?? 'Collection',
        detail: isClosest ? 'Collection fields' : 'Parent fields',
        source: 'collection',
        layerId,
      });
      addedCollectionIds.add(collectionId);
    }
  }

  // Add page collection fields if on a dynamic page
  // Always add even if same collection as layer - page data differs from collection layer data
  if (page?.is_dynamic && page?.settings?.cms?.collection_id) {
    const pageCollectionId = page.settings.cms.collection_id;
    const pageCollectionFields = fieldsByCollectionId[pageCollectionId] || [];
    const pageCollection = collections.find(c => c.id === pageCollectionId);
    if (pageCollectionFields.length > 0) {
      groups.push({
        fields: pageCollectionFields,
        label: pageCollection?.name ?? 'Collection',
        detail: 'Page fields',
        source: 'page',
      });
    }
  }

  // Site-wide global variables are always available, independent of layer
  // context. Type filtering downstream (filterFieldGroupsByType) restricts
  // which globals appear in each binding surface.
  if (globals && globals.length > 0) {
    groups.push({
      fields: globals.map(globalToPseudoField),
      label: 'Global variables',
      detail: 'Globals',
      source: 'global',
    });
  }

  return groups.length > 0 ? groups : undefined;
}

/** Field types that can be used as link targets */
export const LINK_FIELD_TYPES: CollectionFieldType[] = ['link', 'email', 'phone', 'image', 'audio', 'video', 'document'];

/** Field types that store media assets (image, audio, video) */
export const MEDIA_FIELD_TYPES: CollectionFieldType[] = ['image', 'audio', 'video'];

/** Field types that store asset IDs (media + documents) */
export const ASSET_FIELD_TYPES: CollectionFieldType[] = ['image', 'audio', 'video', 'document'];

/** Field types that can be bound to color design properties */
export const COLOR_FIELD_TYPES: CollectionFieldType[] = ['color'];

/** Field types that can be bound to a grid child's column/row span (number, or an option whose value resolves to a span) */
export const SPAN_FIELD_TYPES: CollectionFieldType[] = ['number', 'option'];

/** Field types that can be bound to image layers (image fields, or link/url fields holding an image URL) */
export const IMAGE_FIELD_TYPES: CollectionFieldType[] = ['image', 'link'];

/** Field types that can be bound to audio layers (audio fields) */
export const AUDIO_FIELD_TYPES: CollectionFieldType[] = ['audio'];

/** Field types that can be bound to video layers (video) */
export const VIDEO_FIELD_TYPES: CollectionFieldType[] = ['video'];

/** Field types that contain plain text values (for YouTube video IDs, etc.) */
export const VIDEO_ID_FIELD_TYPES: CollectionFieldType[] = ['text'];

/** Field types that can be bound to simple text content (excludes rich_text and media/asset types) */
export const SIMPLE_TEXT_FIELD_TYPES: CollectionFieldType[] = ['text', 'number', 'date', 'date_only', 'email', 'phone', 'option', 'count'];

/** Field types that can be bound to rich text content (excludes media/asset types) */
export const RICH_TEXT_FIELD_TYPES: CollectionFieldType[] = [...SIMPLE_TEXT_FIELD_TYPES, 'rich_text'];

/** Field types for richText layer CMS bindings (only rich_text) */
export const RICH_TEXT_ONLY_FIELD_TYPES: CollectionFieldType[] = ['rich_text'];

/** Field types that can be bound to link layers for downloads (document fields) */
export const DOCUMENT_FIELD_TYPES: CollectionFieldType[] = ['document'];

/** Check if a field type uses asset selector (image, audio, video, document) */
export function isAssetFieldType(fieldType: CollectionFieldType | undefined | null): boolean {
  return fieldType != null && ASSET_FIELD_TYPES.includes(fieldType);
}

/** Check if a field type is a media type (image, audio, video) */
export function isMediaFieldType(fieldType: CollectionFieldType | undefined | null): boolean {
  return fieldType != null && MEDIA_FIELD_TYPES.includes(fieldType);
}

/** Check if a field allows multiple assets */
export function isMultipleAssetField(field: CollectionField): boolean {
  return isAssetFieldType(field.type) && field.data?.multiple === true;
}

// -- Asset field category / label / validation helpers --

/** Map an asset field type to a single ASSET_CATEGORIES value */
export function getAssetCategoryForField(fieldType: CollectionFieldType): AssetCategory {
  switch (fieldType) {
    case 'image': return ASSET_CATEGORIES.IMAGES;
    case 'audio': return ASSET_CATEGORIES.AUDIO;
    case 'video': return ASSET_CATEGORIES.VIDEOS;
    default: return ASSET_CATEGORIES.DOCUMENTS;
  }
}

/** Get file-manager category filter (images include icons) */
export function getFileManagerCategory(fieldType: CollectionFieldType): AssetCategoryFilter {
  if (fieldType === 'image') return [ASSET_CATEGORIES.IMAGES, ASSET_CATEGORIES.ICONS];
  return getAssetCategoryForField(fieldType);
}

/** Validate that an asset matches the expected field type */
export function isValidAssetForField(asset: Asset, fieldType: CollectionFieldType): boolean {
  if (fieldType === 'image') {
    return !!(asset.mime_type && (isAssetOfType(asset.mime_type, ASSET_CATEGORIES.IMAGES) || isAssetOfType(asset.mime_type, ASSET_CATEGORIES.ICONS)));
  }
  const category = getAssetCategoryForField(fieldType);
  return !!(asset.mime_type && isAssetOfType(asset.mime_type, category));
}

/** Get human-readable label for asset field add buttons (e.g. "an image") */
export function getAssetFieldLabel(fieldType: CollectionFieldType): string {
  switch (fieldType) {
    case 'image': return 'an image';
    case 'audio': return 'an audio';
    case 'video': return 'a video';
    case 'document': return 'a document';
    default: return 'a file';
  }
}

/** Get short label for asset field types (e.g. "image") */
export function getAssetFieldTypeLabel(fieldType: CollectionFieldType): string {
  switch (fieldType) {
    case 'image': return 'image';
    case 'audio': return 'audio';
    case 'video': return 'video';
    case 'document': return 'document';
    default: return 'file';
  }
}

// =============================================================================
// Multi-Asset Virtual Fields
// =============================================================================

/** Virtual collection ID marker for multi-asset collections */
export const MULTI_ASSET_COLLECTION_ID = '__multi_asset__';

/**
 * Whether a collection binding points to a real, selected source.
 * Field-sourced bindings (reference/multi-asset/inverse) require a `source_field_id`,
 * so an unbound multi-asset placeholder (virtual `id`, no field chosen yet) is not
 * considered selected. Direct collections just require a non-empty `id`.
 */
export function hasBoundCollectionSource(collectionVariable?: CollectionVariable | null): boolean {
  if (!collectionVariable) return false;
  if (collectionVariable.source_field_type) return !!collectionVariable.source_field_id;
  return !!collectionVariable.id;
}

/** Virtual field IDs for multi-asset collections (prefixed to avoid collision) */
export const MULTI_ASSET_VIRTUAL_FIELDS = {
  FILENAME: '__asset_filename',
  URL: '__asset_url',
  FILE_SIZE: '__asset_file_size',
  MIME_TYPE: '__asset_mime_type',
  WIDTH: '__asset_width',
  HEIGHT: '__asset_height',
} as const;

/** Build virtual CollectionField[] for multi-asset context */
export function buildMultiAssetVirtualFields(): CollectionField[] {
  const baseField = {
    collection_id: '__virtual__',
    order: 0,
    hidden: false,
    is_computed: false,
    is_published: true,
    created_at: '',
    updated_at: '',
    deleted_at: null,
  };

  return [
    { ...baseField, id: MULTI_ASSET_VIRTUAL_FIELDS.URL, name: 'File URL', type: 'image' as CollectionFieldType, key: null, default: null, reference_collection_id: null, data: {}, fillable: false },
    { ...baseField, id: MULTI_ASSET_VIRTUAL_FIELDS.FILENAME, name: 'File name', type: 'text' as CollectionFieldType, key: null, default: null, reference_collection_id: null, data: {}, fillable: false },
    { ...baseField, id: MULTI_ASSET_VIRTUAL_FIELDS.FILE_SIZE, name: 'File size', type: 'text' as CollectionFieldType, key: null, default: null, reference_collection_id: null, data: {}, fillable: false },
    { ...baseField, id: MULTI_ASSET_VIRTUAL_FIELDS.MIME_TYPE, name: 'MIME type', type: 'text' as CollectionFieldType, key: null, default: null, reference_collection_id: null, data: {}, fillable: false },
    { ...baseField, id: MULTI_ASSET_VIRTUAL_FIELDS.WIDTH, name: 'Width', type: 'text' as CollectionFieldType, key: null, default: null, reference_collection_id: null, data: {}, fillable: false },
    { ...baseField, id: MULTI_ASSET_VIRTUAL_FIELDS.HEIGHT, name: 'Height', type: 'text' as CollectionFieldType, key: null, default: null, reference_collection_id: null, data: {}, fillable: false },
  ];
}

/** Check if a field ID is a virtual asset field */
export function isVirtualAssetField(fieldId: string): boolean {
  return fieldId.startsWith('__asset_');
}

/**
 * Checks recursively whether a reference field has at least one sub-field
 * matching the allowed types (directly or via nested references).
 */
function referenceHasMatchingSubFields(
  field: CollectionField,
  allowedTypes: CollectionFieldType[],
  allFields: Record<string, CollectionField[]>,
  visited: Set<string> = new Set(),
): boolean {
  if (!field.reference_collection_id) return false;
  if (visited.has(field.reference_collection_id)) return false;
  visited.add(field.reference_collection_id);

  const subFields = allFields[field.reference_collection_id] || [];
  return subFields.some(f => {
    if (f.type === 'multi_reference') return false;
    if (allowedTypes.includes(f.type as CollectionFieldType)) return true;
    if (f.type === 'reference') return referenceHasMatchingSubFields(f, allowedTypes, allFields, visited);
    return false;
  });
}

/**
 * Filter field groups to only include fields of specified types.
 * Returns empty array if no matching fields exist.
 * - When options.excludeMultipleAsset is true, also excludes fields with multiple assets.
 * - When options.allFields is provided, reference fields are only kept if their referenced
 *   collection contains at least one field matching the allowed types (checked recursively).
 */
export function filterFieldGroupsByType(
  fieldGroups: FieldGroup[] | undefined,
  allowedTypes: CollectionFieldType[],
  options?: { excludeMultipleAsset?: boolean; allFields?: Record<string, CollectionField[]> }
): FieldGroup[] {
  if (!fieldGroups || fieldGroups.length === 0) return [];

  return fieldGroups
    .map(group => {
      const fields = group.fields.filter(field => {
        if (field.type === 'reference' && field.reference_collection_id) {
          if (options?.allFields) {
            return referenceHasMatchingSubFields(field, allowedTypes, options.allFields);
          }
          return true;
        }
        if (!allowedTypes.includes(field.type)) return false;
        if (options?.excludeMultipleAsset && isMultipleAssetField(field)) return false;
        return true;
      });
      // References always appear after regular fields
      fields.sort((a, b) => {
        const aIsRef = a.type === 'reference' ? 1 : 0;
        const bIsRef = b.type === 'reference' ? 1 : 0;
        return aIsRef - bIsRef;
      });
      return { ...group, fields };
    })
    .filter(group => group.fields.length > 0);
}

/**
 * Flatten field groups into a single array of fields.
 */
export function flattenFieldGroups(fieldGroups: FieldGroup[] | undefined): CollectionField[] {
  return fieldGroups?.flatMap(g => g.fields) || [];
}

/** Prefix for reference-field-based collection item resolution (page source) */
export const REF_PAGE_PREFIX = 'ref-page:';
/** Prefix for reference-field-based collection item resolution (collection source) */
export const REF_COLLECTION_PREFIX = 'ref-collection:';

/** A resolved option for a reference field pointing to a specific CMS page collection. */
export interface ReferenceItemOption {
  value: string;
  label: string;
}

/**
 * Build select options for reference fields that point to a given target collection.
 * Used in link settings dropdowns to offer "Category - Reference field" style options.
 */
export function buildReferenceItemOptions(
  isDynamicPage: boolean,
  targetPageCollectionId: string | null,
  fieldGroups: FieldGroup[] | undefined
): ReferenceItemOption[] {
  if (!isDynamicPage || !targetPageCollectionId || !fieldGroups) return [];
  const options: ReferenceItemOption[] = [];
  for (const group of fieldGroups) {
    const prefix = group.source === 'page' ? REF_PAGE_PREFIX : REF_COLLECTION_PREFIX;
    for (const field of group.fields) {
      if (field.type === 'reference' && field.reference_collection_id === targetPageCollectionId) {
        options.push({
          value: `${prefix}${field.id}`,
          label: `${field.name} - Reference field`,
        });
      }
    }
  }
  return options;
}

/**
 * Check if any fields match a predicate across all groups.
 */
export function hasFieldsMatching(
  fieldGroups: FieldGroup[] | undefined,
  predicate: (field: CollectionField) => boolean
): boolean {
  return fieldGroups?.some(g => g.fields.some(predicate)) ?? false;
}

// =============================================================================
// Field Selection Value Encoding/Parsing (for Select components with layerId)
// =============================================================================

/** Encoded field selection info */
export interface FieldSelectionInfo {
  fieldId: string;
  source?: FieldSourceType;
  layerId?: string;
}

/**
 * Encode field selection info into a single string value for Select components.
 * Format: "source:layerId:fieldId" for collection sources, "page::fieldId" for page sources
 */
export function encodeFieldSelection(fieldId: string, source?: FieldSourceType, layerId?: string): string {
  if (source === 'page') {
    return `page::${fieldId}`;
  }
  if (source === 'collection' && layerId) {
    return `collection:${layerId}:${fieldId}`;
  }
  // Legacy format: just field ID (for backwards compatibility)
  return fieldId;
}

/**
 * Parse encoded field selection value back into its components.
 */
export function parseFieldSelection(value: string): FieldSelectionInfo {
  const parts = value.split(':');
  if (parts.length >= 3 && (parts[0] === 'page' || parts[0] === 'collection')) {
    return {
      source: parts[0] as FieldSourceType,
      layerId: parts[1] || undefined,
      fieldId: parts.slice(2).join(':'), // Handle field IDs with colons
    };
  }
  // Legacy format: just field ID
  return { fieldId: value };
}

/**
 * Get current field selection value from field groups by field ID.
 * Returns the encoded value if the field is found in the groups.
 */
export function getEncodedFieldValue(fieldId: string | null | undefined, fieldGroups: FieldGroup[] | undefined): string {
  if (!fieldId || !fieldGroups) return '';
  for (const group of fieldGroups) {
    const field = group.fields.find(f => f.id === fieldId);
    if (field) {
      return encodeFieldSelection(fieldId, group.source, group.layerId);
    }
  }
  return fieldId; // Fallback to just field ID
}

/**
 * Resolve a selected field plus its relationship path (both field IDs) into a
 * `Field` / `Reference.Field` / `Globals.Name` token name, as used by `{{...}}`
 * placeholders. Returns null when any hop in the path can't be resolved.
 */
export function buildFieldTokenPath(
  fieldId: string,
  relationshipPath: string[],
  rootFields: CollectionField[],
  fieldsByCollectionId: Record<string, CollectionField[]>,
): string | null {
  let currentField: CollectionField | undefined = rootFields.find(field => field.id === fieldId);
  if (!currentField) return null;
  if (currentField.collection_id === GLOBALS_COLLECTION_ID) {
    return `${GLOBALS_TOKEN_PREFIX}.${currentField.name}`;
  }

  const names = [currentField.name];
  for (const relationshipFieldId of relationshipPath) {
    const referencedCollectionId: string | null = currentField.reference_collection_id;
    if (!referencedCollectionId) return null;
    const nextField: CollectionField | undefined = (fieldsByCollectionId[referencedCollectionId] || [])
      .find(field => field.id === relationshipFieldId);
    if (!nextField) return null;
    names.push(nextField.name);
    currentField = nextField;
  }

  return names.join('.');
}

/**
 * Build field groups for a specific layer by resolving its parent collection context.
 * Encapsulates the repeated pattern of finding parent collections, extracting
 * multi-asset context, and calling buildFieldGroups.
 */
export function buildFieldGroupsForLayer(
  layerId: string,
  layers: Layer[],
  page: BuildFieldGroupsConfig['page'],
  fieldsByCollectionId: Record<string, CollectionField[]>,
  collections: { id: string; name: string }[],
  globals?: GlobalVariable[],
  // Only design-binding pickers (e.g. grid span) resolve per item today — see the
  // per-item re-resolve loop in LayerRenderer.tsx. Content/text pickers resolve the
  // layer's own bindings once, before that loop, so offering a layer's own collection
  // there would list a field that silently renders the same stale value for every
  // repeated item. Keep this opt-in per call site until content bindings get the same
  // per-item treatment.
  includeOwnCollection = false,
): FieldGroup[] | undefined {
  const parents = findAllParentCollectionLayers(layers, layerId);
  const parentCollection = parents[0] || null;
  const collectionVariable = parentCollection ? getCollectionVariable(parentCollection) : null;
  const isMultiAssetParent = collectionVariable?.source_field_type === 'multi_asset';
  const multiAssetContext = isMultiAssetParent && collectionVariable.source_field_id
    ? {
      sourceFieldId: collectionVariable.source_field_id,
      source: (collectionVariable.source_field_source || 'collection') as FieldSourceType,
    }
    : null;
  const parentCollectionLayers = parents
    .map(layer => ({ layerId: layer.id, collectionId: getCollectionVariable(layer)?.id }))
    .filter((item): item is ParentCollectionLayer => !!item.collectionId);

  // A layer bound to its own collection (e.g. a collection list rendered directly as a
  // grid child, so each repeated item IS the grid item) has no ancestor collection layer —
  // only strict ancestors are considered above. Include its own binding as the innermost
  // scope so fields of that collection are offered for design bindings on the same layer
  // (e.g. binding grid span to a number field of the collection the layer itself repeats).
  if (includeOwnCollection) {
    const selfLayer = findLayerById(layers, layerId);
    const selfCollectionId = selfLayer ? getCollectionVariable(selfLayer)?.id : undefined;
    if (selfCollectionId) {
      parentCollectionLayers.unshift({ layerId, collectionId: selfCollectionId });
    }
  }

  return buildFieldGroups({
    parentCollectionLayers,
    page,
    fieldsByCollectionId,
    collections,
    multiAssetContext,
    globals,
  });
}
