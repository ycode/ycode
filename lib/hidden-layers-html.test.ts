import { test } from 'node:test';
import assert from 'node:assert/strict';

// page-fetcher pulls in `server-only` modules; neutralize for the test runner.
import Module from 'module';
const origLoad = (Module as unknown as { _load: (...args: unknown[]) => unknown })._load;
(Module as unknown as { _load: (...args: unknown[]) => unknown })._load = function (request: unknown, ...rest: unknown[]) {
  if (request === 'server-only') return {};
  return origLoad.call(this, request, ...rest);
};

import { applyHiddenLayers } from '@/lib/animation-utils';
import { remapLayerIdsForCollectionItem } from '@/lib/collection-utils';
import { layerToHtml } from '@/lib/page-fetcher';

import type { Layer } from '@/types';

const layer = (id: string, extra: Partial<Layer> = {}): Layer => ({ id, name: 'div', classes: '', ...extra }) as Layer;

const revealOnHover = (target: string) => ({
  interactions: [{
    id: 'i', trigger: 'hover', timeline: { breakpoints: ['desktop'] },
    tweens: [{ id: 't', layer_id: target, from: {}, to: { display: 'visible' } }],
  }],
}) as unknown as Partial<Layer>;

test('HTML rendering leaves hidden layers out and collapses the revealable ones', () => {
  const card = layer('card', {
    ...revealOnHover('overlay'),
    children: [
      layer('overlay', { settings: { hidden: true, customAttributes: { 'data-x': '1' } } }),
      layer('code', { settings: { hidden: true, keepInHtml: true } }),
      layer('gone', { settings: { hidden: true }, children: [layer('inside')] }),
      layer('shown'),
    ],
  });
  // Same order as items added by "Load more": ids are suffixed first
  const html = applyHiddenLayers([remapLayerIdsForCollectionItem(card, '-fc-1')]).map((l) => layerToHtml(l)).join('');
  assert.match(html, /data-layer-id="overlay-fc-1"[^>]*data-gsap-hidden=""/);
  assert.match(html, /data-layer-id="overlay-fc-1"[^>]*data-x="1"/);
  assert.match(html, /data-layer-id="code-fc-1"[^>]*data-gsap-hidden=""/);
  assert.match(html, /data-layer-id="shown-fc-1"/);
  assert.doesNotMatch(html, /gone-fc-1|inside-fc-1/);
  assert.equal(html.match(/data-gsap-hidden/g)?.length, 2);
});
