import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'path';
import {
  filterSafeOutputFiles,
  isPathInside,
  isSafeOutputKey,
  resolveLocalExportPath,
  urlPathToSafeKey,
} from '@/lib/apps/static-export/path-safety';
import {
  mergeExportSecrets,
  redactExportConfig,
  SECRET_PLACEHOLDER,
} from '@/lib/apps/static-export/secrets';
import type { ExportConfig } from '@/lib/apps/static-export/types';

const BASE = path.resolve('/srv/app/public/ycode/layouts/assets');
const CWD = path.resolve('/srv/app');

test('isPathInside accepts the base and its descendants', () => {
  assert.equal(isPathInside(BASE, BASE), true);
  assert.equal(isPathInside(BASE, path.join(BASE, 'hero.webp')), true);
  assert.equal(isPathInside(BASE, path.join(BASE, 'nested/dir/a.png')), true);
  assert.equal(isPathInside(BASE, path.join(BASE, '..foo')), true);
});

test('isPathInside rejects paths that escape the base', () => {
  assert.equal(isPathInside(BASE, path.join(BASE, '../../../../.env')), false);
  assert.equal(isPathInside(BASE, path.dirname(BASE)), false);
  assert.equal(isPathInside(BASE, `${BASE}-sibling/a.png`), false);
  assert.equal(isPathInside(BASE, '/proc/self/environ'), false);
});

test('isSafeOutputKey accepts relative keys', () => {
  assert.equal(isSafeOutputKey('index.html'), true);
  assert.equal(isSafeOutputKey('blog/post/index.html'), true);
  assert.equal(isSafeOutputKey('ycode/layouts/assets/hero.webp'), true);
  assert.equal(isSafeOutputKey('a/..b/c..d.png'), true);
});

test('isSafeOutputKey rejects absolute keys, parent segments and junk', () => {
  assert.equal(isSafeOutputKey(''), false);
  assert.equal(isSafeOutputKey('/etc/passwd'), false);
  assert.equal(isSafeOutputKey('C:\\Windows\\win.ini'), false);
  assert.equal(isSafeOutputKey('\\\\server\\share\\a'), false);
  assert.equal(isSafeOutputKey('..'), false);
  assert.equal(isSafeOutputKey('../.env'), false);
  assert.equal(isSafeOutputKey('ycode/layouts/assets/../../../.env'), false);
  assert.equal(isSafeOutputKey('a\\..\\..\\b'), false);
  assert.equal(isSafeOutputKey('a\0b'), false);
  assert.equal(isSafeOutputKey(undefined), false);
});

test('urlPathToSafeKey decodes before validating', () => {
  assert.equal(urlPathToSafeKey('/ycode/layouts/assets/hero.webp'), 'ycode/layouts/assets/hero.webp');
  assert.equal(urlPathToSafeKey('/ycode/layouts/assets/%2e%2e/%2e%2e/.env'), null);
  assert.equal(urlPathToSafeKey('/ycode/layouts/assets/..%2f..%2f.env'), null);
  assert.equal(urlPathToSafeKey('/ycode/layouts/assets/%E0%A4%A'), null);
  assert.equal(urlPathToSafeKey('//etc/passwd'), 'etc/passwd');
});

test('filterSafeOutputFiles drops unsafe keys', () => {
  const files = [
    { key: 'index.html', body: '', contentType: 'text/html' },
    { key: '../escape.html', body: '', contentType: 'text/html' },
    { key: '/abs.html', body: '', contentType: 'text/html' },
  ];
  assert.deepEqual(filterSafeOutputFiles(files).map((f) => f.key), ['index.html']);
});

test('resolveLocalExportPath keeps local exports inside ./out', () => {
  assert.equal(resolveLocalExportPath('./out', CWD), path.join(CWD, 'out'));
  assert.equal(resolveLocalExportPath('out/site', CWD), path.join(CWD, 'out', 'site'));
  assert.equal(resolveLocalExportPath(' ./out/site/ ', CWD), path.join(CWD, 'out', 'site'));
});

test('resolveLocalExportPath rejects absolute, parent and outside paths', () => {
  assert.equal(resolveLocalExportPath('/tmp/out', CWD), null);
  assert.equal(resolveLocalExportPath('C:\\out', CWD), null);
  assert.equal(resolveLocalExportPath('./out/../app', CWD), null);
  assert.equal(resolveLocalExportPath('../out', CWD), null);
  assert.equal(resolveLocalExportPath('./public', CWD), null);
  assert.equal(resolveLocalExportPath('./output', CWD), null);
  assert.equal(resolveLocalExportPath('.', CWD), null);
  assert.equal(resolveLocalExportPath('', CWD), null);
  assert.equal(resolveLocalExportPath(42, CWD), null);
});

const STORED: ExportConfig = {
  outputTargets: ['s3', 'github'],
  localPath: './out',
  s3Bucket: 'bucket',
  s3Region: 'us-east-1',
  s3AccessKey: 'AKIA123',
  s3SecretKey: 'stored-secret',
  githubRepo: 'owner/repo',
  githubBranch: 'main',
  githubToken: 'ghp_stored',
  githubAuthorName: '',
  githubAuthorEmail: '',
};

test('redactExportConfig hides saved credentials only', () => {
  const redacted = redactExportConfig(STORED);
  assert.equal(redacted.s3SecretKey, SECRET_PLACEHOLDER);
  assert.equal(redacted.githubToken, SECRET_PLACEHOLDER);
  assert.equal(redacted.s3AccessKey, 'AKIA123');
  assert.equal(redactExportConfig({ ...STORED, githubToken: '' }).githubToken, '');
});

test('mergeExportSecrets keeps stored credentials for placeholder or empty values', () => {
  const merged = mergeExportSecrets(
    { ...redactExportConfig(STORED), s3Bucket: 'renamed', githubToken: '' },
    STORED,
  );
  assert.equal(merged.s3SecretKey, 'stored-secret');
  assert.equal(merged.githubToken, 'ghp_stored');
  assert.equal(merged.s3Bucket, 'renamed');
});

test('mergeExportSecrets accepts newly entered credentials', () => {
  const merged = mergeExportSecrets({ ...STORED, s3SecretKey: 'new-secret' }, STORED);
  assert.equal(merged.s3SecretKey, 'new-secret');
});
