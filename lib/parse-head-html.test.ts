import { test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { renderRootLayoutHeadCode } from '@/lib/parse-head-html';

test('parses an inline script into a script element', () => {
  const elements = renderRootLayoutHeadCode('<script>\nTesting\n</script>', 'page-head');
  assert.equal(elements.length, 1);
  const el = elements[0] as React.ReactElement<{ dangerouslySetInnerHTML?: { __html: string } }>;
  assert.equal(el.type, 'script');
  assert.equal(el.props.dangerouslySetInnerHTML?.__html.trim(), 'Testing');
});

test('parses meta and link tags alongside a script', () => {
  const html = '<meta name="foo" content="bar"><link rel="preconnect" href="https://example.com"><script src="https://example.com/a.js"></script>';
  const elements = renderRootLayoutHeadCode(html, 'page-head');
  assert.equal(elements.length, 3);
  assert.equal((elements[0] as React.ReactElement).type, 'meta');
  assert.equal((elements[1] as React.ReactElement).type, 'link');
  assert.equal((elements[2] as React.ReactElement).type, 'script');
});

test('keeps boolean script attributes, which React drops when given as an empty string', () => {
  const html = renderToStaticMarkup(React.createElement(React.Fragment, null, renderRootLayoutHeadCode(
    '<script async src="/a.js"></script><script defer src="/b.js" data-domain="x"></script><script nomodule src="/c.js"></script><script src="/d.js"></script>',
    'page-head',
  )));
  assert.match(html, /<script[^>]*src="\/a\.js"[^>]*>/);
  const tag = (src: string) => html.match(new RegExp(`<script[^>]*src="/${src}\\.js"[^>]*>`))?.[0] ?? '';
  assert.match(tag('a'), / async=""/);
  assert.match(tag('b'), / defer=""/);
  assert.match(tag('b'), / data-domain="x"/);
  assert.match(tag('c'), / noModule=""/i);
  assert.doesNotMatch(tag('d'), /async|defer|nomodule/i);
});
