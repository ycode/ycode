/**
 * Form Notification Service
 *
 * Resolves where a form submission's notification email goes from the stored
 * form layer, never from the request.
 */

import { getAllComponents } from '@/lib/repositories/componentRepository';
import {
  getAllPageLayerTrees,
  getDraftLayers,
  getPublishedLayers,
} from '@/lib/repositories/pageLayersRepository';
import { findFormEmailNotification, type FormEmailNotification } from '@/lib/form-notification-utils';
import { isValidUUID } from '@/lib/utils';
import type { Layer } from '@/types';

export interface FormNotificationLookup {
  /** Form id the submission was stored under */
  formId: string;
  /** Page the form was submitted from; narrows the search to its layers */
  pageId?: string;
  /** Rendered id of the submitted form layer */
  layerId?: string;
  /** Search published (true) or draft (false) layers */
  isPublished: boolean;
}

async function getPageLayerTrees(
  pageId: string | undefined,
  isPublished: boolean,
  tenantId?: string,
): Promise<Layer[][]> {
  if (pageId && isValidUUID(pageId)) {
    const pageLayers = isPublished
      ? await getPublishedLayers(pageId, tenantId)
      : await getDraftLayers(pageId, tenantId);
    if (pageLayers) return [pageLayers.layers || []];
  }
  return getAllPageLayerTrees(isPublished, tenantId);
}

/**
 * Get the email notification configured on the form that received a
 * submission, searching the page's layers and every component.
 */
export async function getFormEmailNotification(
  lookup: FormNotificationLookup,
  tenantId?: string,
): Promise<FormEmailNotification | null> {
  const [pageTrees, components] = await Promise.all([
    getPageLayerTrees(lookup.pageId, lookup.isPublished, tenantId),
    getAllComponents(lookup.isPublished, tenantId),
  ]);

  return findFormEmailNotification(pageTrees, components, lookup.formId, lookup.layerId);
}
