import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateInitialAnimationCSS, omitUnrenderedHiddenLayers } from '@/lib/animation-utils';

import type { Layer } from '@/types';

const layer = (id: string, extra: Partial<Layer> = {}): Layer => ({ id, name: 'div', classes: '', ...extra }) as Layer;

/** Ids left after dropping hidden layers the way PageRenderer does. */
function remainingIds(layers: Layer[]): string[] {
  const { hiddenLayerInfo } = generateInitialAnimationCSS(layers);
  const collect = (list: Layer[]): string[] => list.flatMap((l) => [l.id, ...collect(l.children || [])]);
  return collect(omitUnrenderedHiddenLayers(layers, new Set(hiddenLayerInfo.map((info) => info.layerId))));
}

test('drops hidden layers with everything inside them, at any depth', () => {
  const layers = [
    layer('a', { children: [layer('b', { settings: { hidden: true }, children: [layer('c')] }), layer('d')] }),
    layer('e', { settings: { hidden: true } }),
  ];
  assert.deepEqual(remainingIds(layers), ['a', 'd']);
});

test('keeps hidden layers that stay in the HTML', () => {
  const button = layer('button', {
    interactions: [{
      id: 'i', trigger: 'click', timeline: { breakpoints: ['desktop'] },
      tweens: [{ id: 't', layer_id: 'menu', from: {}, to: { display: 'visible' } }],
    }],
  } as unknown as Partial<Layer>);
  const layers = [
    button,
    layer('menu', { settings: { hidden: true }, children: [layer('item')] }),
    layer('code', { settings: { hidden: true, keepInHtml: true } }),
    layer('gone', { settings: { hidden: true } }),
  ];
  assert.deepEqual(remainingIds(layers), ['button', 'menu', 'item', 'code']);
});

test('does not change the layers it is given', () => {
  const layers = [layer('a', { children: [layer('b', { settings: { hidden: true } })] })];
  remainingIds(layers);
  assert.equal(layers[0].children?.length, 1);
});

test('keeps a hidden collection list whose items reveal themselves', () => {
  const item = layer('list-item-1', {
    settings: { hidden: true },
    interactions: [{
      id: 'i', trigger: 'load', timeline: { breakpoints: ['desktop'] },
      tweens: [{ id: 't', layer_id: 'list-item-1', from: {}, to: { display: 'visible' } }],
    }],
  } as unknown as Partial<Layer>);
  const fragment = layer('list-fragment', { name: '_fragment', settings: { hidden: true }, children: [item] });
  assert.deepEqual(remainingIds([fragment]), ['list-fragment', 'list-item-1']);
});
