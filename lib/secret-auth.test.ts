import assert from 'node:assert/strict';
import { test } from 'node:test';

import { isAuthorizedCronRequest, secretsMatch } from './secret-auth';

const withAuth = (value?: string) => ({
  headers: new Headers(value === undefined ? {} : { authorization: value }),
});

test('secretsMatch accepts only the exact configured secret', () => {
  assert.equal(secretsMatch('s3cret', 's3cret'), true);
  assert.equal(secretsMatch('s3cret!', 's3cret'), false);
  assert.equal(secretsMatch('s3cre', 's3cret'), false);
});

test('secretsMatch fails closed when the secret is unset or malformed', () => {
  assert.equal(secretsMatch(undefined, undefined), false);
  assert.equal(secretsMatch('', ''), false);
  assert.equal(secretsMatch('anything', undefined), false);
  assert.equal(secretsMatch('anything', ''), false);
  assert.equal(secretsMatch(undefined, 's3cret'), false);
  assert.equal(secretsMatch(123, '123'), false);
  assert.equal(secretsMatch(['s3cret'], 's3cret'), false);
});

test('isAuthorizedCronRequest requires a matching bearer token', () => {
  assert.equal(isAuthorizedCronRequest(withAuth('Bearer s3cret'), 's3cret'), true);
  assert.equal(isAuthorizedCronRequest(withAuth('Bearer wrong'), 's3cret'), false);
  assert.equal(isAuthorizedCronRequest(withAuth('s3cret'), 's3cret'), false);
  assert.equal(isAuthorizedCronRequest(withAuth(), 's3cret'), false);
});

test('isAuthorizedCronRequest rejects every request while CRON_SECRET is unset', () => {
  assert.equal(isAuthorizedCronRequest(withAuth('Bearer '), undefined), false);
  assert.equal(isAuthorizedCronRequest(withAuth('Bearer undefined'), undefined), false);
  assert.equal(isAuthorizedCronRequest(withAuth(), ''), false);
});
