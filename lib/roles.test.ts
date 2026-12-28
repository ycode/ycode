import assert from 'node:assert/strict';
import { test } from 'node:test';

import { canEditStructure, canManageMembers, canManageSettings, extractRoleFromUser, hasMinRole, resolveRole } from './roles';

test('resolveRole keeps known roles', () => {
  assert.equal(resolveRole('owner'), 'owner');
  assert.equal(resolveRole('editor'), 'editor');
});

test('resolveRole gives no role when it is missing or unknown', () => {
  for (const raw of [undefined, null, '', 'authenticated', 'Owner', ['owner'], { role: 'owner' }]) {
    assert.equal(resolveRole(raw), null);
  }
});

test('extractRoleFromUser only reads app_metadata', () => {
  assert.equal(extractRoleFromUser({ app_metadata: { role: 'admin' } }), 'admin');
  assert.equal(extractRoleFromUser({ app_metadata: { provider: 'email' } }), null);
  assert.equal(extractRoleFromUser({ user_metadata: { role: 'owner' } } as { app_metadata?: Record<string, unknown> }), null);
  assert.equal(extractRoleFromUser(null), null);
});

test('no role has no permissions', () => {
  assert.equal(hasMinRole(null, 'editor'), false);
  assert.equal(canEditStructure(null), false);
  assert.equal(canManageSettings(null), false);
  assert.equal(canManageMembers(null), false);
});
