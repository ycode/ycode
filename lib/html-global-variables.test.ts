import { test } from 'node:test';
import assert from 'node:assert/strict';

// page-fetcher pulls in `server-only` modules; neutralize for the test runner.
import Module from 'module';
const origLoad = (Module as unknown as { _load: (...args: unknown[]) => unknown })._load;
(Module as unknown as { _load: (...args: unknown[]) => unknown })._load = function (request: unknown, ...rest: unknown[]) {
  if (request === 'server-only') return {};
  return origLoad.call(this, request, ...rest);
};

import { layerToHtml, resolveGlobalVariablesInLayers, type HtmlGlobals } from '@/lib/page-fetcher';

import type { Layer } from '@/types';

const pill = (source: 'global' | 'collection', id: string, format?: string) => ({
  type: 'dynamicVariable',
  attrs: {
    label: 'Price',
    variable: { type: 'field', data: { field_id: id, field_type: 'number', relationships: [], source, ...(format ? { format } : {}) } },
  },
});

const textLayer = (id: string, ...content: Record<string, unknown>[]): Layer => ({
  id,
  name: 'text',
  classes: '',
  variables: { text: { id: 'var-1', type: 'dynamic_rich_text', data: { content: { type: 'doc', content: [{ type: 'paragraph', content }] } } } },
} as unknown as Layer);

const globals: HtmlGlobals = {
  data: { g1: '29' },
  meta: { g1: { type: 'number', name: 'Price' } },
  timezone: 'UTC',
};

test('resolves global pills in nested layers to their value', () => {
  const layers = [{ id: 'wrap', name: 'div', classes: '', children: [textLayer('t1', { type: 'text', text: 'From $' }, pill('global', 'g1'))] }] as unknown as Layer[];
  const [wrap] = resolveGlobalVariablesInLayers(layers, globals);

  assert.match(layerToHtml(wrap), /From \$29/);
  assert.equal((wrap.children![0].variables?.text as { id?: string }).id, 'var-1');
});

test('applies the global number format', () => {
  const [layer] = resolveGlobalVariablesInLayers([textLayer('t1', pill('global', 'g1', 'number-decimal'))], globals);

  assert.match(layerToHtml(layer), /29\.00/);
});

test('leaves layers without global pills untouched', () => {
  const layer = textLayer('t1', { type: 'text', text: 'Plain' });
  const collectionLayer = textLayer('t2', pill('collection', 'f1'));
  const [first, second] = resolveGlobalVariablesInLayers([layer, collectionLayer], globals);

  assert.equal(first, layer);
  assert.equal(second, collectionLayer);
});
