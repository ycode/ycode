/**
 * Form email notification helpers.
 *
 * Notification settings (`settings.form.email_notification`) live on the form
 * layer and are resolved on the server from the stored layers, so they never
 * have to reach the browser.
 */

import { getComponentVariantLayers } from '@/lib/component-variant-utils';
import type { Component, Layer, LayerSettings } from '@/types';

/** Form id stored with submissions from forms without an element id. */
export const UNNAMED_FORM_ID = 'unnamed-form';

/** Email notification resolved for a form submission. */
export interface FormEmailNotification {
  to: string;
  subject?: string;
}

/** Form id a form layer submits under (its element id, or the unnamed fallback). */
export function getFormSubmissionId(elementId?: string | null): string {
  return elementId || UNNAMED_FORM_ID;
}

function isFormLayer(layer: Layer): boolean {
  return layer.name === 'form' || layer.settings?.tag === 'form';
}

/**
 * Whether a rendered layer id refers to a stored layer. Component instances
 * render their children as `${instanceLayerId}-${layerId}` (nested instances
 * add more prefixes).
 */
function matchesRenderedId(renderedId: string, layerId: string): boolean {
  return renderedId === layerId || renderedId.endsWith(`-${layerId}`);
}

function findLayer(layers: Layer[], predicate: (layer: Layer) => boolean): Layer | null {
  for (const layer of layers) {
    if (predicate(layer)) return layer;
    if (layer.children) {
      const found = findLayer(layer.children, predicate);
      if (found) return found;
    }
  }
  return null;
}

/** The enabled notification of a form layer, or null when off or incomplete. */
export function getFormLayerEmailNotification(layer: Layer): FormEmailNotification | null {
  const notification = layer.settings?.form?.email_notification;
  const to = notification?.to?.trim();
  if (!notification?.enabled || !to) return null;

  const subject = notification.subject?.trim();
  return subject ? { to, subject } : { to };
}

/** The form layer a component instance renders as when the component root is a form. */
function findInstanceRootForm(instance: Layer, components: Component[]): Layer | null {
  const component = components.find(c => c.id === instance.componentId);
  if (!component) return null;
  return getComponentVariantLayers(component, instance.componentVariantId).find(isFormLayer) ?? null;
}

/**
 * Find the email notification of the form that received a submission.
 *
 * The rendered form layer id (`layerId`) identifies the form when it is
 * given, including forms inside component instances whose element id comes
 * from a component variable. Otherwise the first form submitting under
 * `formId` with notifications enabled is used. Page layers are searched
 * before component layers.
 */
export function findFormEmailNotification(
  pageTrees: Layer[][],
  components: Component[],
  formId: string,
  layerId?: string,
): FormEmailNotification | null {
  const trees = [
    ...pageTrees,
    ...components.flatMap(component => (
      component.variants?.length
        ? component.variants.map(variant => variant.layers ?? [])
        : [component.layers ?? []]
    )),
  ];

  if (layerId) {
    for (const layers of trees) {
      const match = findLayer(layers, layer => (
        matchesRenderedId(layerId, layer.id) && (isFormLayer(layer) || !!layer.componentId)
      ));
      if (!match) continue;

      const form = isFormLayer(match) ? match : findInstanceRootForm(match, components);
      if (form) return getFormLayerEmailNotification(form);
    }
  }

  for (const layers of trees) {
    const form = findLayer(layers, layer => (
      isFormLayer(layer)
      && getFormSubmissionId(layer.settings?.id) === formId
      && getFormLayerEmailNotification(layer) !== null
    ));
    if (form) return getFormLayerEmailNotification(form);
  }

  return null;
}

/** Layer settings without the form's email notification (left as-is when absent). */
function omitEmailNotification(settings: LayerSettings): LayerSettings {
  if (!settings.form?.email_notification) return settings;
  const { email_notification: _omitted, ...form } = settings.form;
  return { ...settings, form };
}

/** Copy of a single layer without its form email notification (children untouched). */
export function omitLayerFormEmailNotification<T extends Pick<Layer, 'settings'>>(layer: T): T {
  if (!layer.settings?.form?.email_notification) return layer;
  return { ...layer, settings: omitEmailNotification(layer.settings) };
}

/** Copy of a layer tree without form email notifications. */
export function omitFormEmailNotifications(layers: Layer[]): Layer[] {
  return layers.map(layer => {
    const stripped = omitLayerFormEmailNotification(layer);
    return stripped.children
      ? { ...stripped, children: omitFormEmailNotifications(stripped.children) }
      : stripped;
  });
}

/** Copy of fetched page data (page layers and components) without form email notifications. */
export function omitPageDataFormEmailNotifications<
  T extends { pageLayers: { layers: Layer[] }; components: Component[] },
>(pageData: T): T {
  return {
    ...pageData,
    pageLayers: {
      ...pageData.pageLayers,
      layers: omitFormEmailNotifications(pageData.pageLayers.layers || []),
    },
    components: (pageData.components || []).map(omitComponentFormEmailNotifications),
  };
}

/** Copy of a component (layers and every variant) without form email notifications. */
export function omitComponentFormEmailNotifications(component: Component): Component {
  return {
    ...component,
    layers: component.layers && omitFormEmailNotifications(component.layers),
    variants: component.variants?.map(variant => ({
      ...variant,
      layers: variant.layers && omitFormEmailNotifications(variant.layers),
    })),
  };
}
