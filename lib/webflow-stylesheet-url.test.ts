import assert from 'node:assert/strict';
import { test } from 'node:test';

import { findWebflowStylesheetUrl, isWebflowAssetUrl } from './apps/webflow/stylesheet-url';

test('Webflow CDN hosts are accepted', () => {
  for (const url of [
    'https://cdn.prod.website-files.com/64a1/css/site.webflow.shared.abc123.css',
    'https://assets.website-files.com/64a1/css/site.webflow.css',
    'https://assets-global.website-files.com/64a1/css/site.webflow.css',
    'https://uploads-ssl.webflow.com/64a1/css/site.webflow.css',
  ]) {
    assert.equal(isWebflowAssetUrl(url), true, url);
  }
});

test('non-Webflow and look-alike hosts are rejected', () => {
  for (const url of [
    'http://cdn.prod.website-files.com/a.css',
    'https://website-files.com.evil.com/a.css',
    'https://evilwebsite-files.com/a.css',
    'https://10.0.0.5:8080/x#website-files.com/a.css',
    'https://cdn.prod.website-files.com:8443/a.css',
    'https://user@cdn.prod.website-files.com/a.css',
    'not a url',
  ]) {
    assert.equal(isWebflowAssetUrl(url), false, url);
  }
});

test('the shared bundle is preferred over other Webflow stylesheets', () => {
  const html = `
    <link href="https://cdn.prod.website-files.com/64a1/css/other.css" rel="stylesheet">
    <link href="https://cdn.prod.website-files.com/64a1/css/site.webflow.shared.abc123.css" rel="stylesheet">`;
  assert.equal(findWebflowStylesheetUrl(html), 'https://cdn.prod.website-files.com/64a1/css/site.webflow.shared.abc123.css');
});

test('stylesheets on other hosts are never returned', () => {
  const html = `
    <link href="http://10.0.0.5:8080/x#website-files.com/a.css" rel="stylesheet">
    <link href="https://fonts.googleapis.com/css2.css" rel="stylesheet">
    <link href="https://evil.example/website-files.com/a.css" rel="stylesheet">`;
  assert.equal(findWebflowStylesheetUrl(html), null);
});

test('falls back to the first Webflow-hosted stylesheet', () => {
  const html = `
    <link href="https://example.com/theme.css" rel="stylesheet">
    <link href="https://uploads-ssl.webflow.com/64a1/css/site.webflow.css" rel="stylesheet">`;
  assert.equal(findWebflowStylesheetUrl(html), 'https://uploads-ssl.webflow.com/64a1/css/site.webflow.css');
});
