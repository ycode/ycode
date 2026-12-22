import assert from 'node:assert/strict';
import { test } from 'node:test';

import { generateStoragePath, isGeneratedStoragePath } from './asset-constants';
import {
  DOCUMENT_ASSET_CSP,
  SVG_ASSET_CSP,
  getAssetSecurityHeaders,
  getAssetServeMode,
} from './asset-response-headers';
import { normalizeMimeType, resolveUploadMimeType, validateCategoryMimeType } from './asset-utils';

test('normalizeMimeType drops parameters and case', () => {
  assert.equal(normalizeMimeType('Image/SVG+XML; charset=utf-8'), 'image/svg+xml');
  assert.equal(normalizeMimeType(undefined), '');
});

test('allowed asset types are kept', () => {
  assert.equal(resolveUploadMimeType('image/png', 'a.png'), 'image/png');
  assert.equal(resolveUploadMimeType('image/svg+xml; charset=utf-8', 'a.svg'), 'image/svg+xml');
  assert.equal(resolveUploadMimeType('video/mp4', 'clip.mp4'), 'video/mp4');
  assert.equal(resolveUploadMimeType('application/pdf', 'doc.pdf'), 'application/pdf');
});

test('active or unknown types are rejected', () => {
  for (const type of ['text/html', 'application/xhtml+xml', 'text/xml', 'application/xml', 'image/svg+xml-compressed', 'image/heic']) {
    assert.equal(resolveUploadMimeType(type, 'file.png'), null, type);
  }
});

test('code, data, font and archive files are accepted', () => {
  assert.equal(resolveUploadMimeType('text/css; charset=utf-8', 'site.css'), 'text/css');
  assert.equal(resolveUploadMimeType('text/javascript', 'app.js'), 'text/javascript');
  assert.equal(resolveUploadMimeType('application/json', 'data.json'), 'application/json');
  assert.equal(resolveUploadMimeType('font/woff2', 'inter.woff2'), 'font/woff2');
  assert.equal(resolveUploadMimeType('application/octet-stream', 'inter.woff2'), 'font/woff2');
  assert.equal(resolveUploadMimeType('', 'bundle.mjs'), 'text/javascript');
  assert.equal(resolveUploadMimeType('application/zip', 'files.zip'), 'application/zip');
  assert.equal(validateCategoryMimeType('text/css', null, 'site.css'), null);
  assert.equal(validateCategoryMimeType('text/css', 'images', 'site.css'), 'Only image files are allowed');
});

test('code and data files are served as sandboxed downloads, fonts inline', () => {
  for (const type of ['text/css', 'text/javascript', 'application/json', 'application/zip']) {
    assert.equal(getAssetServeMode(type), 'attachment', type);
  }
  assert.equal(getAssetServeMode('font/woff2'), 'inline');
});

test('generic types are inferred from an allowed extension only', () => {
  assert.equal(resolveUploadMimeType('application/octet-stream', 'photo.JPG'), 'image/jpeg');
  assert.equal(resolveUploadMimeType('', 'logo.svg'), 'image/svg+xml');
  assert.equal(resolveUploadMimeType('binary/octet-stream', 'clip.mov'), 'video/quicktime');
  assert.equal(resolveUploadMimeType('application/octet-stream', 'page.html'), null);
  assert.equal(resolveUploadMimeType('application/octet-stream', 'noextension'), null);
  assert.equal(resolveUploadMimeType('', undefined), null);
});

test('validateCategoryMimeType requires an allowed type even without a category', () => {
  assert.equal(validateCategoryMimeType('image/png', null), null);
  assert.equal(validateCategoryMimeType('text/html', null), 'This file type is not supported');
  assert.equal(validateCategoryMimeType('text/html', 'unknown-category'), 'This file type is not supported');
  assert.equal(validateCategoryMimeType('', null, 'clip.mp4'), null);
});

test('validateCategoryMimeType still enforces the category', () => {
  assert.equal(validateCategoryMimeType('image/png', 'images'), null);
  assert.equal(validateCategoryMimeType('video/mp4', 'images'), 'Only image files are allowed');
  assert.equal(validateCategoryMimeType('image/svg+xml', 'icons'), null);
  assert.equal(validateCategoryMimeType('', 'documents', 'list.csv'), null);
});

test('storage paths must come from generateStoragePath', () => {
  const generated = generateStoragePath('My Photo.JPEG');
  assert.match(generated, /^website\/\d+-[a-z0-9]*\.jpeg$/);
  assert.equal(isGeneratedStoragePath(generated), true);
  assert.equal(isGeneratedStoragePath(generateStoragePath('a/../../x.p n g')), true);
  assert.equal(isGeneratedStoragePath('website/1700000000000-abc123.png'), true);
  assert.equal(isGeneratedStoragePath('fonts/1700000000000-abc123.woff2'), false);
  assert.equal(isGeneratedStoragePath('website/../fonts/x.woff2'), false);
  assert.equal(isGeneratedStoragePath('website/evil.html'), false);
  assert.equal(isGeneratedStoragePath('avatars/1700000000000-abc.png'), false);
  assert.equal(isGeneratedStoragePath(''), false);
});

test('storage paths in a custom folder only match that folder', () => {
  const generated = generateStoragePath('photo.png', 'site-a');
  assert.equal(isGeneratedStoragePath(generated, 'site-a'), true);
  assert.equal(isGeneratedStoragePath(generated, 'site-b'), false);
  assert.equal(isGeneratedStoragePath(generated), false);
});

test('media, fonts and PDF render inline with nosniff only', () => {
  for (const type of ['image/png', 'image/webp', 'image/gif', 'video/mp4', 'audio/mpeg', 'font/woff2', 'application/pdf']) {
    assert.equal(getAssetServeMode(type), 'inline', type);
    assert.deepEqual(getAssetSecurityHeaders(type), { 'X-Content-Type-Options': 'nosniff' }, type);
  }
});

test('SVG renders inline under a sandboxed CSP', () => {
  const headers = getAssetSecurityHeaders('image/svg+xml; charset=utf-8');
  assert.equal(headers['Content-Security-Policy'], SVG_ASSET_CSP);
  assert.equal(headers['X-Content-Type-Options'], 'nosniff');
  assert.equal(headers['Content-Disposition'], undefined);
  assert.match(SVG_ASSET_CSP, /sandbox/);
  assert.match(SVG_ASSET_CSP, /default-src 'none'/);
});

test('documents and unknown types are sandboxed downloads', () => {
  for (const type of ['text/html', 'application/xhtml+xml', 'text/xml', 'image/svg', 'text/plain', 'application/octet-stream', '', null]) {
    const headers = getAssetSecurityHeaders(type, 'report.txt');
    assert.equal(headers['Content-Security-Policy'], DOCUMENT_ASSET_CSP, String(type));
    assert.equal(headers['Content-Disposition'], 'attachment; filename="report.txt"', String(type));
    assert.equal(headers['X-Content-Type-Options'], 'nosniff');
  }
  assert.equal(getAssetSecurityHeaders('text/html', 'a"b.html')['Content-Disposition'], 'attachment');
});

test('resolveUploadMimeType accepts .ico favicons', () => {
  assert.equal(resolveUploadMimeType('image/x-icon', 'favicon.ico'), 'image/x-icon');
  assert.equal(resolveUploadMimeType('image/vnd.microsoft.icon', 'favicon.ico'), 'image/vnd.microsoft.icon');
  assert.equal(resolveUploadMimeType('application/octet-stream', 'favicon.ico'), 'image/x-icon');
});
