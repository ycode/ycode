import assert from 'node:assert/strict';
import test from 'node:test';

import { escapeStyleContent } from './escape-html';

test('escapeStyleContent stops CSS from closing its style element', () => {
  const css = '.a{color:red}</style><script>alert(1)</script>';
  assert.equal(escapeStyleContent(css), '.a{color:red}<\\/style><script>alert(1)</script>');
  assert.equal(escapeStyleContent('a</STYLE >b').includes('</'), false);
});

test('escapeStyleContent leaves regular CSS untouched', () => {
  const css = '.a>.b{content:"<"}@media (min-width:640px){.c{color:#fff}}';
  assert.equal(escapeStyleContent(css), css);
  assert.equal(escapeStyleContent(null), '');
});
