import assert from 'node:assert/strict';
import { test } from 'node:test';

import { getMinRoleForApiRoute, getMinRoleForCollectionUpdate, matchesRoutePattern } from './api-route-roles';
import { canManageMembers, hasMinRole } from './roles';

test('hasMinRole follows owner > admin > designer > editor', () => {
  assert.equal(hasMinRole('owner', 'owner'), true);
  assert.equal(hasMinRole('owner', 'editor'), true);
  assert.equal(hasMinRole('admin', 'owner'), false);
  assert.equal(hasMinRole('admin', 'designer'), true);
  assert.equal(hasMinRole('designer', 'admin'), false);
  assert.equal(hasMinRole('editor', 'designer'), false);
  assert.equal(hasMinRole('editor', 'editor'), true);
});

test('canManageMembers is limited to owner and admin', () => {
  assert.equal(canManageMembers('owner'), true);
  assert.equal(canManageMembers('admin'), true);
  assert.equal(canManageMembers('designer'), false);
  assert.equal(canManageMembers('editor'), false);
});

test('matchesRoutePattern handles params and trailing wildcards', () => {
  assert.equal(matchesRoutePattern('/ycode/api/pages/abc', '/ycode/api/pages/:id'), true);
  assert.equal(matchesRoutePattern('/ycode/api/pages/abc/status', '/ycode/api/pages/:id'), false);
  assert.equal(matchesRoutePattern('/ycode/api/pages', '/ycode/api/pages/:id'), false);
  assert.equal(matchesRoutePattern('/ycode/api/apps', '/ycode/api/apps/*'), true);
  assert.equal(matchesRoutePattern('/ycode/api/apps/airtable/sync', '/ycode/api/apps/*'), true);
  assert.equal(matchesRoutePattern('/ycode/api/appsx', '/ycode/api/apps/*'), false);
  assert.equal(matchesRoutePattern('/ycode/api/pages/', '/ycode/api/pages'), true);
});

test('matchesRoutePattern decodes encoded and repeated separators', () => {
  assert.equal(matchesRoutePattern('/ycode/api/settings/%65mail', '/ycode/api/settings/email'), true);
  assert.equal(matchesRoutePattern('/ycode/api//devtools/reset-db', '/ycode/api/devtools/*'), true);
});

test('devtools require the owner for every method', () => {
  assert.equal(getMinRoleForApiRoute('/ycode/api/devtools/reset-db', 'POST'), 'owner');
  assert.equal(getMinRoleForApiRoute('/ycode/api/devtools/run-migrations', 'post'), 'owner');
});

test('static export requires an admin, other apps a designer', () => {
  assert.equal(getMinRoleForApiRoute('/ycode/api/apps/static-export/settings', 'GET'), 'admin');
  assert.equal(getMinRoleForApiRoute('/ycode/api/apps/static-export/export', 'POST'), 'admin');
  assert.equal(getMinRoleForApiRoute('/ycode/api/apps/airtable/connections', 'POST'), 'designer');
  assert.equal(getMinRoleForApiRoute('/ycode/api/apps/mailerlite/settings', 'GET'), 'designer');
});

test('credentials and integrations require a designer', () => {
  assert.equal(getMinRoleForApiRoute('/ycode/api/api-keys', 'POST'), 'designer');
  assert.equal(getMinRoleForApiRoute('/ycode/api/api-keys/123', 'DELETE'), 'designer');
  assert.equal(getMinRoleForApiRoute('/ycode/api/mcp-tokens', 'GET'), 'designer');
  assert.equal(getMinRoleForApiRoute('/ycode/api/webhooks/1/deliveries', 'GET'), 'designer');
  assert.equal(getMinRoleForApiRoute('/ycode/api/ai/chat', 'POST'), 'designer');
  assert.equal(getMinRoleForApiRoute('/ycode/api/project/import', 'POST'), 'designer');
  assert.equal(getMinRoleForApiRoute('/ycode/api/oauth/authorize', 'POST'), 'designer');
  assert.equal(getMinRoleForApiRoute('/api/templates/abc/apply', 'POST'), 'designer');
  assert.equal(getMinRoleForApiRoute('/api/templates', 'GET'), null);
});

