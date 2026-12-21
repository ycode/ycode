import { test } from 'node:test';
import assert from 'node:assert/strict';

// resolve-cms-variables pulls in `server-only` modules; neutralize for the test runner.
import Module from 'module';
const origLoad = (Module as unknown as { _load: (...args: unknown[]) => unknown })._load;
(Module as unknown as { _load: (...args: unknown[]) => unknown })._load = function (request: unknown, ...rest: unknown[]) {
  if (request === 'server-only') return {};
  return origLoad.call(this, request, ...rest);
};

import { hasGlobalInlineVariable, resolveMetaText, toMetaText, type InlineGlobals } from '@/lib/inline-variables';
import { globalVariableCodeValue, hasGlobalPlaceholder, resolveCustomCodePlaceholders } from '@/lib/resolve-cms-variables';
import { buildFieldTokenPath, globalToPseudoField } from '@/lib/collection-field-utils';

import type { CollectionField, CollectionItemWithValues, GlobalVariable } from '@/types';

const tag = (data: Record<string, unknown>) =>
  `<ycode-inline-variable>${JSON.stringify({ type: 'field', data })}</ycode-inline-variable>`;
const globalTag = (id: string, fieldType = 'number') =>
  tag({ field_id: id, field_type: fieldType, relationships: [], source: 'global', global_id: id });
const pageTag = (id: string) => tag({ field_id: id, field_type: 'text', relationships: [], source: 'page' });

const richText = JSON.stringify({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Fast support' }] }] });

const globalVariable = (id: string, name: string, type: GlobalVariable['type'], value: string): GlobalVariable => ({
  id, name, key: name.toLowerCase(), type, value, data: {}, order: 0,
  is_published: true, created_at: '', updated_at: '',
} as unknown as GlobalVariable);

const globals: InlineGlobals = {
  data: { g1: '29', g2: richText },
  meta: { g1: { type: 'number' }, g2: { type: 'rich_text' } },
  timezone: 'UTC',
};

const item = { id: 'item-1', values: { f1: 'Blue shirt' } } as unknown as CollectionItemWithValues;
const fields = [{ id: 'f1', name: 'Name', type: 'text' }] as unknown as CollectionField[];

test('detects global tags in SEO text', () => {
  assert.equal(hasGlobalInlineVariable(`From ${globalTag('g1')}`), true);
  assert.equal(hasGlobalInlineVariable(`About ${pageTag('f1')}`), false);
  assert.equal(hasGlobalInlineVariable('Plain title'), false);
});

test('resolves global tags in SEO text on a static page', () => {
  assert.equal(resolveMetaText(`Plans from $${globalTag('g1')}`, null, globals), 'Plans from $29');
  assert.equal(resolveMetaText(`${globalTag('g2', 'rich_text')} included`, null, globals), 'Fast support included');
});

test('resolves globals and page fields together on a dynamic page', () => {
  const text = `${pageTag('f1')} from $${globalTag('g1')}`;
  assert.equal(resolveMetaText(text, item, globals), 'Blue shirt from $29');
});

test('drops tags that cannot be resolved', () => {
  assert.equal(resolveMetaText(`Price ${globalTag('deleted')}`, null, globals), 'Price ');
  assert.equal(resolveMetaText(`About ${pageTag('f1')}`, null, null), 'About ');
  assert.equal(resolveMetaText('Plain title', null, null), 'Plain title');
});

test('flattens SEO translations stored as Tiptap JSON', () => {
  const variable = { type: 'field', data: { field_id: 'g1', field_type: 'number', relationships: [], source: 'global', global_id: 'g1' } };
  const doc = JSON.stringify({
    type: 'doc',
    content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Dès ' }, { type: 'dynamicVariable', attrs: { variable } }, { type: 'text', text: ' €' }] }],
  });

  const text = toMetaText(doc);
  assert.equal(text, `Dès ${globalTag('g1')} €`);
  assert.equal(hasGlobalInlineVariable(text), true);
  assert.equal(resolveMetaText(text!, null, globals), 'Dès 29 €');
  assert.equal(toMetaText('Plain title'), 'Plain title');
  assert.equal(toMetaText(undefined), undefined);
});

test('formats global values for custom code', () => {
  assert.equal(globalVariableCodeValue({ type: 'number', value: '29' }), '29');
  assert.equal(globalVariableCodeValue({ type: 'rich_text', value: richText }), 'Fast support');
  assert.equal(globalVariableCodeValue({ type: 'link', value: '{"type":"url","url":"https://example.com"}' }), 'https://example.com');
  assert.equal(globalVariableCodeValue({ type: 'link', value: '{"type":"page","page":{"id":"p1"}}' }), '');
  assert.equal(globalVariableCodeValue({ type: 'date', value: '2026-12-18T00:00:00.000Z' }), '2026-12-18T00:00:00.000Z');
});

test('resolves {{Globals.Name}} in custom code without a collection item', async () => {
  const code = '<script type="application/ld+json">{"price":"{{Globals.Price}}","note":"{{ Globals.Price }}"}</script>';
  const resolved = await resolveCustomCodePlaceholders(code, null, [], true, {
    globals: [globalVariable('g1', 'Price', 'number', '29')],
  });
  assert.equal(resolved, '<script type="application/ld+json">{"price":"29","note":"29"}</script>');
});

test('leaves unknown globals and plain {{...}} untouched on static pages', async () => {
  const code = '{{Globals.Missing}} {{count}} {{Price}}';
  const resolved = await resolveCustomCodePlaceholders(code, null, [], true, {
    globals: [globalVariable('g1', 'Price', 'number', '29')],
  });
  assert.equal(resolved, code);
});

test('resolves globals next to CMS fields on dynamic pages', async () => {
  const resolved = await resolveCustomCodePlaceholders('{{Name}} — {{Globals.Price}}', item, fields, true, {
    globals: [globalVariable('g1', 'Price', 'number', '29')],
  });
  assert.equal(resolved, 'Blue shirt — 29');
});

test('detects global placeholders', () => {
  assert.equal(hasGlobalPlaceholder('{{ Globals.Price }}'), true);
  assert.equal(hasGlobalPlaceholder('{{Price}}'), false);
});

test('builds the Globals.Name token for a global picked in the code editor', () => {
  const pseudoField = globalToPseudoField(globalVariable('g1', 'Starter price', 'number', '29'));
  assert.equal(buildFieldTokenPath('g1', [], [pseudoField], {}), 'Globals.Starter price');
});
