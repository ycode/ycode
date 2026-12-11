import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  UNNAMED_FORM_ID,
  findFormEmailNotification,
  getFormSubmissionId,
  omitFormEmailNotifications,
  omitPageDataFormEmailNotifications,
} from '@/lib/form-notification-utils';
import type { Component, FormSettings, Layer } from '@/types';

function formLayer(id: string, elementId: string | undefined, form: FormSettings, children: Layer[] = []): Layer {
  return {
    id,
    name: 'form',
    classes: '',
    settings: { ...(elementId ? { id: elementId } : {}), form },
    children,
  } as Layer;
}

function div(id: string, children: Layer[] = [], extra: Partial<Layer> = {}): Layer {
  return { id, name: 'div', classes: '', children, ...extra } as Layer;
}

function component(id: string, layers: Layer[]): Component {
  return {
    id,
    name: id,
    layers,
    variants: [{ id: `${id}-default`, name: 'Default', layers }],
    is_published: true,
  } as Component;
}

const notify = (to: string, subject?: string): FormSettings => ({
  email_notification: { enabled: true, to, ...(subject ? { subject } : {}) },
});

test('getFormSubmissionId falls back to the unnamed form id', () => {
  assert.equal(getFormSubmissionId('contact'), 'contact');
  assert.equal(getFormSubmissionId(''), UNNAMED_FORM_ID);
  assert.equal(getFormSubmissionId(undefined), UNNAMED_FORM_ID);
});

test('finds the notification of a nested page form by form id', () => {
  const page = [div('wrap', [formLayer('f1', 'contact', notify(' owner@site.com ', ' Hello '))])];
  assert.deepEqual(
    findFormEmailNotification([page], [], 'contact'),
    { to: 'owner@site.com', subject: 'Hello' },
  );
});

test('ignores disabled or recipient-less notifications', () => {
  const page = [
    formLayer('f1', 'contact', { email_notification: { enabled: false, to: 'a@site.com' } }),
    formLayer('f2', 'contact', { email_notification: { enabled: true, to: '  ' } }),
  ];
  assert.equal(findFormEmailNotification([page], [], 'contact'), null);
});

test('returns null for an unknown form id', () => {
  const page = [formLayer('f1', 'contact', notify('a@site.com'))];
  assert.equal(findFormEmailNotification([page], [], 'other'), null);
});

test('matches forms without an element id under the unnamed form id', () => {
  const page = [formLayer('f1', undefined, notify('a@site.com'))];
  assert.deepEqual(findFormEmailNotification([page], [], UNNAMED_FORM_ID), { to: 'a@site.com' });
});

test('the submitted layer id wins over another form with the same form id', () => {
  const page = [
    formLayer('f1', 'contact', notify('first@site.com')),
    formLayer('f2', 'contact', notify('second@site.com')),
  ];
  assert.deepEqual(findFormEmailNotification([page], [], 'contact', 'f2'), { to: 'second@site.com' });
});

test('a matched form with notifications off sends nothing', () => {
  const page = [
    formLayer('f1', 'contact', notify('first@site.com')),
    formLayer('f2', 'contact', {}),
  ];
  assert.equal(findFormEmailNotification([page], [], 'contact', 'f2'), null);
});

test('resolves a form inside a component instance from its rendered id', () => {
  const page = [div('inst', [], { componentId: 'cmp' })];
  const cmp = component('cmp', [div('root', [formLayer('cf', 'base-id', notify('cmp@site.com'))])]);
  // The element id came from a component variable, so only the layer id identifies it
  assert.deepEqual(
    findFormEmailNotification([page], [cmp], 'per-instance-id', 'inst-cf'),
    { to: 'cmp@site.com' },
  );
});

test('resolves a component whose root is the form from the instance id', () => {
  const page = [div('inst', [], { componentId: 'cmp' })];
  const cmp = component('cmp', [formLayer('root-form', 'signup', notify('root@site.com'))]);
  assert.deepEqual(findFormEmailNotification([page], [cmp], 'signup', 'inst'), { to: 'root@site.com' });
});

test('falls back to the form id when the layer id is unknown', () => {
  const cmp = component('cmp', [formLayer('cf', 'newsletter', notify('news@site.com'))]);
  assert.deepEqual(
    findFormEmailNotification([[div('x')]], [cmp], 'newsletter', 'missing'),
    { to: 'news@site.com' },
  );
});

test('omitFormEmailNotifications removes the recipient and keeps other form settings', () => {
  const layers = [div('wrap', [formLayer('f1', 'contact', { ...notify('a@site.com'), success_action: 'message' })])];
  const stripped = omitFormEmailNotifications(layers);
  const form = stripped[0].children![0];
  assert.deepEqual(form.settings?.form, { success_action: 'message' });
  assert.equal(form.settings?.id, 'contact');
  // Input is not mutated
  assert.ok(layers[0].children![0].settings?.form?.email_notification);
});

test('omitPageDataFormEmailNotifications strips page layers and component variants', () => {
  const data = {
    pageLayers: { layers: [formLayer('f1', 'contact', notify('a@site.com'))] },
    components: [component('cmp', [formLayer('cf', 'x', notify('b@site.com'))])],
  };
  const stripped = omitPageDataFormEmailNotifications(data);
  assert.equal(stripped.pageLayers.layers[0].settings?.form?.email_notification, undefined);
  assert.equal(stripped.components[0].layers[0].settings?.form?.email_notification, undefined);
  assert.equal(stripped.components[0].variants![0].layers[0].settings?.form?.email_notification, undefined);
});