test('settings writes require a designer except the preview CSS', () => {
  assert.equal(getMinRoleForApiRoute('/ycode/api/settings/custom_code_head', 'PUT'), 'designer');
  assert.equal(getMinRoleForApiRoute('/ycode/api/settings/batch', 'PUT'), 'designer');
  assert.equal(getMinRoleForApiRoute('/ycode/api/settings/agent', 'PUT'), 'designer');
  assert.equal(getMinRoleForApiRoute('/ycode/api/settings/email', 'GET'), 'designer');
  assert.equal(getMinRoleForApiRoute('/ycode/api/settings/draft_css', 'PUT'), null);
  assert.equal(getMinRoleForApiRoute('/ycode/api/settings/timezone', 'GET'), null);
  assert.equal(getMinRoleForApiRoute('/ycode/api/settings/agent', 'GET'), null);
});

test('structure writes require a designer while reads stay open', () => {
  assert.equal(getMinRoleForApiRoute('/ycode/api/pages', 'POST'), 'designer');
  assert.equal(getMinRoleForApiRoute('/ycode/api/pages', 'GET'), null);
  assert.equal(getMinRoleForApiRoute('/ycode/api/pages/1', 'PUT'), 'designer');
  assert.equal(getMinRoleForApiRoute('/ycode/api/pages/1', 'GET'), null);
  assert.equal(getMinRoleForApiRoute('/ycode/api/components/1/thumbnail', 'POST'), 'designer');
  assert.equal(getMinRoleForApiRoute('/ycode/api/layer-styles/bulk', 'POST'), 'designer');
  assert.equal(getMinRoleForApiRoute('/ycode/api/collections', 'POST'), 'designer');
  assert.equal(getMinRoleForApiRoute('/ycode/api/collections/1/fields/2', 'DELETE'), 'designer');
});

test('content editing stays open to editors', () => {
  assert.equal(getMinRoleForApiRoute('/ycode/api/layers', 'PUT'), null);
  assert.equal(getMinRoleForApiRoute('/ycode/api/publish', 'POST'), null);
  assert.equal(getMinRoleForApiRoute('/ycode/api/versions', 'POST'), null);
  assert.equal(getMinRoleForApiRoute('/ycode/api/translations/bulk', 'POST'), null);
  assert.equal(getMinRoleForApiRoute('/ycode/api/assets/upload', 'POST'), null);
  assert.equal(getMinRoleForApiRoute('/ycode/api/files/presign', 'POST'), null);
  assert.equal(getMinRoleForApiRoute('/ycode/api/css/generate-pages', 'POST'), null);
  assert.equal(getMinRoleForApiRoute('/ycode/api/collections/1/items', 'POST'), null);
  assert.equal(getMinRoleForApiRoute('/ycode/api/collections/1/items/2', 'PUT'), null);
  assert.equal(getMinRoleForApiRoute('/ycode/api/collections/items/batch', 'POST'), null);
  assert.equal(getMinRoleForApiRoute('/ycode/api/profile/name', 'PUT'), null);
});

test('editors can sort collections and manage asset folders', () => {
  assert.equal(getMinRoleForApiRoute('/ycode/api/collections/1', 'PUT'), null);
  assert.equal(getMinRoleForApiRoute('/ycode/api/collections/1', 'DELETE'), 'designer');
  assert.equal(getMinRoleForApiRoute('/ycode/api/asset-folders', 'POST'), null);
  assert.equal(getMinRoleForApiRoute('/ycode/api/asset-folders/1', 'PUT'), null);
});

test('getMinRoleForCollectionUpdate only lets the sort order through', () => {
  assert.equal(getMinRoleForCollectionUpdate({ sorting: { field: 'name', direction: 'asc' } }), null);
  assert.equal(getMinRoleForCollectionUpdate({ sorting: null, name: 'Posts' }), 'designer');
  assert.equal(getMinRoleForCollectionUpdate({ name: 'Posts' }), 'designer');
  assert.equal(getMinRoleForCollectionUpdate(null), 'designer');
  assert.equal(getMinRoleForCollectionUpdate([]), 'designer');
});
